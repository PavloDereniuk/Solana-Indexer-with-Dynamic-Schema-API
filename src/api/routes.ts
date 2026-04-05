import type { FastifyInstance } from 'fastify'
import { getDb } from '../db/connection.js'
import { childLog } from '../utils/logger.js'
import { applyFilters, applyPagination, parseSortParam } from './filters.js'

const log = childLog('routes')

export function registerRoutes(app: FastifyInstance, prefix: string) {
  const ixTable = `${prefix}_instructions`
  const accTable = `${prefix}_accounts`
  const evtTable = `${prefix}_events`


  app.get('/api/v1/instructions', async (req, reply) => {
    const db = getDb()
    let q = db(ixTable).select('*')
    q = applyFilters(q, req.query as Record<string, string>)
    q = applyPagination(q, req.query as Record<string, string>)
    const sort = parseSortParam((req.query as any).sort)
    if (sort) q = q.orderBy(sort.col, sort.dir)
    else q = q.orderBy('slot', 'desc')
    const rows = await q
    return rows
  })

  app.get('/api/v1/instructions/:sig', async (req, reply) => {
    const { sig } = req.params as { sig: string }
    const db = getDb()
    const row = await db(ixTable).where({ signature: sig }).first()
    if (!row) { reply.code(404); return { error: 'not found' } }
    return row
  })


  app.get('/api/v1/accounts', async (req, reply) => {
    const db = getDb()
    let q = db(accTable).select('*')
    q = applyFilters(q, req.query as Record<string, string>)
    q = applyPagination(q, req.query as Record<string, string>)
    const sort = parseSortParam((req.query as any).sort)
    if (sort) q = q.orderBy(sort.col, sort.dir)
    else q = q.orderBy('slot', 'desc')
    const rows = await q
    return rows
  })

  app.get('/api/v1/accounts/:pubkey', async (req, reply) => {
    const { pubkey } = req.params as { pubkey: string }
    const db = getDb()
    // latest snapshot
    const row = await db(accTable)
      .where({ pubkey })
      .orderBy('slot', 'desc')
      .first()
    if (!row) { reply.code(404); return { error: 'not found' } }
    return row
  })


  app.get('/api/v1/events', async (req, reply) => {
    const db = getDb()
    const hasEvt = await db.schema.hasTable(evtTable)
    if (!hasEvt) return []

    let q = db(evtTable).select('*')
    q = applyFilters(q, req.query as Record<string, string>)
    q = applyPagination(q, req.query as Record<string, string>)
    q = q.orderBy('slot', 'desc')
    return await q
  })


  app.get('/api/v1/stats/overview', async (req, reply) => {
    const db = getDb()
    const [totalIx, uniqueSigners, lastSlotRow, acctCount] = await Promise.all([
      db(ixTable).count('* as cnt').first(),
      db(ixTable).countDistinct('signer as cnt').first(),
      db(ixTable).max('slot as last_slot').first(),
      db(accTable).countDistinct('pubkey as cnt').first().catch(() => ({ cnt: 0 })),
    ])

    return {
      total_instructions: Number(totalIx?.cnt || 0),
      unique_signers: Number(uniqueSigners?.cnt || 0),
      last_indexed_slot: Number(lastSlotRow?.last_slot || 0),
      total_accounts: Number(acctCount?.cnt || 0),
    }
  })


  // FIXME: should probably cache this, gets slow with >100k rows
  app.get('/api/v1/stats/instructions', async (req, reply) => {
    const db = getDb()
    const { period } = req.query as { period?: string }

    let interval = '1 day'
    if (period === '1h') interval = '1 hour'
    else if (period === '7d') interval = '7 days'
    else if (period === '1d') interval = '1 day'

    const rows = await db(ixTable)
      .select('instruction_name')
      .count('* as count')
      .whereRaw(`block_time > NOW() - INTERVAL '${interval}'`)
      .groupBy('instruction_name')
      .orderBy('count', 'desc')

    const out: Record<string, number> = {}
    for (const r of rows) {
      out[r.instruction_name as string] = Number(r.count)
    }
    return out
  })


  app.get('/api/v1/stats/top-signers', async (req, reply) => {
    const db = getDb()
    const limit = Math.min(parseInt((req.query as any).limit || '10', 10), 100)

    const rows = await db(ixTable)
      .select('signer')
      .count('* as tx_count')
      .groupBy('signer')
      .orderBy('tx_count', 'desc')
      .limit(limit)

    return rows
  })


  log.info({ prefix }, 'routes registered')
}
