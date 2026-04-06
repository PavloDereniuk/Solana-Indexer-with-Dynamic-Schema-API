# solana-idl-indexer

Universal Solana indexer that auto-adapts to any Anchor IDL. Point it at an IDL file, and it generates the database schema, decodes transactions, and serves a queryable REST API — no manual config needed.

```
IDL.json → PostgreSQL schema → Index transactions → REST API
```

## Quick Start

```bash
git clone https://github.com/pashpashpash/solana-idl-indexer.git
cd solana-idl-indexer
cp .env.example .env
# edit .env — set PROGRAM_ID and SOLANA_RPC_URL (get free key at helius.dev)
```

Place your IDL:
```bash
cp your-program-idl.json idl/
```

Run with Docker:
```bash
docker-compose up --build
```

API is at `http://localhost:3000`, indexer starts processing immediately.

### Without Docker

```bash
npm install
# start postgres separately, set DATABASE_URL in .env
npx tsx src/index.ts --idl ./idl/your_program.json --program YOUR_PROGRAM_ID
```

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    Docker Compose                        │
│                                                          │
│  ┌──────────┐    ┌──────────────┐    ┌───────────────┐  │
│  │  Indexer  │───▶│  PostgreSQL   │◀───│   API Server  │  │
│  │  Service  │    │  (dynamic     │    │   (Fastify)   │  │
│  │          │    │   schemas)    │    │               │  │
│  └────┬─────┘    └──────────────┘    └───────┬───────┘  │
│       │                                       │          │
│       ▼                                       ▼          │
│  ┌──────────┐                         ┌──────────────┐  │
│  │  Solana   │                         │  REST API    │  │
│  │  RPC      │                         │  :3000       │  │
│  └──────────┘                         └──────────────┘  │
└─────────────────────────────────────────────────────────┘
```

**IDL Parser** — reads Anchor IDL (v0.29 and v0.30+), normalizes to common format.
**Schema Generator** — maps Anchor types to PostgreSQL columns, creates tables dynamically via Knex.
**Borsh Decoder** — deserializes instruction args and account state from raw buffers using 8-byte discriminators.
**Batch Indexer** — indexes by signature list or slot range with configurable concurrency.
**Realtime Indexer** — WebSocket subscription via `onLogs` with cold start backfill from last checkpoint.
**State Manager** — checkpoint persistence in `indexer_state` table, graceful shutdown on SIGINT/SIGTERM.
**API** — Fastify REST with multi-parameter filtering, cursor pagination, and time-based aggregation.

## Reliability

### RPC Retries with Exponential Backoff

All RPC calls go through `withRetry()` — up to 3 retries with exponential backoff and jitter:

| Attempt | Delay |
|---|---|
| 1 | ~1 000 – 1 500 ms |
| 2 | ~2 000 – 2 500 ms |
| 3 | ~4 000 – 4 500 ms |

Formula: `baseMs × 2^attempt + random(0–500ms)`. Prevents thundering herd on RPC rate limits.

### Checkpoint Persistence

The indexer saves progress to the `indexer_state` table (program_id, last_slot, last_sig, mode, updated_at). On restart it reads the last checkpoint and resumes from that point — no re-processing.

- **Batch mode**: checkpoint saved after every processed batch and every 100 slots in slot-range mode.
- **Realtime mode**: checkpoint saved probabilistically (~10% of transactions) to reduce DB writes while still keeping recent progress.

### Cold Start & Backfill

When the realtime indexer starts:

1. Load last checkpoint from `indexer_state`
2. If no checkpoint exists → run full signature-based batch pass first
3. If checkpoint exists → get current slot, calculate the gap
4. If gap > 0 → backfill missed transactions via signature fetch (more reliable than slot-range for gaps)
5. Switch to WebSocket `onLogs` subscription for new transactions

Result: zero data gaps between restarts or crashes.

### WebSocket Reconnect

A health-check loop runs every 30 seconds. If `getSlot()` fails, the indexer assumes the WebSocket connection is dead, unsubscribes, and reconnects automatically. Combined with cold start backfill, this covers any events missed during downtime.

### Graceful Shutdown

On `SIGINT` / `SIGTERM`:
1. Stops the realtime subscription (unsubscribes from WebSocket)
2. Sets `stopped` flag to break batch loops mid-iteration
3. Closes the database connection
4. Exits cleanly

## Configuration

| Variable | Default | Description |
|---|---|---|
| `PROGRAM_ID` | — | Target Solana program address |
| `IDL_PATH` | `./idl.json` | Path to Anchor IDL file |
| `SOLANA_RPC_URL` | `https://api.mainnet-beta.solana.com` | HTTP RPC endpoint |
| `SOLANA_WS_URL` | `wss://api.mainnet-beta.solana.com` | WebSocket endpoint for realtime mode |
| `DATABASE_URL` | `postgresql://indexer:indexer@localhost:5432/solana_indexer` | PostgreSQL connection string |
| `BATCH_SIZE` | `100` | Transactions per batch request |
| `CONCURRENCY` | `5` | Parallel transaction processing workers |
| `START_SLOT` | — | Start slot for slot-range batch mode |
| `API_PORT` | `3000` | API server port |
| `API_HOST` | `0.0.0.0` | API server bind address |
| `LOG_LEVEL` | `info` | Pino log level (debug/info/warn/error) |

