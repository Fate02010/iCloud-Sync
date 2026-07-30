import { describe, test, expect, vi } from 'vitest'
import { ProviderFactory } from '@electron/platform/provider-factory'
import { NativeProvider } from '@electron/platform/native-provider'
import { WebProvider } from '@electron/platform/web-provider'

describe('ProviderFactory', () => {
  test('darwin loads NativeProvider when native addon is available', () => {
    const factory = new ProviderFactory({
      createNative: () => new NativeProvider({}),
    })
    expect(factory.create('darwin')).toBeInstanceOf(NativeProvider)
  })

  test('darwin falls back to WebProvider when native construction fails', () => {
    const factory = new ProviderFactory()
    expect(factory.create('darwin')).toBeInstanceOf(WebProvider)
  })

  test('darwin fallback invokes onFallback with a safe reason', () => {
    const onFallback = vi.fn()
    const factory = new ProviderFactory({
      createNative: () => {
        throw new Error('appleId=secret@icloud.com token=ABC123')
      },
      onFallback,
    })
    factory.create('darwin')
    expect(onFallback).toHaveBeenCalledTimes(1)
    const payload = onFallback.mock.calls[0][0]
    const serialized = JSON.stringify(payload)
    // 工厂不应转发可能含敏感信息的原始错误消息
    expect(serialized).not.toContain('secret@icloud.com')
    expect(serialized).not.toContain('ABC123')
  })

  test('win32 returns WebProvider directly', () => {
    const factory = new ProviderFactory()
    expect(factory.create('win32')).toBeInstanceOf(WebProvider)
  })

  test('win32 does not attempt to construct native provider', () => {
    const createNative = vi.fn(() => new NativeProvider({}))
    const factory = new ProviderFactory({ createNative })
    factory.create('win32')
    expect(createNative).not.toHaveBeenCalled()
  })

  test('unsupported platform throws', () => {
    const factory = new ProviderFactory()
    expect(() => factory.create('linux')).toThrow(/Unsupported platform/)
  })
})
