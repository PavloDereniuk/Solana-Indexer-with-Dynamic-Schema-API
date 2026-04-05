import { describe, it, expect } from 'vitest'
import { parseSortParam } from './filters.js'

describe('parseSortParam', () => {
  it('parses valid sort param', () => {
    expect(parseSortParam('slot:desc')).toEqual({ col: 'slot', dir: 'desc' })
    expect(parseSortParam('block_time:asc')).toEqual({ col: 'block_time', dir: 'asc' })
  })

  it('defaults to desc', () => {
    expect(parseSortParam('slot')).toEqual({ col: 'slot', dir: 'desc' })
  })

  it('rejects non-whitelisted columns', () => {
    expect(parseSortParam('password:asc')).toBeNull()
    expect(parseSortParam('raw_data:desc')).toBeNull()
  })

  it('returns null for undefined', () => {
    expect(parseSortParam(undefined)).toBeNull()
  })
})
