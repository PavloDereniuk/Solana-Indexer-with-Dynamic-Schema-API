import fs from 'fs'
import path from 'path'
import { childLog } from '../utils/logger.js'
import type { NormalizedIdl, IdlInstruction, IdlAccountDef, IdlTypeDef, IdlEvent, IdlField, IdlAccount } from './types.js'

const log = childLog('idl-parser')

export function loadIdl(filePath: string): NormalizedIdl {
  const raw = fs.readFileSync(path.resolve(filePath), 'utf-8')
  const json = JSON.parse(raw)
  return normalizeIdl(json)
}

// v0.30+ added metadata/address fields; v0.29 has neither
function isV030(idl: any): boolean {
  return !!(idl.metadata || idl.address)
}
// could also check idl.metadata?.spec but haven't seen IDLs without address yet

export function normalizeIdl(raw: any): NormalizedIdl {
  if (isV030(raw)) return normalizeV030(raw)
  return normalizeV029(raw)
}


function normalizeV029(idl: any): NormalizedIdl {
  const name = idl.name || 'unknown'
  const ver = idl.version || '0.0.0'

  const instructions: IdlInstruction[] = (idl.instructions || []).map((ix: any) => ({
    name: ix.name,
    accounts: (ix.accounts || []).map(normalizeAcct),
    args: ix.args || [],
  }))

  // v0.29: accounts have full type definition inline
  const accounts: IdlAccountDef[] = (idl.accounts || []).map((a: any) => ({
    name: a.name,
    type: a.type,
  }))

  const types: IdlTypeDef[] = idl.types || []
  const events: IdlEvent[] = (idl.events || []).map((ev: any) => ({
    name: ev.name,
    fields: ev.fields || [],
  }))

  log.debug({ name, ver, ixCount: instructions.length }, 'parsed v0.29 idl')
  return { name, version: ver, instructions, accounts, types, events }
}


function normalizeV030(idl: any): NormalizedIdl {
  const meta = idl.metadata || {}
  const name = meta.name || idl.name || 'unknown'
  const ver = meta.version || '0.0.0'
  const programId = idl.address

  const instructions: IdlInstruction[] = (idl.instructions || []).map((ix: any) => ({
    name: ix.name,
    discriminator: ix.discriminator,
    accounts: (ix.accounts || []).map(normalizeAcct),
    args: ix.args || [],
  }))

  // annoying: v0.30 moved account field defs into types[], so we need
  // to cross-reference by name to get the actual struct layout
  const typesMap = new Map<string, IdlTypeDef>()
  for (const t of (idl.types || [])) {
    typesMap.set(t.name, t)
  }

  const accounts: IdlAccountDef[] = (idl.accounts || []).map((a: any) => {
    const typeDef = typesMap.get(a.name)
    return {
      name: a.name,
      discriminator: a.discriminator,
      type: typeDef?.type,
    }
  })

  // types minus account defs
  const acctNames = new Set((idl.accounts || []).map((a: any) => a.name))
  const types: IdlTypeDef[] = (idl.types || []).filter((t: any) => !acctNames.has(t.name))

  const events: IdlEvent[] = (idl.events || []).map((ev: any) => ({
    name: ev.name,
    fields: ev.fields || [],
  }))

  log.debug({ name, ver, programId, ixCount: instructions.length }, 'parsed v0.30+ idl')
  return { name, version: ver, programId, instructions, accounts, types, events }
}


function normalizeAcct(acc: any): IdlAccount {
  return {
    name: acc.name,
    isMut: acc.isMut ?? acc.writable ?? false,
    isSigner: acc.isSigner ?? acc.signer ?? false,
  }
}

export function validateIdl(idl: NormalizedIdl): string[] {
  const errs: string[] = []
  if (!idl.name) errs.push('missing idl name')
  if (!idl.instructions.length) errs.push('no instructions found')
  // accounts can be empty for some programs, that's ok
  return errs
}
