import { describe, it, expect, vi } from 'vitest'
import { withRetry, RateLimiter } from './rpc.js'

describe('withRetry', () => {
  it('returns on first success', async () => {
    const fn = vi.fn().mockResolvedValue('ok')
    const result = await withRetry(fn, 'test', 3, 10)
    expect(result).toBe('ok')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('retries on failure then succeeds', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error('fail1'))
      .mockRejectedValueOnce(new Error('fail2'))
      .mockResolvedValue('ok')
    const result = await withRetry(fn, 'test', 3, 10)
    expect(result).toBe('ok')
    expect(fn).toHaveBeenCalledTimes(3)
  })

  it('throws after max retries', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('always fails'))
    await expect(withRetry(fn, 'test', 2, 10)).rejects.toThrow('always fails')
    expect(fn).toHaveBeenCalledTimes(3) // initial + 2 retries
  })
})


describe('RateLimiter', () => {
  it('allows burst up to limit', async () => {
    const rl = new RateLimiter(5)
    // should not block for first 5 calls
    const start = Date.now()
    for (let i = 0; i < 5; i++) await rl.acquire()
    const elapsed = Date.now() - start
    expect(elapsed).toBeLessThan(100)
  })
})
