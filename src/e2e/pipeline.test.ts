import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { normalizeIdl } from '../idl/parser.js'
import { InstructionDecoder } from '../decoder/instruction.js'
import { AccountDecoder } from '../decoder/account.js'
import { ixDiscriminator, acctDiscriminator } from '../decoder/discriminator.js'
import BN from 'bn.js'
import fs from 'fs'
import path from 'path'

// e2e pipeline test: IDL → decode → verify
// doesn't need pg — just tests the full decode pipeline with sample IDL

const sampleIdlPath = path.resolve('idl/sample_swap.json')

describe('E2E pipeline', () => {
  let idl: ReturnType<typeof normalizeIdl>
  let ixDecoder: InstructionDecoder
  let acctDecoder: AccountDecoder

  beforeAll(() => {
    const raw = JSON.parse(fs.readFileSync(sampleIdlPath, 'utf-8'))
    idl = normalizeIdl(raw)
    ixDecoder = new InstructionDecoder(idl)
    acctDecoder = new AccountDecoder(idl)
  })

  it('loads and normalizes sample IDL', () => {
    expect(idl.name).toBe('sample_swap')
    expect(idl.instructions).toHaveLength(4)
    expect(idl.accounts).toHaveLength(1)
    expect(idl.events).toHaveLength(2)
    expect(idl.types).toHaveLength(1) // SwapDirection enum
  })

  it('decodes "initialize" instruction', () => {
    const disc = ixDiscriminator('initialize')
    // args: fee (u64) + bump (u8)
    const argsBuf = Buffer.alloc(9)
    new BN('50000').toBuffer('le', 8).copy(argsBuf)
    argsBuf.writeUInt8(254, 8)

    const data = Buffer.concat([disc, argsBuf])
    const keys = ['Auth111', 'Pool222', 'MintA333', 'MintB444', 'System555']

    const decoded = ixDecoder.decode(data, keys)
    expect(decoded).not.toBeNull()
    expect(decoded!.name).toBe('initialize')
    expect(decoded!.args.fee).toBe('50000')
    expect(decoded!.args.bump).toBe(254)
    expect(decoded!.accounts).toHaveLength(5)
    expect(decoded!.accounts[0].name).toBe('authority')
    expect(decoded!.accounts[0].isSigner).toBe(true)
  })

  it('decodes "swap" instruction with enum arg', () => {
    const disc = ixDiscriminator('swap')
    // args: amountIn (u64) + minAmountOut (u64) + direction (enum = u8)
    const argsBuf = Buffer.alloc(17)
    new BN('1000000000').toBuffer('le', 8).copy(argsBuf)
    new BN('900000000').toBuffer('le', 8).copy(argsBuf, 8)
    argsBuf.writeUInt8(1, 16) // BtoA = index 1

    const data = Buffer.concat([disc, argsBuf])
    const keys = ['User', 'Pool', 'TokenA', 'TokenB', 'VaultA', 'VaultB', 'TokenProg']

    const decoded = ixDecoder.decode(data, keys)
    expect(decoded).not.toBeNull()
    expect(decoded!.name).toBe('swap')
    expect(decoded!.args.amountIn).toBe('1000000000')
    expect(decoded!.args.minAmountOut).toBe('900000000')
    expect(decoded!.args.direction).toBe('BtoA')
  })

  it('decodes "addLiquidity" instruction', () => {
    const disc = ixDiscriminator('addLiquidity')
    // args: amountA (u64) + amountB (u64) + minLpTokens (u64)
    const argsBuf = Buffer.alloc(24)
    new BN('5000000').toBuffer('le', 8).copy(argsBuf)
    new BN('3000000').toBuffer('le', 8).copy(argsBuf, 8)
    new BN('100').toBuffer('le', 8).copy(argsBuf, 16)

    const data = Buffer.concat([disc, argsBuf])
    const decoded = ixDecoder.decode(data, Array(9).fill('Key'))
    expect(decoded!.name).toBe('addLiquidity')
    expect(decoded!.args.amountA).toBe('5000000')
    expect(decoded!.args.minLpTokens).toBe('100')
  })

  it('decodes Pool account state', () => {
    const disc = acctDiscriminator('Pool')

    // Pool fields: 6x pubkey(32) + fee(8) + totalLiquidity(16) + bump(1) + paused(1)
    const bodySize = 32 * 6 + 8 + 16 + 1 + 1
    const body = Buffer.alloc(bodySize)
    let off = 0

    // 6 pubkeys
    for (let i = 0; i < 6; i++) {
      body.fill(i + 1, off, off + 32)
      off += 32
    }
    // fee
    new BN('25000').toBuffer('le', 8).copy(body, off); off += 8
    // totalLiquidity (u128)
    new BN('99999999999').toBuffer('le', 16).copy(body, off); off += 16
    // bump
    body.writeUInt8(253, off); off += 1
    // paused
    body.writeUInt8(0, off)

    const data = Buffer.concat([disc, body])
    const decoded = acctDecoder.decode(data)
    expect(decoded).not.toBeNull()
    expect(decoded!.type).toBe('Pool')
    expect(decoded!.data.fee).toBe('25000')
    expect(decoded!.data.totalLiquidity).toBe('99999999999')
    expect(decoded!.data.bump).toBe(253)
    expect(decoded!.data.paused).toBe(false)
  })

  it('rejects unknown discriminator', () => {
    const garbage = Buffer.alloc(32, 0xDE)
    expect(ixDecoder.decode(garbage, [])).toBeNull()
    expect(acctDecoder.decode(garbage)).toBeNull()
  })

  it('handles all 4 instruction types', () => {
    const names = ['initialize', 'swap', 'addLiquidity', 'removeLiquidity']
    for (const name of names) {
      expect(ixDecoder.canDecode(Buffer.concat([ixDiscriminator(name), Buffer.alloc(32)]))).toBe(true)
    }
  })
})
