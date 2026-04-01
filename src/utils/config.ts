import dotenv from 'dotenv'
import path from 'path'

dotenv.config()

function mustGet(key: string): string {
  const v = process.env[key]
  if (!v) throw new Error(`missing env: ${key}`)
  return v
}

function getOr(key: string, fallback: string): string {
  return process.env[key] || fallback
}

export const cfg = {
  // solana
  rpcUrl: getOr('SOLANA_RPC_URL', 'https://api.mainnet-beta.solana.com'),
  wsUrl: getOr('SOLANA_WS_URL', 'wss://api.mainnet-beta.solana.com'),
  programId: process.env.PROGRAM_ID || '',
  idlPath: process.env.IDL_PATH || './idl.json',

  // db
  dbUrl: getOr('DATABASE_URL', 'postgresql://indexer:indexer@localhost:5432/solana_indexer'),

  // indexer
  batchSize: parseInt(getOr('BATCH_SIZE', '100'), 10),
  concurrency: parseInt(getOr('CONCURRENCY', '5'), 10),
  startSlot: process.env.START_SLOT ? parseInt(process.env.START_SLOT, 10) : undefined,

  // api
  apiPort: parseInt(getOr('API_PORT', '3000'), 10),
  apiHost: getOr('API_HOST', '0.0.0.0'),
  corsOrigin: getOr('CORS_ORIGIN', 'http://localhost:3000'),

  logLevel: getOr('LOG_LEVEL', 'info'),
}
