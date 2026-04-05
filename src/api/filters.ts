import type { Knex } from 'knex'

const OPS = ['eq', 'gt', 'gte', 'lt', 'lte', 'in', 'like'] as const
type Op = typeof OPS[number]

// reserved params that aren't filters
const SKIP = new Set(['limit', 'offset', 'cursor', 'sort', 'period'])

export function applyFilters(
  query: Knex.QueryBuilder,
  params: Record<string, string>,
): Knex.QueryBuilder {
  for (const [key, val] of Object.entries(params)) {
    if (SKIP.has(key) || !val) continue

    // check for operator suffix: field_gte, field_lt, etc
    const parsed = parseFilterKey(key)
    if (!parsed) continue

    const { field, op } = parsed

    switch (op) {
      case 'eq':
        query = query.where(field, val)
        break
      case 'gt':
        query = query.where(field, '>', val)
        break
      case 'gte':
        query = query.where(field, '>=', val)
        break
      case 'lt':
        query = query.where(field, '<', val)
        break
      case 'lte':
        query = query.where(field, '<=', val)
        break
      case 'in':
        query = query.whereIn(field, val.split(','))
        break
      case 'like':
        query = query.where(field, 'like', `%${val}%`)
        break
    }
  }
  return query
}


function parseFilterKey(key: string): { field: string; op: Op } | null {
  // try operator suffix first: slot_gte, instruction_name_in
  for (const op of OPS) {
    const suffix = `_${op}`
    if (key.endsWith(suffix)) {
      return { field: key.slice(0, -suffix.length), op }
    }
  }

  // no operator? treat as equality: instruction_name=transfer
  if (!SKIP.has(key)) {
    return { field: key, op: 'eq' }
  }
  return null
}


export function applyPagination(
  query: Knex.QueryBuilder,
  params: Record<string, string>,
): Knex.QueryBuilder {
  const limit = Math.min(parseInt(params.limit || '50', 10), 1000)
  query = query.limit(limit)

  if (params.offset) {
    query = query.offset(parseInt(params.offset, 10))
  }

  // cursor-based: use slot as cursor
  if (params.cursor) {
    query = query.where('slot', '<', parseInt(params.cursor, 10))
  }

  return query
}


export function parseSortParam(sort?: string): { col: string; dir: 'asc' | 'desc' } | null {
  if (!sort) return null
  const parts = sort.split(':')
  const col = parts[0]
  const dir = parts[1] === 'asc' ? 'asc' : 'desc'
  const allowed = ['slot', 'block_time', 'instruction_name', 'signer', 'indexed_at']
  if (!allowed.includes(col)) return null
  return { col, dir }
}
