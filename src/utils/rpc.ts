import { Connection } from '@solana/web3.js'
import { cfg } from './config.js'
import { childLog } from './logger.js'

const log = childLog('rpc')

let _conn: Connection | null = null

export function getRpc(): Connection {
  if (!_conn) {
    _conn = new Connection(cfg.rpcUrl, {
      commitment: 'confirmed',
      wsEndpoint: cfg.wsUrl,
    })
    log.info({ url: cfg.rpcUrl }, 'rpc connection created')
  }
  return _conn
}


// retry with exp backoff — public endpoints are brutal with rate limits
export async function withRetry<T>(
  fn: () => Promise<T>,
  label: string,
  maxRetries = 3,
  baseMs = 1000,
): Promise<T> {
  let lastErr: Error | null = null

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn()
    } catch (err: any) {
      lastErr = err
      if (attempt === maxRetries) break

      // jitter helps avoid thundering herd on shared RPCs
      const delay = baseMs * Math.pow(2, attempt) + Math.random() * 500
      log.warn({ attempt, delay: Math.round(delay), err: err.message }, `${label} retry`)
      await sleep(delay)
    }
  }

  throw lastErr
}

function sleep(ms: number) {
  return new Promise(r => setTimeout(r, ms))
}


// TODO: replace with sliding window if we ever need more precision
export class RateLimiter {
  private tokens: number
  private maxTokens: number
  private refillMs: number
  private lastRefill: number

  constructor(rps: number) {
    this.maxTokens = rps
    this.tokens = rps
    this.refillMs = 1000
    this.lastRefill = Date.now()
  }

  async acquire() {
    this.refill()
    if (this.tokens <= 0) {
      const waitMs = this.refillMs - (Date.now() - this.lastRefill)
      if (waitMs > 0) await sleep(waitMs)
      this.refill()
    }
    this.tokens--
  }

  private refill() {
    const now = Date.now()
    const elapsed = now - this.lastRefill
    if (elapsed >= this.refillMs) {
      this.tokens = this.maxTokens
      this.lastRefill = now
    }
  }
}
