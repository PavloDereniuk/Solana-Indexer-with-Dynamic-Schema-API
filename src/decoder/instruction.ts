import { childLog } from '../utils/logger.js'
import { buildIxMap } from './discriminator.js'
import { BorshReader } from './borsh.js'
import type { NormalizedIdl, IdlInstruction, IdlTypeDef } from '../idl/types.js'

const log = childLog('ix-decoder')

export interface DecodedInstruction {
  name: string
  args: Record<string, any>
  accounts: { name: string; pubkey: string; isMut: boolean; isSigner: boolean }[]
}

export class InstructionDecoder {
  private ixMap: Map<string, IdlInstruction>
  private typeDefs: Map<string, IdlTypeDef>

  constructor(idl: NormalizedIdl) {
    this.ixMap = buildIxMap(idl)
    this.typeDefs = new Map(idl.types.map(t => [t.name, t]))
    // also add account type defs — some instructions reference them
    for (const a of idl.accounts) {
      if (a.type) {
        this.typeDefs.set(a.name, { name: a.name, type: a.type as any })
      }
    }
  }

  decode(data: Buffer, accountKeys: string[]): DecodedInstruction | null {
    if (data.length < 8) {
      log.debug('ix data too short, skipping')
      return null
    }

    const disc = data.subarray(0, 8).toString('hex')
    const ixDef = this.ixMap.get(disc)
    if (!ixDef) return null // not our program's instruction

    const reader = new BorshReader(data.subarray(8), this.typeDefs)
    const args = reader.readFields(ixDef.args)

    // map account keys to named accounts from IDL
    const accounts = ixDef.accounts.map((acc, idx) => ({
      name: acc.name,
      pubkey: accountKeys[idx] || 'unknown',
      isMut: acc.isMut ?? false,
      isSigner: acc.isSigner ?? false,
    }))

    return { name: ixDef.name, args, accounts }
  }

  // check if data matches any known instruction
  canDecode(data: Buffer): boolean {
    if (data.length < 8) return false
    return this.ixMap.has(data.subarray(0, 8).toString('hex'))
  }
}
