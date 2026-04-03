import BN from 'bn.js'
import type { IdlType, IdlField, IdlTypeDef } from '../idl/types.js'

// anchor's BorshCoder works but needs the raw IDL format, and we normalize
// to support both v0.29 + v0.30. also want partial decode if buffer truncated.
export class BorshReader {
  private buf: Buffer
  private pos: number
  private typeDefs: Map<string, IdlTypeDef>

  constructor(data: Buffer, typeDefs: Map<string, IdlTypeDef>) {
    this.buf = data
    this.pos = 0
    this.typeDefs = typeDefs
  }

  get offset() { return this.pos }
  get remaining() { return this.buf.length - this.pos }

  readFields(fields: IdlField[]): Record<string, any> {
    const out: Record<string, any> = {}
    for (const f of fields) {
      try {
        out[f.name] = this.readType(f.type)
      } catch {
        // partial decode is fine, store what we got
        out[f.name] = null
        break
      }
    }
    return out
  }

  readType(typ: IdlType): any {
    if (typeof typ === 'string') return this.readPrimitive(typ)

    if ('vec' in typ) return this.readVec(typ.vec)
    if ('option' in typ) return this.readOption(typ.option)
    if ('array' in typ) return this.readFixedArray(typ.array[0], typ.array[1])
    if ('defined' in typ) return this.readDefined(typ.defined)
    if ('hashMap' in typ) return this.readHashMap(typ.hashMap[0], typ.hashMap[1])

    return null
  }


  private readPrimitive(typ: string): any {
    switch (typ) {
      case 'bool': return this.readU8() !== 0
      case 'u8': return this.readU8()
      case 'i8': return this.readI8()
      case 'u16': return this.readU16()
      case 'i16': return this.readI16()
      case 'u32': return this.readU32()
      case 'i32': return this.readI32()
      case 'u64': return this.readU64()
      case 'i64': return this.readI64()
      case 'u128': return this.readU128()
      case 'i128': return this.readI128()
      case 'f32': return this.readF32()
      case 'f64': return this.readF64()
      case 'publicKey':
      case 'pubkey':
        return this.readPubkey()
      case 'string': return this.readString()
      case 'bytes': return this.readBytes()
      default: return null
    }
  }

  private readU8(): number {
    const v = this.buf.readUInt8(this.pos)
    this.pos += 1
    return v
  }
  private readI8(): number {
    const v = this.buf.readInt8(this.pos)
    this.pos += 1
    return v
  }
  private readU16(): number {
    const v = this.buf.readUInt16LE(this.pos)
    this.pos += 2
    return v
  }
  private readI16(): number {
    const v = this.buf.readInt16LE(this.pos)
    this.pos += 2
    return v
  }
  private readU32(): number {
    const v = this.buf.readUInt32LE(this.pos)
    this.pos += 4
    return v
  }
  private readI32(): number {
    const v = this.buf.readInt32LE(this.pos)
    this.pos += 4
    return v
  }

  private readU64(): string {
    const lo = this.buf.readUInt32LE(this.pos)
    const hi = this.buf.readUInt32LE(this.pos + 4)
    this.pos += 8
    const bn = new BN(hi).shln(32).add(new BN(lo))
    return bn.toString(10) // string to keep precision, JS number caps at 2^53
  }

  private readI64(): string {
    const raw = this.buf.subarray(this.pos, this.pos + 8)
    this.pos += 8
    const bn = new BN(raw, 'le')
    if (raw[7] & 0x80) return bn.fromTwos(64).toString(10)
    return bn.toString(10)
  }

  private readU128(): string {
    const raw = this.buf.subarray(this.pos, this.pos + 16)
    this.pos += 16
    return new BN(raw, 'le').toString(10)
  }

  private readI128(): string {
    const raw = this.buf.subarray(this.pos, this.pos + 16)
    this.pos += 16
    const bn = new BN(raw, 'le')
    if (raw[15] & 0x80) return bn.fromTwos(128).toString(10)
    return bn.toString(10)
  }

  private readF32(): number {
    const v = this.buf.readFloatLE(this.pos)
    this.pos += 4
    return v
  }
  private readF64(): number {
    const v = this.buf.readDoubleLE(this.pos)
    this.pos += 8
    return v
  }

  private readPubkey(): string {
    const raw = this.buf.subarray(this.pos, this.pos + 32)
    this.pos += 32
    return bs58Encode(raw)
  }

  private readString(): string {
    const len = this.readU32()
    const s = this.buf.toString('utf8', this.pos, this.pos + len)
    this.pos += len
    return s
  }

  private readBytes(): string {
    const len = this.readU32()
    const b = this.buf.subarray(this.pos, this.pos + len)
    this.pos += len
    return b.toString('hex')
  }

  private readVec(inner: IdlType): any[] {
    const len = this.readU32()
    const arr: any[] = []
    for (let i = 0; i < len; i++) arr.push(this.readType(inner))
    return arr
  }

  private readOption(inner: IdlType): any {
    const tag = this.readU8()
    if (tag === 0) return null
    return this.readType(inner)
  }

  private readFixedArray(inner: IdlType, size: number): any[] {
    const arr: any[] = []
    for (let i = 0; i < size; i++) arr.push(this.readType(inner))
    return arr
  }

  private readDefined(name: string): any {
    const def = this.typeDefs.get(name)
    if (!def) return null

    if (def.type.kind === 'enum') {
      const variantIdx = this.readU8()
      const variants = def.type.variants || []
      const variant = variants[variantIdx]
      if (!variant) return { index: variantIdx }
      if (variant.fields && variant.fields.length > 0) {
        return { [variant.name]: this.readFields(variant.fields) }
      }
      return variant.name
    }

    // struct
    return this.readFields(def.type.fields || [])
  }

  private readHashMap(keyType: IdlType, valType: IdlType): Record<string, any> {
    const len = this.readU32()
    const m: Record<string, any> = {}
    for (let i = 0; i < len; i++) {
      const k = String(this.readType(keyType))
      m[k] = this.readType(valType)
    }
    return m
  }
}


// inline bs58 to avoid pulling in another dep just for this
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
function bs58Encode(buf: Buffer | Uint8Array): string {
  let num = BigInt('0x' + Buffer.from(buf).toString('hex'))
  let str = ''
  const base = BigInt(58)
  while (num > 0n) {
    const mod = Number(num % base)
    str = ALPHABET[mod] + str
    num = num / base
  }
  // leading zeros
  for (const b of buf) {
    if (b !== 0) break
    str = '1' + str
  }
  return str || '1'
}
