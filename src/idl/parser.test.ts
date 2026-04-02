import { describe, it, expect } from 'vitest'
import { normalizeIdl, validateIdl } from './parser.js'

// minimal v0.29 IDL
const v029Idl = {
  version: '0.1.0',
  name: 'token_swap',
  instructions: [
    {
      name: 'initialize',
      accounts: [
        { name: 'authority', isMut: true, isSigner: true },
        { name: 'pool', isMut: true, isSigner: false },
      ],
      args: [
        { name: 'fee', type: 'u64' },
        { name: 'nonce', type: 'u8' },
      ],
    },
    {
      name: 'swap',
      accounts: [{ name: 'user', isMut: false, isSigner: true }],
      args: [
        { name: 'amountIn', type: 'u64' },
        { name: 'minOut', type: 'u64' },
      ],
    },
  ],
  accounts: [
    {
      name: 'Pool',
      type: {
        kind: 'struct' as const,
        fields: [
          { name: 'authority', type: 'publicKey' },
          { name: 'fee', type: 'u64' },
          { name: 'bump', type: 'u8' },
        ],
      },
    },
  ],
  types: [
    {
      name: 'SwapDirection',
      type: { kind: 'enum' as const, variants: [{ name: 'AtoB' }, { name: 'BtoA' }] },
    },
  ],
  events: [
    { name: 'SwapEvent', fields: [{ name: 'amount', type: 'u64' }] },
  ],
}

// v0.30+ format
const v030Idl = {
  address: 'So11111111111111111111111111111111111111112',
  metadata: { name: 'staking_v2', version: '2.0.0', spec: '0.1.0' },
  instructions: [
    {
      name: 'stake',
      discriminator: [206, 176, 202, 18, 200, 209, 179, 108],
      accounts: [
        { name: 'user', writable: true, signer: true },
        { name: 'vault', writable: true },
      ],
      args: [{ name: 'amount', type: 'u64' }],
    },
  ],
  accounts: [
    { name: 'StakeAccount', discriminator: [100, 200, 50, 25, 12, 6, 3, 1] },
  ],
  types: [
    {
      name: 'StakeAccount',
      type: {
        kind: 'struct' as const,
        fields: [
          { name: 'owner', type: 'pubkey' },
          { name: 'staked', type: 'u64' },
          { name: 'lastClaim', type: 'i64' },
        ],
      },
    },
  ],
  events: [],
}


describe('IDL parser', () => {
  it('parses v0.29 format', () => {
    const idl = normalizeIdl(v029Idl)
    expect(idl.name).toBe('token_swap')
    expect(idl.version).toBe('0.1.0')
    expect(idl.instructions).toHaveLength(2)
    expect(idl.accounts).toHaveLength(1)
    expect(idl.types).toHaveLength(1)
    expect(idl.events).toHaveLength(1)
  })

  it('normalizes v0.29 account flags', () => {
    const idl = normalizeIdl(v029Idl)
    const acc = idl.instructions[0].accounts[0]
    expect(acc.isMut).toBe(true)
    expect(acc.isSigner).toBe(true)
  })

  it('parses v0.30+ format', () => {
    const idl = normalizeIdl(v030Idl)
    expect(idl.name).toBe('staking_v2')
    expect(idl.version).toBe('2.0.0')
    expect(idl.programId).toBe('So11111111111111111111111111111111111111112')
    expect(idl.instructions).toHaveLength(1)
    expect(idl.instructions[0].discriminator).toBeDefined()
  })

  it('resolves v0.30+ account types from types[]', () => {
    const idl = normalizeIdl(v030Idl)
    expect(idl.accounts[0].type).toBeDefined()
    expect(idl.accounts[0].type!.fields).toHaveLength(3)
    // StakeAccount should NOT appear in types (it's an account)
    expect(idl.types).toHaveLength(0)
  })

  it('normalizes v0.30+ writable/signer to isMut/isSigner', () => {
    const idl = normalizeIdl(v030Idl)
    const acc = idl.instructions[0].accounts[0]
    expect(acc.isMut).toBe(true)
    expect(acc.isSigner).toBe(true)
  })

  it('validates ok for good idl', () => {
    const errs = validateIdl(normalizeIdl(v029Idl))
    expect(errs).toHaveLength(0)
  })

  it('catches missing name and instructions', () => {
    const errs = validateIdl(normalizeIdl({ instructions: [] }))
    expect(errs.length).toBeGreaterThan(0)
  })
})
