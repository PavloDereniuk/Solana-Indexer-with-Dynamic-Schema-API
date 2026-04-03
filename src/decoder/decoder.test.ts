import { describe, it, expect } from 'vitest'
import { createHash } from 'crypto'
import { ixDiscriminator, acctDiscriminator } from './discriminator.js'
import { BorshReader } from './borsh.js'
import { InstructionDecoder } from './instruction.js'
import { AccountDecoder } from './account.js'
import type { NormalizedIdl } from '../idl/types.js'
import BN from 'bn.js'


describe('discriminator', () => {
  it('computes anchor ix discriminator correctly', () => {
    // sha256("global:initialize")[0..8]
    const expected = createHash('sha256').update('global:initialize').digest().subarray(0, 8)
    expect(ixDiscriminator('initialize')).toEqual(expected)
  })

  it('converts camelCase to snake_case for discriminator', () => {
    const disc = ixDiscriminator('createPool')
    const expected = createHash('sha256').update('global:create_pool').digest().subarray(0, 8)
    expect(disc).toEqual(expected)
  })

  it('computes account discriminator', () => {
    const disc = acctDiscriminator('Pool')
    const expected = createHash('sha256').update('account:Pool').digest().subarray(0, 8)
    expect(disc).toEqual(expected)
  })
})


describe('BorshReader', () => {
  const noTypes = new Map()

  it('reads u8, u16, u32', () => {
    const buf = Buffer.alloc(7)
    buf.writeUInt8(42, 0)
    buf.writeUInt16LE(1000, 1)
    buf.writeUInt32LE(999999, 3)
    const r = new BorshReader(buf, noTypes)
    expect(r.readType('u8')).toBe(42)
    expect(r.readType('u16')).toBe(1000)
    expect(r.readType('u32')).toBe(999999)
  })

  it('reads u64 as string', () => {
    const buf = Buffer.alloc(8)
    // write 1_000_000_000 as LE
    const bn = new BN('1000000000')
    bn.toBuffer('le', 8).copy(buf)
    const r = new BorshReader(buf, noTypes)
    expect(r.readType('u64')).toBe('1000000000')
  })

  it('reads bool', () => {
    const buf = Buffer.from([1, 0])
    const r = new BorshReader(buf, noTypes)
    expect(r.readType('bool')).toBe(true)
    expect(r.readType('bool')).toBe(false)
  })

  it('reads string (length-prefixed)', () => {
    const str = 'hello'
    const buf = Buffer.alloc(4 + str.length)
    buf.writeUInt32LE(str.length, 0)
    buf.write(str, 4)
    const r = new BorshReader(buf, noTypes)
    expect(r.readType('string')).toBe('hello')
  })

  it('reads publicKey as base58', () => {
    // 32 zero bytes => base58 "1" repeated
    const buf = Buffer.alloc(32, 0)
    buf[31] = 1 // small nonzero value
    const r = new BorshReader(buf, noTypes)
    const pk = r.readType('publicKey')
    expect(typeof pk).toBe('string')
    expect(pk.length).toBeGreaterThan(0)
  })

  it('reads option (none and some)', () => {
    // None
    const noneBuf = Buffer.from([0])
    const r1 = new BorshReader(noneBuf, noTypes)
    expect(r1.readType({ option: 'u8' })).toBeNull()

    // Some(42)
    const someBuf = Buffer.from([1, 42])
    const r2 = new BorshReader(someBuf, noTypes)
    expect(r2.readType({ option: 'u8' })).toBe(42)
  })

  it('reads vec', () => {
    // vec of u8, length 3: [10, 20, 30]
    const buf = Buffer.alloc(4 + 3)
    buf.writeUInt32LE(3, 0)
    buf[4] = 10; buf[5] = 20; buf[6] = 30
    const r = new BorshReader(buf, noTypes)
    expect(r.readType({ vec: 'u8' })).toEqual([10, 20, 30])
  })

  it('reads struct fields in order', () => {
    const buf = Buffer.alloc(5)
    buf.writeUInt32LE(100, 0)
    buf.writeUInt8(1, 4) // bool true
    const r = new BorshReader(buf, noTypes)
    const out = r.readFields([
      { name: 'amount', type: 'u32' },
      { name: 'active', type: 'bool' },
    ])
    expect(out).toEqual({ amount: 100, active: true })
  })
})


describe('InstructionDecoder', () => {
  const testIdl: NormalizedIdl = {
    name: 'test_prog',
    version: '0.1.0',
    instructions: [
      {
        name: 'initialize',
        accounts: [
          { name: 'authority', isMut: true, isSigner: true },
          { name: 'vault', isMut: true, isSigner: false },
        ],
        args: [
          { name: 'amount', type: 'u64' },
          { name: 'bump', type: 'u8' },
        ],
      },
    ],
    accounts: [],
    types: [],
    events: [],
  }

  it('decodes a matching instruction', () => {
    const decoder = new InstructionDecoder(testIdl)

    // build valid instruction data: discriminator + args
    const disc = ixDiscriminator('initialize')
    const argsBuf = Buffer.alloc(9) // u64 (8) + u8 (1)
    new BN('500000').toBuffer('le', 8).copy(argsBuf)
    argsBuf.writeUInt8(255, 8)

    const data = Buffer.concat([disc, argsBuf])
    const keys = ['AuthPubkey111', 'VaultPubkey222']

    const result = decoder.decode(data, keys)
    expect(result).not.toBeNull()
    expect(result!.name).toBe('initialize')
    expect(result!.args.amount).toBe('500000')
    expect(result!.args.bump).toBe(255)
    expect(result!.accounts[0].pubkey).toBe('AuthPubkey111')
    expect(result!.accounts[0].isMut).toBe(true)
  })

  it('returns null for unknown discriminator', () => {
    const decoder = new InstructionDecoder(testIdl)
    const data = Buffer.alloc(16, 0xff)
    expect(decoder.decode(data, [])).toBeNull()
  })

  it('returns null for short data', () => {
    const decoder = new InstructionDecoder(testIdl)
    expect(decoder.decode(Buffer.alloc(4), [])).toBeNull()
  })
})


describe('AccountDecoder', () => {
  const testIdl: NormalizedIdl = {
    name: 'test_prog',
    version: '0.1.0',
    instructions: [],
    accounts: [
      {
        name: 'Vault',
        type: {
          kind: 'struct',
          fields: [
            { name: 'authority', type: 'publicKey' },
            { name: 'balance', type: 'u64' },
            { name: 'locked', type: 'bool' },
          ],
        },
      },
    ],
    types: [],
    events: [],
  }

  it('decodes matching account data', () => {
    const decoder = new AccountDecoder(testIdl)
    const disc = acctDiscriminator('Vault')

    // authority (32 bytes) + balance (8) + locked (1)
    const body = Buffer.alloc(32 + 8 + 1)
    body.fill(0xAA, 0, 32) // fake pubkey
    new BN('1000000000').toBuffer('le', 8).copy(body, 32)
    body.writeUInt8(1, 40) // locked = true

    const data = Buffer.concat([disc, body])
    const result = decoder.decode(data)
    expect(result).not.toBeNull()
    expect(result!.type).toBe('Vault')
    expect(result!.data.balance).toBe('1000000000')
    expect(result!.data.locked).toBe(true)
  })

  it('returns null for unknown account', () => {
    const decoder = new AccountDecoder(testIdl)
    expect(decoder.decode(Buffer.alloc(100, 0))).toBeNull()
  })
})
