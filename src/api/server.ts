import Fastify from 'fastify'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import { cfg } from '../utils/config.js'
import { childLog } from '../utils/logger.js'
import { registerRoutes } from './routes.js'

const log = childLog('api')

export async function startApi(prefix: string) {
  const app = Fastify({
    logger: false, // we use pino directly
  })

  await app.register(cors, { origin: cfg.corsOrigin })
  await app.register(helmet, { contentSecurityPolicy: false })

  // health
  app.get('/health', async () => ({ status: 'ok', ts: Date.now() }))

  // register program routes
  registerRoutes(app, prefix)

  await app.listen({ port: cfg.apiPort, host: cfg.apiHost })
  log.info({ port: cfg.apiPort }, 'api server started')

  return app
}
