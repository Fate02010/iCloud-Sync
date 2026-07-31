import { describe, expect, test } from 'vitest'
import { HttpClient } from '@electron/platform/web-client'
import type { Logger } from '@electron/utils/logger'

function createLogger(): { logger: Logger; records: Array<{ level: string; message: string; context: unknown[] }> } {
  const records: Array<{ level: string; message: string; context: unknown[] }> = []
  const add = (level: string) => (message: string, ...context: unknown[]) => {
    records.push({ level, message, context })
  }
  return {
    logger: { info: add('info'), warn: add('warn'), error: add('error'), debug: add('debug') },
    records,
  }
}

describe('HttpClient operation logging', () => {
  test('records a successful operation without request credentials or body', async () => {
    const { logger, records } = createLogger()
    const client = new HttpClient({
      logger,
      now: (() => {
        const values = [100, 325]
        return () => values.shift() ?? 325
      })(),
      fetchImpl: async () => new Response(JSON.stringify({ result: 'ok' }), { status: 200 }),
    })

    await client.postJson('https://setup.icloud.com/setup/ws/1/accountLogin?token=secret', {
      password: 'must-not-appear',
      cookie: 'must-not-appear',
    }, { operation: 'account-login', requestId: 'request-1' })

    expect(records).toEqual([
      {
        level: 'info',
        message: 'http request completed',
        context: [{
          module: 'web-client',
          operation: 'account-login',
          requestId: 'request-1',
          hostname: 'setup.icloud.com',
          method: 'POST',
          outcome: 'success',
          httpStatus: 200,
          durationMs: 225,
        }],
      },
    ])
  })
})
