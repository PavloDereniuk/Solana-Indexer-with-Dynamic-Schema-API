import pino from 'pino'

const lvl = process.env.LOG_LEVEL || 'info'

// pretty print in dev, json in prod
const transport = process.env.NODE_ENV !== 'production'
  ? { target: 'pino-pretty', options: { colorize: true } }
  : undefined

export const log = pino({
  level: lvl,
  transport,
})

export function childLog(name: string) {
  return log.child({ mod: name })
}
