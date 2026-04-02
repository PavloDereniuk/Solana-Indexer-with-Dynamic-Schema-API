import type { Knex } from 'knex'
import type { IdlType, IdlField } from './types.js'

export function addColumn(table: Knex.CreateTableBuilder, field: IdlField, typeDefs: Map<string, any>) {
  const col = mapType(table, field.name, field.type, typeDefs)
  return col
}


function mapType(
  t: Knex.CreateTableBuilder,
  name: string,
  typ: IdlType,
  typeDefs: Map<string, any>,
): Knex.ColumnBuilder {
  if (typeof typ === 'string') return mapPrimitive(t, name, typ)

  if ('vec' in typ) return t.jsonb(name)

  if ('option' in typ) {
    const col = mapType(t, name, typ.option, typeDefs)
    col.nullable()
    return col
  }

  if ('array' in typ) return t.jsonb(name)

  if ('hashMap' in typ) return t.jsonb(name)

  if ('defined' in typ) {
    const def = typeDefs.get(typ.defined)
    if (def?.type?.kind === 'enum') {
      return t.string(name, 64)
    }
    // nested struct -> jsonb
    return t.jsonb(name)
  }

  // fallback
  return t.jsonb(name)
}


function mapPrimitive(t: Knex.CreateTableBuilder, name: string, typ: string): Knex.ColumnBuilder {
  switch (typ) {
    case 'bool': return t.boolean(name)

    case 'u8': case 'i8':
    case 'u16': case 'i16':
    case 'u32': case 'i32':
      return t.integer(name)

    // u64 can exceed Number.MAX_SAFE_INTEGER, BIGINT isn't enough either
    // NUMERIC(40,0) keeps full precision, we return as string in API
    case 'u64': case 'i64':
    case 'u128': case 'i128':
      return t.decimal(name, 40, 0)

    case 'f32': case 'f64':
      return t.float(name)

    case 'publicKey':
    case 'pubkey':
      return t.string(name, 44)

    case 'string':
      return t.text(name)

    case 'bytes':
      return t.binary(name)

    default:
      // unknown primitive, store raw
      return t.text(name)
  }
}

// not exhaustive, just the ones that actually show up in anchor IDLs
const PG_RESERVED = new Set([
  'user', 'order', 'group', 'select', 'table', 'index',
  'column', 'check', 'primary', 'key', 'default', 'constraint',
  'references', 'foreign', 'grant', 'limit', 'offset', 'where',
  'from', 'to', 'type', 'timestamp', 'end', 'all',
])

export function sanitizeColName(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase()
  if (PG_RESERVED.has(clean)) return `_${clean}`
  return clean
}
