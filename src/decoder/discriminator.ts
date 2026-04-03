import { createHash } from 'crypto'
import type { NormalizedIdl, IdlInstruction, IdlAccountDef } from '../idl/types.js'

// anchor's discriminator: first 8 bytes of sha256("global:<ix_name>")
// accounts use sha256("account:<Name>") instead

export function ixDiscriminator(name: string): Buffer {
  // anchor uses sighash which is sha256("global:<snake_case_name>")[0..8]
  const hash = createHash('sha256').update(`global:${toSnake(name)}`).digest()
  return hash.subarray(0, 8)
}

export function acctDiscriminator(name: string): Buffer {
  const hash = createHash('sha256').update(`account:${name}`).digest()
  return hash.subarray(0, 8)
}


// build lookup: discriminator hex -> instruction def
export function buildIxMap(idl: NormalizedIdl): Map<string, IdlInstruction> {
  const m = new Map<string, IdlInstruction>()
  for (const ix of idl.instructions) {
    let disc: Buffer
    if (ix.discriminator) {
      disc = Buffer.from(ix.discriminator)
    } else {
      disc = ixDiscriminator(ix.name)
    }
    m.set(disc.toString('hex'), ix)
  }
  return m
}

// build lookup for account types
export function buildAcctMap(idl: NormalizedIdl): Map<string, IdlAccountDef> {
  const m = new Map<string, IdlAccountDef>()
  for (const acc of idl.accounts) {
    let disc: Buffer
    if (acc.discriminator) {
      disc = Buffer.from(acc.discriminator)
    } else {
      disc = acctDiscriminator(acc.name)
    }
    m.set(disc.toString('hex'), acc)
  }
  return m
}

function toSnake(s: string): string {
  return s.replace(/([A-Z])/g, '_$1').toLowerCase().replace(/^_/, '')
}
