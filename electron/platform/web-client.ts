import { Readable } from 'node:stream'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import type { RawErrorBody } from './web-record-mapper'

/**
 * iCloud Web API 的 HTTP 客户端封装。
 *
 * 设计要点：
 * - 基于 Node.js 全局 fetch（Node 18+），TLS 验证始终开启，不提供任何关闭入口。
 * - 不持久化 session token；持久化责任在 WebProvider，通过 Keychain 完成。
 * - 超时通过 AbortController 实现，超时抛出 isTimeout=true 的 WebClientError。
 * - 所有非 2xx 响应抛出 WebClientError，携带结构化 RawErrorBody 供 mapErrorResponse 消费。
 * - session token（cookie 串）由调用方通过 setSessionToken 注入；本类不会写入磁盘或日志。
 */

const DEFAULT_TIMEOUT_MS = 30_000

/** HttpClient 抛出的结构化错误。 */
export class WebClientError extends Error {
  readonly body: RawErrorBody

  constructor(body: RawErrorBody) {
    super(body.message ?? `WebClient error (status ${body.httpStatus})`)
    this.name = 'WebClientError'
    this.body = body
  }
}

export interface HttpClientOptions {
  /** 请求超时毫秒数，默认 30000。 */
  timeoutMs?: number
  /** 自定义 fetch 实现，仅供测试注入。 */
  fetchImpl?: typeof fetch
}

interface RequestOptions {
  method: string
  url: string
  body?: unknown
}

export class HttpClient {
  private readonly timeoutMs: number
  private readonly fetchImpl: typeof fetch
  private sessionToken: string | null = null

  constructor(options: HttpClientOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
  }

  /** 注入 session token（cookie 串），后续请求会作为 Cookie 头发送。 */
  setSessionToken(token: string | null): void {
    this.sessionToken = token
  }

  /** 返回当前内存中的 session token；调用方据此持久化到 Keychain。 */
  getSessionToken(): string | null {
    return this.sessionToken
  }

  /** 清除内存中的 session token（登出时调用）。 */
  clearSession(): void {
    this.sessionToken = null
  }

  get hasSession(): boolean {
    return this.sessionToken !== null
  }

  /** POST JSON，返回解析后的响应体。 */
  async postJson<T>(url: string, body: unknown): Promise<T> {
    return this.request<T>({ method: 'POST', url, body })
  }

  /** GET JSON，返回解析后的响应体。 */
  async getJson<T>(url: string): Promise<T> {
    return this.request<T>({ method: 'GET', url })
  }

  /** GET 二进制，返回 Buffer（用于缩略图等小体积资源）。 */
  async getBuffer(url: string): Promise<Buffer> {
    const res = await this.rawFetch('GET', url)
    if (!res.ok) {
      throw await this.toWebClientError(res)
    }
    return Buffer.from(await res.arrayBuffer())
  }

  /** GET 二进制流，返回 Node.js ReadableStream（用于原图下载等大体积资源）。 */
  async getStream(url: string): Promise<NodeJS.ReadableStream> {
    const res = await this.rawFetch('GET', url)
    if (!res.ok || !res.body) {
      throw await this.toWebClientError(res)
    }
    // DOM lib 的 ReadableStream 与 node:stream/web 的 ReadableStream 类型声明不一致
    // （DOM 缺少 values()/[Symbol.asyncIterator]），运行时为同一对象，经 unknown 桥接。
    const body = res.body as unknown as NodeReadableStream<Uint8Array>
    return Readable.fromWeb(body)
  }

  /** 发起 JSON 请求并解析响应；非 2xx 抛 WebClientError。 */
  private async request<T>(opts: RequestOptions): Promise<T> {
    const res = await this.rawFetch(opts.method, opts.url, opts.body)
    if (!res.ok) {
      throw await this.toWebClientError(res)
    }
    const text = await res.text()
    if (!text) {
      return undefined as T
    }
    return JSON.parse(text) as T
  }

  /** 底层 fetch 封装：注入 session header、超时控制、cookie 捕获。 */
  private async rawFetch(method: string, url: string, body?: unknown): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
      }
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json'
      }
      if (this.sessionToken) {
        headers['Cookie'] = this.sessionToken
      }
      const res = await this.fetchImpl(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
        // TLS 验证由 Node 默认行为保证（使用系统信任库），此处不提供任何关闭入口。
      })
      // 捕获 Set-Cookie（best-effort；真实 cookie jar 行为未对照 Apple API 验证）。
      const setCookie = res.headers.get('set-cookie')
      if (setCookie) {
        this.sessionToken = setCookie
      }
      return res
    } catch (err) {
      if (err instanceof WebClientError) throw err
      if (err instanceof Error && err.name === 'AbortError') {
        throw new WebClientError({
          httpStatus: 0,
          isTimeout: true,
          message: 'request timed out',
        })
      }
      // DNS 失败、连接拒绝、TLS 握手失败等网络层错误。
      throw new WebClientError({
        httpStatus: 0,
        message: err instanceof Error ? err.message : 'network error',
      })
    } finally {
      clearTimeout(timer)
    }
  }

  /** 将非 2xx Response 转换为 WebClientError。 */
  private async toWebClientError(res: Response): Promise<WebClientError> {
    let body: unknown
    try {
      body = await res.json()
    } catch {
      return new WebClientError({
        httpStatus: res.status,
        message: res.statusText,
      })
    }
    const obj = (body ?? {}) as Record<string, unknown>
    const serverErrorCode =
      typeof obj.serverErrorCode === 'string'
        ? obj.serverErrorCode
        : typeof obj.errorCode === 'string'
          ? obj.errorCode
          : undefined
    const message =
      typeof obj.message === 'string'
        ? obj.message
        : typeof obj.errorMessage === 'string'
          ? obj.errorMessage
          : res.statusText
    return new WebClientError({
      httpStatus: res.status,
      serverErrorCode,
      message,
    })
  }
}
