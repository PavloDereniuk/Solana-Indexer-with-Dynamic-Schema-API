import { PublicKey } from '@solana/web3.js'
import type { Connection, ConfirmedSignatureInfo, ParsedTransactionWithMeta } from '@solana/web3.js'
import { getRpc, withRetry, RateLimiter } from '../utils/rpc.js'
import { cfg } from '../utils/config.js'
import { childLog } from '../utils/logger.js'
import { saveCheckpoint } from '../state/manager.js'
import { InstructionDecoder } from '../decoder/instruction.js'
import { AccountDecoder } from '../decoder/account.js'
import { getDb } from '../db/connection.js'
import type { NormalizedIdl } from '../idl/types.js'

const log = childLog('batch')

export interface BatchOpts {
  startSlot?: number
  endSlot?: number
  signatures?: string[]
  batchSize?: number
  concurrency?: number
  onProgress?: (processed: number, total: number) => void
}

export class BatchIndexer {
  private rpc: Connection
  private ixDecoder: InstructionDecoder
  private acctDecoder: AccountDecoder
  private programId: string
  private prefix: string
  private limiter: RateLimiter
  private stopped = false

  constructor(idl: NormalizedIdl, programId: string, prefix: string) {
    this.rpc = getRpc()
    this.ixDecoder = new InstructionDecoder(idl)
    this.acctDecoder = new AccountDecoder(idl)
    this.programId = programId
    this.prefix = prefix
    this.limiter = new RateLimiter(cfg.concurrency * 2)
  }

  stop() { this.stopped = true }

  async indexBySignatures(opts: BatchOpts = {}) {
    const batchSz = opts.batchSize || cfg.batchSize
    const pubkey = new PublicKey(this.programId)

    log.info({ programId: this.programId, batchSz }, 'starting sig-based indexing')

    let before: string | undefined = undefined
    let total = 0

    while (!this.stopped) {
      await this.limiter.acquire()
      const sigs = await withRetry(
        () => this.rpc.getSignaturesForAddress(pubkey, { limit: batchSz, before }),
        'getSignatures',
      )

      if (!sigs.length) {
        log.info({ total }, 'no more signatures')
        break
      }

      // process in batches with concurrency
      await this.processSigBatch(sigs)
      total += sigs.length

      const lastSig = sigs[sigs.length - 1]
      before = lastSig.signature

      await saveCheckpoint(this.programId, lastSig.slot, lastSig.signature, 'batch')
      opts.onProgress?.(total, -1)

      log.info({ processed: total, lastSlot: lastSig.slot }, 'batch progress')
    }

    return total
  }

  // slot range mode — slower than signatures on public RPCs but more precise
  async indexBySlotRange(startSlot: number, endSlot: number, opts: BatchOpts = {}) {
    const batchSz = opts.batchSize || cfg.batchSize
    log.info({ startSlot, endSlot, batchSz }, 'starting slot-range indexing')

    let total = 0
    const pubkeyStr = this.programId

    for (let slot = startSlot; slot <= endSlot && !this.stopped; slot++) {
      await this.limiter.acquire()

      try {
        const block = await withRetry(
          () => this.rpc.getParsedBlock(slot, { maxSupportedTransactionVersion: 0 }),
          `getBlock:${slot}`,
        )
        if (!block?.transactions) continue

        // filter txs that involve our program
        const relevant = block.transactions.filter((tx: any) => {
          const keys = (tx.transaction?.message?.accountKeys || []).map((k: any) =>
            typeof k === 'string' ? k : k.pubkey?.toBase58?.() || String(k)
          )
          return keys.includes(pubkeyStr)
        })

        for (const tx of relevant) {
          await this.processTransaction(tx as any, slot, block.blockTime ?? undefined)
          total++
        }

        if (slot % 100 === 0) {
          await saveCheckpoint(this.programId, slot, null, 'batch')
          log.info({ slot, total }, 'slot progress')
        }
      } catch (err: any) {
        // some slots might be skipped (no block)
        if (err.message?.includes('was skipped')) continue
        log.warn({ slot, err: err.message }, 'block fetch failed')
      }
    }

    await saveCheckpoint(this.programId, endSlot, null, 'batch')
    log.info({ total, startSlot, endSlot }, 'slot-range indexing done')
    return total
  }


