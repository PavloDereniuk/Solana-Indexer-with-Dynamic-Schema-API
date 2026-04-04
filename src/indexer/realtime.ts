import { PublicKey, Logs } from '@solana/web3.js'
import { getRpc, withRetry } from '../utils/rpc.js'
import { cfg } from '../utils/config.js'
import { childLog } from '../utils/logger.js'
import { loadCheckpoint, saveCheckpoint } from '../state/manager.js'
import { InstructionDecoder } from '../decoder/instruction.js'
import { getDb } from '../db/connection.js'
import { BatchIndexer } from './batch.js'
import type { NormalizedIdl } from '../idl/types.js'

const log = childLog('realtime')

export class RealtimeIndexer {
  private ixDecoder: InstructionDecoder
  private batchIndexer: BatchIndexer
  private programId: string
  private prefix: string
  private subId: number | null = null
  private stopped = false
  private seen = new Set<string>() // dedup recent sigs
  private idl: NormalizedIdl

  constructor(idl: NormalizedIdl, programId: string, prefix: string) {
    this.idl = idl
    this.ixDecoder = new InstructionDecoder(idl)
    this.programId = programId
    this.prefix = prefix
    this.batchIndexer = new BatchIndexer(idl, programId, prefix)
  }

  async start() {
    log.info({ programId: this.programId }, 'starting realtime indexer')

    // cold start: backfill from last checkpoint
    await this.coldStart()

    if (this.stopped) return

    // switch to realtime ws subscription
    await this.subscribe()
  }

  stop() {
    this.stopped = true
    this.batchIndexer.stop()
    this.unsubscribe()
  }


  private async coldStart() {
    const ckpt = await loadCheckpoint(this.programId)
    if (!ckpt) {
      log.info('no checkpoint found, starting fresh')
      // do an initial batch pass to catch recent history
      await this.batchIndexer.indexBySignatures({ batchSize: cfg.batchSize })
      return
    }

    log.info({ lastSlot: ckpt.last_slot, lastSig: ckpt.last_sig?.slice(0, 16) }, 'cold start backfill')

    // backfill from last checkpoint to current slot
    const rpc = getRpc()
    const currentSlot = await withRetry(() => rpc.getSlot(), 'getSlot')
    const gap = currentSlot - ckpt.last_slot

    if (gap > 0) {
      log.info({ gap, fromSlot: ckpt.last_slot, toSlot: currentSlot }, 'backfilling gap')
      // use signature-based backfill (more reliable than slot-based for gaps)
      await this.batchIndexer.indexBySignatures({ batchSize: cfg.batchSize })
    } else {
      log.info('no gap to backfill')
    }
  }


  private async subscribe() {
    const rpc = getRpc()
    const pubkey = new PublicKey(this.programId)

    log.info('subscribing to program logs via websocket')

    const connect = () => {
      if (this.stopped) return

      this.subId = rpc.onLogs(
        pubkey,
        async (logInfo: Logs) => {
          if (this.stopped) return
          await this.handleLog(logInfo)
        },
        'confirmed',
      )
      log.info({ subId: this.subId }, 'ws subscription active')
    }

    connect()

    this.reconnectLoop(connect)
  }


  private async handleLog(logInfo: Logs) {
    const sig = logInfo.signature

    // dedup
    if (this.seen.has(sig)) return
    this.seen.add(sig)
    // don't let the set grow forever
    if (this.seen.size > 10000) {
      const arr = Array.from(this.seen)
      this.seen = new Set(arr.slice(-5000))
    }

    if (logInfo.err) return // failed tx, skip

    try {
      const rpc = getRpc()
      const tx = await withRetry(
        () => rpc.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0 }),
        `getTx:${sig.slice(0, 8)}`,
      )
      if (!tx) return

      await this.processTx(tx, sig)
    } catch (err: any) {
      log.warn({ sig: sig.slice(0, 16), err: err.message }, 'realtime tx process failed')
    }
  }


  private async processTx(tx: any, sig: string) {
    const db = getDb()
    const msg = tx.transaction.message
    const accountKeys = msg.accountKeys.map((k: any) =>
      typeof k === 'string' ? k : k.pubkey?.toBase58?.() || String(k)
    )
    const signer = accountKeys[0]
    const slot = tx.slot
    const blockTime = tx.blockTime

    const ixs = msg.instructions || []
    for (let i = 0; i < ixs.length; i++) {
      const ix = ixs[i] as any
      const progId = typeof ix.programId === 'string' ? ix.programId : ix.programId?.toBase58?.()
      if (progId !== this.programId) continue

      const rawData = ix.data ? Buffer.from(ix.data, 'base64') : null
      if (!rawData) continue

      const ixKeys = (ix.accounts || []).map((a: any) =>
        typeof a === 'string' ? a : a.toBase58()
      )
      const decoded = this.ixDecoder.decode(rawData, ixKeys)
      if (!decoded) continue

      const sigKey = sig + (i > 0 ? `_${i}` : '')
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
      } catch { /* dupe or transient, move on */ }
    }

    // checkpoint ~every 10th tx, no need to save on every single one
    if (Math.random() < 0.1) {
      await saveCheckpoint(this.programId, slot, sig, 'realtime')
    }
  }


  private reconnectLoop(connectFn: () => void) {
    const check = setInterval(async () => {
      if (this.stopped) {
        clearInterval(check)
        return
      }

      // ping rpc to see if connection is alive
      try {
        const rpc = getRpc()
        await rpc.getSlot()
      } catch {
        log.warn('ws connection may be dead, reconnecting...')
        this.unsubscribe()
        connectFn()
      }
    }, 30_000)
  }


  private unsubscribe() {
    if (this.subId !== null) {
      const rpc = getRpc()
      rpc.removeOnLogsListener(this.subId).catch(() => {})
      this.subId = null
      log.info('ws unsubscribed')
    }
  }
}
