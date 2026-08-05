import { describe, expect, test } from 'vitest'
import { hashLogIdentifier, redact } from '@electron/utils/logger'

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

  test('logger redacts media identifiers, filenames, and signed URLs', () => {
    const value = redact({
      remoteId: 'asset-remote-id',
      filename: 'family-photo.jpg',
      signedUrl: 'https://cdn.example.test/asset?signature=secret',
      photoId: 'asset-remote-id',
      albumId: 'album-remote-id',
    })

    expect(value).toEqual({
      remoteId: '[REDACTED]',
      filename: '[REDACTED]',
      signedUrl: '[REDACTED]',
      photoId: '[REDACTED]',
      albumId: '[REDACTED]',
    })
  })

  test('account diagnostics use a one-way hash instead of the account identifier', () => {
    const accountId = 'account-remote-id'
    const accountHash = hashLogIdentifier(accountId)

    expect(accountHash).toMatch(/^[a-f0-9]{16}$/)
    expect(accountHash).not.toContain(accountId)
    expect(hashLogIdentifier(accountId)).toBe(accountHash)
  })
})
