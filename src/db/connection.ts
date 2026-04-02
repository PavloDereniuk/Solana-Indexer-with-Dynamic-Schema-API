import knex, { Knex } from 'knex'
import { cfg } from '../utils/config.js'
import { childLog } from '../utils/logger.js'

const log = childLog('db')

let _db: Knex | null = null

export function getDb(): Knex {
  if (!_db) {
    _db = knex({
      client: 'pg',
      connection: cfg.dbUrl,
      pool: { min: 2, max: 10 },
      // TODO: add pgbouncer support for prod deployments
    })
    log.info('pg pool created')
  }
  return _db
}

export async function closeDb() {
  if (_db) {
    await _db.destroy()
    _db = null
    log.info('pg pool closed')
  }
}

export async function initDb() {
  const db = getDb()

  const hasState = await db.schema.hasTable('indexer_state')
  if (!hasState) {
    await db.schema.createTable('indexer_state', (t) => {
      t.string('program_id', 44).primary()
      t.bigInteger('last_slot').defaultTo(0)
      t.string('last_sig', 128)
      t.string('mode', 16).defaultTo('batch')
      t.timestamp('updated_at').defaultTo(db.fn.now())
    })
    log.info('created indexer_state table')
  }
}
