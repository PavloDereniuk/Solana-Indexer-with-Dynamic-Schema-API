import { describe, it, expect } from 'vitest'
import { sanitizeColName } from './type-map.js'

describe('sanitizeColName', () => {
  it('lowercases and strips special chars', () => {
    expect(sanitizeColName('MyField!')).toBe('myfield_')
    expect(sanitizeColName('some-name')).toBe('some_name')
  })

  it('prefixes pg reserved words', () => {
    expect(sanitizeColName('user')).toBe('_user')
    expect(sanitizeColName('order')).toBe('_order')
    expect(sanitizeColName('type')).toBe('_type')
    expect(sanitizeColName('timestamp')).toBe('_timestamp')
  })

  it('leaves normal names alone', () => {
    expect(sanitizeColName('amount')).toBe('amount')
    expect(sanitizeColName('vault_bump')).toBe('vault_bump')
  })
})
