import { describe, expect, test } from 'vitest'
import { redact } from '@electron/utils/logger'

describe('credential safety review', () => {
  test('logger redacts token and password fields', () => {
    expect(redact({ password: 'secret', token: 'token-value' })).toEqual({
      password: '[REDACTED]',
      token: '[REDACTED]',
    })
  })

  test('logger redacts nested Apple session data', () => {
    expect(redact({ request: { cookie: 'secret-cookie', authorization: 'Bearer secret' } })).toEqual({
      request: { cookie: '[REDACTED]', authorization: '[REDACTED]' },
    })
  })
})
