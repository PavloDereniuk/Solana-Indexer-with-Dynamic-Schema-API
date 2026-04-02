import type { Knex } from 'knex'
import { childLog } from '../utils/logger.js'
import { addColumn, sanitizeColName } from './type-map.js'
import type { NormalizedIdl, IdlTypeDef, IdlField } from './types.js'

const log = childLog('schema-gen')

export interface SchemaResult {
  tables: string[]
  prefix: string
}


export async function generateSchema(db: Knex, idl: NormalizedIdl): Promise<SchemaResult> {
  const pfx = sanitizeColName(idl.name)
  const typeDefs = buildTypeMap(idl.types)
  const tables: string[] = []

  // instructions table
  const ixTable = `${pfx}_instructions`
  if (!(await db.schema.hasTable(ixTable))) {
    await db.schema.createTable(ixTable, (t) => {
      t.string('signature', 128).primary()
      t.string('instruction_name', 128).notNullable().index()
      t.bigInteger('slot').notNullable().index()
      t.integer('tx_idx').defaultTo(0)
      t.integer('ix_idx').defaultTo(0)
      t.timestamp('block_time').index()

      // signer + fee payer
      t.string('signer', 44).index()

      // all account keys as jsonb array
      t.jsonb('accounts')

      // decoded args stored as jsonb — flexible for any instruction
      t.jsonb('args')

      // raw data for debugging
      t.text('raw_data')

      t.timestamp('indexed_at').defaultTo(db.fn.now())
    })
    log.info({ table: ixTable }, 'created instructions table')
    tables.push(ixTable)
  }

  // accounts table — decoded account state snapshots
  const accTable = `${pfx}_accounts`
  if (!(await db.schema.hasTable(accTable))) {
    await db.schema.createTable(accTable, (t) => {
      t.string('pubkey', 44).notNullable()
      t.string('account_type', 128).notNullable()
      t.bigInteger('slot').notNullable()
      t.jsonb('data').notNullable()
      t.string('owner', 44)
      t.bigInteger('lamports')
      t.timestamp('indexed_at').defaultTo(db.fn.now())

      t.primary(['pubkey', 'slot'])
      t.index(['account_type'])
      t.index(['slot'])
    })
    log.info({ table: accTable }, 'created accounts table')
    tables.push(accTable)
  }

  // events table (if IDL has events)
  if (idl.events.length > 0) {
    const evtTable = `${pfx}_events`
    if (!(await db.schema.hasTable(evtTable))) {
      await db.schema.createTable(evtTable, (t) => {
        t.increments('id').primary()
        t.string('event_name', 128).notNullable().index()
        t.string('signature', 128).notNullable().index()
        t.bigInteger('slot').notNullable().index()
        t.jsonb('data')
        t.timestamp('block_time')
        t.timestamp('indexed_at').defaultTo(db.fn.now())
      })
      log.info({ table: evtTable }, 'created events table')
      tables.push(evtTable)
    }
  }

  return { tables, prefix: pfx }
}


function buildTypeMap(types: IdlTypeDef[]): Map<string, IdlTypeDef> {
  const m = new Map<string, IdlTypeDef>()
  for (const t of types) m.set(t.name, t)
  return m
}


// drop all tables for a program — useful for re-indexing
export async function dropSchema(db: Knex, prefix: string) {
  const candidates = [`${prefix}_instructions`, `${prefix}_accounts`, `${prefix}_events`]
  for (const tbl of candidates) {
    if (await db.schema.hasTable(tbl)) {
      await db.schema.dropTable(tbl)
      log.info({ table: tbl }, 'dropped')
    }
  }
}