## Logging

Structured JSON logging via [pino](https://github.com/pinojs/pino). Each module creates a child logger with a `mod` field (`rpc`, `realtime`, `batch`, `api`, etc.) for easy filtering.

- **Development** (`NODE_ENV !== 'production'`): pretty-printed with colors via `pino-pretty`
- **Production**: newline-delimited JSON — pipe to any log aggregator

## API

### Instructions

```bash
# all instructions (newest first)
curl http://localhost:3000/api/v1/instructions

# filter by name
curl http://localhost:3000/api/v1/instructions?instruction_name=swap

# slot range
curl http://localhost:3000/api/v1/instructions?slot_gte=250000000&slot_lte=250100000

# by signer
curl http://localhost:3000/api/v1/instructions?signer=YOUR_PUBKEY

# combined filters + sort + pagination
curl "http://localhost:3000/api/v1/instructions?instruction_name=swap&sort=slot:desc&limit=20&offset=0"

# specific tx
curl http://localhost:3000/api/v1/instructions/YOUR_TX_SIGNATURE
```

### Accounts

```bash
curl http://localhost:3000/api/v1/accounts
curl http://localhost:3000/api/v1/accounts/ACCOUNT_PUBKEY
curl http://localhost:3000/api/v1/accounts?account_type=Pool
```

### Events

```bash
curl http://localhost:3000/api/v1/events?event_name=SwapEvent&limit=50
```

### Stats

```bash
curl http://localhost:3000/api/v1/stats/overview
# → { "total_instructions": 1500, "unique_signers": 200, ... }

curl http://localhost:3000/api/v1/stats/instructions?period=1h
curl http://localhost:3000/api/v1/stats/instructions?period=7d

curl http://localhost:3000/api/v1/stats/top-signers?limit=10
```

### Filter Operators

| Operator | Example | SQL |
|---|---|---|
| `eq` (default) | `?signer=ABC` | `WHERE signer = 'ABC'` |
| `gt` / `gte` | `?slot_gt=100` | `WHERE slot > 100` |
| `lt` / `lte` | `?slot_lte=200` | `WHERE slot <= 200` |
| `in` | `?instruction_name_in=swap,initialize` | `WHERE instruction_name IN (...)` |
| `like` | `?signer_like=ABC` | `WHERE signer LIKE '%ABC%'` |

Pagination: `limit` (default 50, max 1000), `offset`, `cursor` (slot-based), `sort=field:asc|desc`.

## Indexing Modes

**Batch by signatures** (default): fetches historical transactions via `getSignaturesForAddress`:
```bash
npx tsx src/index.ts --idl ./idl/prog.json --program PROG_ID --batch
```

**Batch by slot range**:
```bash
START_SLOT=250000000 npx tsx src/index.ts --idl ./idl/prog.json --program PROG_ID --batch --end-slot 250100000
```

**Realtime** (default mode): reads last checkpoint, backfills the gap, then subscribes via WebSocket:
```bash
npx tsx src/index.ts --idl ./idl/prog.json --program PROG_ID
```

## Type Mapping

| Anchor Type | PostgreSQL | Notes |
|---|---|---|
| u8, u16, u32, i8-i32 | INTEGER | |
| u64, i64, u128, i128 | NUMERIC(40,0) | string in API to avoid JS precision loss |
| bool | BOOLEAN | |
| publicKey / pubkey | VARCHAR(44) | base58 |
| string | TEXT | |
| bytes | BYTEA | |
| Vec\<T\>, HashMap | JSONB | |
| Option\<T\> | nullable | |
| Enum | VARCHAR(64) | variant name |
| Struct (nested) | JSONB | |

## Design Decisions

**Knex over Prisma** — schemas are generated at runtime from arbitrary IDLs. Prisma needs a schema file at build time, can't create tables dynamically. We lose type safety but gain the flexibility the whole project depends on.

**NUMERIC for u64/u128** — JS `Number.MAX_SAFE_INTEGER` is 2^53, Solana u64 goes to 2^64. BIGINT in Postgres works but the `pg` driver converts it to JS number and loses precision. NUMERIC(40,0) + return as string is the safe path.

**JSONB for complex types** — nested structs, Vec, HashMap all go to JSONB. Slower for deeply nested queries but covers any IDL structure without schema changes.

**Manual Borsh decoder** — Anchor's BorshCoder needs the raw IDL format, we normalize v0.29/v0.30+ to a common format. Also wanted partial decode support for truncated buffers.

**onLogs over onAccountChange** — catches all instruction invocations, not just state changes. Lower bandwidth. The downside is dropped events on reconnect, but cold start backfill covers the gap (see [Reliability](#reliability)).

**Probabilistic checkpointing in realtime mode** — saving checkpoint on every transaction would double DB writes. Saving on ~10% keeps write overhead low while limiting re-processing to at most a few hundred transactions on crash.

**Separate indexer/api services** — one can crash without taking down the other. Slightly more Docker complexity but worth it.

## Testing

```bash
npx vitest run              # all tests
npx vitest run src/idl/     # specific module
npx vitest run src/e2e/     # end-to-end pipeline
```

## Known Limitations

- Single program per instance (one IDL)
- No support for non-Anchor (native) programs
- REST only, no GraphQL
- WebSocket reconnect has a 30s check interval
- No web UI

## License

MIT