  private async processSigBatch(sigs: ConfirmedSignatureInfo[]) {
    const concurrency = cfg.concurrency
    const chunks = chunkArray(sigs, concurrency)

    for (const chunk of chunks) {
      if (this.stopped) break

      const promises = chunk.map(async (sig) => {
        await this.limiter.acquire()
        try {
          const tx = await withRetry(
            () => this.rpc.getParsedTransaction(sig.signature, { maxSupportedTransactionVersion: 0 }),
            `getTx:${sig.signature.slice(0, 8)}`,
          )
          if (tx) {
            await this.processTransaction(tx, sig.slot, tx.blockTime ?? undefined)
          }
        } catch (err: any) {
          log.warn({ sig: sig.signature.slice(0, 16), err: err.message }, 'tx fetch failed')
        }
      })

      await Promise.all(promises)
    }
  }


  private async processTransaction(
    tx: ParsedTransactionWithMeta,
    slot: number,
    blockTime?: number,
  ) {
    const db = getDb()
    const msg = tx.transaction.message
    const accountKeys = msg.accountKeys.map(k =>
      typeof k === 'string' ? k : k.pubkey.toBase58()
    )
    const signer = accountKeys[0] // fee payer

    const ixs = msg.instructions
    for (let i = 0; i < ixs.length; i++) {
      const ix = ixs[i] as any
      // only process our program's instructions
      const progId = typeof ix.programId === 'string' ? ix.programId : ix.programId?.toBase58?.()
      if (progId !== this.programId) continue

      const rawData = ix.data ? Buffer.from(ix.data, 'base64') : null
      if (!rawData) continue

      const ixKeys = (ix.accounts || []).map((a: any) =>
        typeof a === 'string' ? a : a.toBase58()
      )

      const decoded = this.ixDecoder.decode(rawData, ixKeys)
      if (!decoded) continue

      // HACK: append ix index to make sig unique when tx has multiple ixs for our program
      const sigKey = tx.transaction.signatures[0] + (i > 0 ? `_${i}` : '')

      try {
        await db(`${this.prefix}_instructions`).insert({
          signature: sigKey,
          instruction_name: decoded.name,
          slot,
          tx_idx: 0,
          ix_idx: i,
          block_time: blockTime ? new Date(blockTime * 1000) : null,
          signer,
          accounts: JSON.stringify(decoded.accounts),
          args: JSON.stringify(decoded.args),
          raw_data: rawData.toString('base64'),
        }).onConflict('signature').ignore()
      } catch (err: any) {
        // dupe sig — that's fine
        if (!err.message?.includes('duplicate')) {
          log.warn({ sig: sigKey, err: err.message }, 'insert failed')
        }
      }
    }

    // inner instructions (CPI calls) — same logic, different key format
    const innerIxs = tx.meta?.innerInstructions || []
    for (const inner of innerIxs) {
      for (let j = 0; j < inner.instructions.length; j++) {
        const ix = inner.instructions[j] as any
        const progId = typeof ix.programId === 'string' ? ix.programId : ix.programId?.toBase58?.()
        if (progId !== this.programId) continue

        const rawData = ix.data ? Buffer.from(ix.data, 'base64') : null
        if (!rawData) continue

        const ixKeys = (ix.accounts || []).map((a: any) =>
          typeof a === 'string' ? a : a.toBase58()
        )
        const decoded = this.ixDecoder.decode(rawData, ixKeys)
        if (!decoded) continue

        const sigKey = `${tx.transaction.signatures[0]}_${inner.index}_${j}`
        try {
          await db(`${this.prefix}_instructions`).insert({
            signature: sigKey,
            instruction_name: decoded.name,
            slot,
            tx_idx: inner.index,
            ix_idx: j,
            block_time: blockTime ? new Date(blockTime * 1000) : null,
            signer,
            accounts: JSON.stringify(decoded.accounts),
            args: JSON.stringify(decoded.args),
            raw_data: rawData.toString('base64'),
          }).onConflict('signature').ignore()
        } catch { /* dupe */ }
      }
    }
  }
}


function chunkArray<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size))
  }
  return chunks
}
