import { expect, test } from 'vitest'

test('test environment is configured', () => {
  expect(import.meta.env).toBeDefined()
})
