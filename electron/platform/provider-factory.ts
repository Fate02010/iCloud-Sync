import type { ICloudProvider } from './icloud-provider'
import { NativeProvider, loadNativeAddon } from './native-provider'
import { WebProvider } from './web-provider'
import type { Logger } from '../utils/logger'
import type { Keychain } from '../utils/keychain'

/** 创建 Provider 实例的工厂函数。 */
export type ProviderCreator = () => ICloudProvider

/** 降级原因分类；不携带原始错误以避免日志泄露敏感信息（如 Apple ID、token）。 */
export interface ProviderFallbackReason {
  kind: 'native_unavailable'
}

export interface ProviderFactoryOptions {
  /** 自定义 NativeProvider 创建逻辑；默认尝试构造 NativeProvider。 */
  createNative?: ProviderCreator
  /** 自定义 WebProvider 创建逻辑。 */
  createWeb?: ProviderCreator
  /** darwin 平台 native 构造失败时的降级回调，接收安全的降级原因。 */
  onFallback?: (reason: ProviderFallbackReason) => void
  /** 传给 WebProvider 的安全操作日志。 */
  logger?: Logger
  /** Web Provider 的加密会话存储。 */
  keychain?: Keychain
}

/**
 * 按平台创建 ICloudProvider。
 * - darwin：尝试 NativeProvider，构造失败则降级到 WebProvider
 * - win32：直接返回 WebProvider
 * - 其他平台抛错
 */
export class ProviderFactory {
  private readonly createNative: ProviderCreator
  private readonly createWeb: ProviderCreator
  private readonly onFallback?: (reason: ProviderFallbackReason) => void

  constructor(options: ProviderFactoryOptions = {}) {
    this.createNative = options.createNative ?? (() => defaultCreateNative(options.logger))
    this.createWeb = options.createWeb ?? (() => defaultCreateWeb(options.logger, options.keychain))
    this.onFallback = options.onFallback
  }

  create(platform: string): ICloudProvider {
    if (platform === 'darwin') {
      try {
        return this.createNative()
      } catch {
        // 不转发原始错误，避免日志中可能包含的敏感信息
        this.onFallback?.({ kind: 'native_unavailable' })
        return this.createWeb()
      }
    }
    if (platform === 'win32') {
      return this.createWeb()
    }
    throw new Error(`Unsupported platform: ${platform}`)
  }
}

function defaultCreateNative(logger?: Logger): ICloudProvider {
  const addon = loadNativeAddon()
  return new NativeProvider(addon, { logger })
}

function defaultCreateWeb(logger?: Logger, keychain?: Keychain): ICloudProvider {
  return new WebProvider({ logger, keychain })
}
