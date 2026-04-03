import { childLog } from '../utils/logger.js'
import { buildAcctMap } from './discriminator.js'
import { BorshReader } from './borsh.js'
import type { NormalizedIdl, IdlAccountDef, IdlTypeDef } from '../idl/types.js'

const log = childLog('acct-decoder')

export interface DecodedAccount {
  type: string
  data: Record<string, any>
}

export class AccountDecoder {
  private acctMap: Map<string, IdlAccountDef>
  private typeDefs: Map<string, IdlTypeDef>

  constructor(idl: NormalizedIdl) {
    this.acctMap = buildAcctMap(idl)
    this.typeDefs = new Map(idl.types.map(t => [t.name, t]))
  }

  decode(data: Buffer): DecodedAccount | null {
    if (data.length < 8) return null

    const disc = data.subarray(0, 8).toString('hex')
    const acctDef = this.acctMap.get(disc)
    if (!acctDef) return null

    if (!acctDef.type?.fields) {
      log.debug({ name: acctDef.name }, 'no fields defined for account')
      return { type: acctDef.name, data: {} }
    }

    const reader = new BorshReader(data.subarray(8), this.typeDefs)
    const decoded = reader.readFields(acctDef.type.fields)

    return { type: acctDef.name, data: decoded }
  }

  canDecode(data: Buffer): boolean {
    if (data.length < 8) return false
    return this.acctMap.has(data.subarray(0, 8).toString('hex'))
  }
}
