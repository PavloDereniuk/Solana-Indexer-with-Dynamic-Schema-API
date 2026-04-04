import type { Knex } from 'knex'
import { getDb } from '../db/connection.js'
import { childLog } from '../utils/logger.js'

const log = childLog('state')

export interface Checkpoint {
  program_id: string
  last_slot: number
  last_sig: string | null
  mode: 'batch' | 'realtime'
  updated_at: Date
}


export async function loadCheckpoint(programId: string): Promise<Checkpoint | null> {
  const db = getDb()
  const row = await db('indexer_state').where({ program_id: programId }).first()
  if (!row) return null
  log.debug({ slot: row.last_slot, mode: row.mode }, 'loaded checkpoint')
  return row as Checkpoint
}


export async function saveCheckpoint(
  programId: string,
  slot: number,
  sig: string | null,
  mode: 'batch' | 'realtime',
) {
  const db = getDb()

  // knex doesn't have a nice upsert, so check-then-insert
  const exists = await db('indexer_state').where({ program_id: programId }).first()
  if (exists) {
    await db('indexer_state').where({ program_id: programId }).update({
      last_slot: slot,
      last_sig: sig,
      mode,
      updated_at: db.fn.now(),
    })
  } else {
    await db('indexer_state').insert({
      program_id: programId,
      last_slot: slot,
      last_sig: sig,
      mode,
    })
  }
  log.debug({ programId, slot, mode }, 'checkpoint saved')
}
