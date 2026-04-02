// anchor IDL types — covers both v0.29 and v0.30+ formats

export interface IdlField {
  name: string
  type: IdlType
}

export type IdlType =
  | string // "u8", "u64", "bool", "publicKey", "pubkey", "string", "bytes"
  | { vec: IdlType }
  | { option: IdlType }
  | { array: [IdlType, number] }
  | { defined: string }
  | { hashMap: [IdlType, IdlType] }

export interface IdlAccount {
  name: string
  isMut?: boolean
  isSigner?: boolean
  // v0.30+
  writable?: boolean
  signer?: boolean
}

export interface IdlInstruction {
  name: string
  discriminator?: number[]
  accounts: IdlAccount[]
  args: IdlField[]
}

export interface IdlTypeDef {
  name: string
  type: {
    kind: 'struct' | 'enum'
    fields?: IdlField[]
    variants?: { name: string; fields?: IdlField[] }[]
  }
}

export interface IdlEvent {
  name: string
  fields: IdlField[]
}

export interface IdlAccountDef {
  name: string
  discriminator?: number[]
  type?: {
    kind: 'struct'
    fields: IdlField[]
  }
}

// normalized IDL — what we actually work with
export interface NormalizedIdl {
  name: string
  version: string
  programId?: string
  instructions: IdlInstruction[]
  accounts: IdlAccountDef[]
  types: IdlTypeDef[]
  events: IdlEvent[]
}
