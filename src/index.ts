import { cfg } from './utils/config.js'
import { log } from './utils/logger.js'
import { initDb, closeDb } from './db/connection.js'
import { loadIdl, validateIdl } from './idl/parser.js'
import { generateSchema } from './idl/schema-gen.js'
import { getDb } from './db/connection.js'
import { startApi } from './api/server.js'
import { BatchIndexer } from './indexer/batch.js'
import { RealtimeIndexer } from './indexer/realtime.js'

const args = process.argv.slice(2)
const modeFlag = args.indexOf('--mode')
const mode = modeFlag !== -1 ? args[modeFlag + 1] : 'all'

const idlFlag = args.indexOf('--idl')
const idlPath = idlFlag !== -1 ? args[idlFlag + 1] : cfg.idlPath

const progFlag = args.indexOf('--program')
const programId = progFlag !== -1 ? args[progFlag + 1] : cfg.programId

let realtimeIndexer: RealtimeIndexer | null = null

async function main() {
  log.info({ mode, programId, idlPath }, 'starting solana-idl-indexer')

  await initDb()

  const idl = loadIdl(idlPath)
  const errs = validateIdl(idl)
  if (errs.length) {
    log.error({ errs }, 'invalid IDL')
    process.exit(1)
  }
  log.info({ name: idl.name, instructions: idl.instructions.length, accounts: idl.accounts.length }, 'idl loaded')

  const pid = programId || idl.programId || ''
  if (!pid) {
    log.error('no program id — set PROGRAM_ID env or provide IDL with address field')
    process.exit(1)
  }

  const db = getDb()
  const schema = await generateSchema(db, idl)
  log.info({ tables: schema.tables, prefix: schema.prefix }, 'schema ready')

  if (mode === 'api' || mode === 'all') {
    await startApi(schema.prefix)
  }

  if (mode === 'indexer' || mode === 'all') {
    const indexMode = args.includes('--batch') ? 'batch' : 'realtime'

    if (indexMode === 'batch') {
      const batch = new BatchIndexer(idl, pid, schema.prefix)

      // check for slot range args
      const startSlot = cfg.startSlot
      if (startSlot !== undefined) {
        const endFlag = args.indexOf('--end-slot')
        const endSlot = endFlag !== -1 ? parseInt(args[endFlag + 1], 10) : undefined
        if (endSlot) {
          await batch.indexBySlotRange(startSlot, endSlot)
        } else {
          log.info('batch mode: indexing by signatures')
          await batch.indexBySignatures()
        }
      } else {
        await batch.indexBySignatures()
      }
    } else {
      // realtime mode with cold start
      realtimeIndexer = new RealtimeIndexer(idl, pid, schema.prefix)
      await realtimeIndexer.start()
    }
  }
}


async function shutdown(sig: string) {
  log.info({ sig }, 'shutting down...')
  if (realtimeIndexer) realtimeIndexer.stop()
  await closeDb()
  process.exit(0)
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

main().catch((err) => {
  log.fatal(err, 'fatal error')
  process.exit(1)
})
