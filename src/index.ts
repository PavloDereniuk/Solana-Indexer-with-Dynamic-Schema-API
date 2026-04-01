import { cfg } from './utils/config.js'
import { log } from './utils/logger.js'

async function main() {
  log.info({ mode: 'starting' }, 'solana-idl-indexer')
  // TODO: wire up IDL loading, schema gen, indexer
}

main().catch((err) => {
  log.fatal(err, 'fatal error')
  process.exit(1)
})
