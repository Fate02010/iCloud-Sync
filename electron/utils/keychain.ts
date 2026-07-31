/**
 * 凭证安全存储抽象与实现。
 *
 * 设计要点：
 * - 仅加密 token / session blob，密码永不落盘（不传入本模块）。
 * - key 格式固定为 `icloud-sync:{appleId}`，便于跨模块一致寻址。
 * - `Keychain` 接口供 AuthModule / AccountManager 依赖，测试可注入内存实现。
 * - `SafeStorageKeychain` 包裹 Electron safeStorage，并将密文持久化到本地数据库。
 */

/** Electron safeStorage 形态契约，便于测试与解耦。 */
export interface SafeStorageLike {
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
  isEncryptionAvailable(): boolean
}

/** 凭证存储接口：所有 token/cookie 只能通过此接口写入与读取。 */
export interface Keychain {
  saveToken(appleId: string, token: string): void
  loadToken(appleId: string): string | null
  deleteToken(appleId: string): void
}

/** 密文存储接口；实现方不得接收或写入明文凭证。 */
export interface EncryptedSecretStore {
  get(key: string): string | null
  set(key: string, value: string): void
  delete(key: string): void
}

const KEYCHAIN_PREFIX = 'icloud-sync:'

/** 构造 keychain key，统一格式 `icloud-sync:{appleId}`。 */
export function keychainKey(appleId: string): string {
  return `${KEYCHAIN_PREFIX}${appleId}`
}

/**
 * 基于 Electron safeStorage 的 Keychain 实现。
 * 加密后的 token 以 base64 字符串形式存储；加密责任始终在本类。
 */
export class SafeStorageKeychain implements Keychain {
  constructor(
    private readonly safeStorage: SafeStorageLike,
    private readonly store: EncryptedSecretStore,
  ) {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('safeStorage encryption is not available on this platform')
    }
  }

  saveToken(appleId: string, token: string): void {
    const encrypted = this.safeStorage.encryptString(token)
    this.store.set(keychainKey(appleId), encrypted.toString('base64'))
  }

  loadToken(appleId: string): string | null {
    const b64 = this.store.get(keychainKey(appleId))
    if (!b64) return null
    return this.safeStorage.decryptString(Buffer.from(b64, 'base64'))
  }

  deleteToken(appleId: string): void {
    this.store.delete(keychainKey(appleId))
  }
}
