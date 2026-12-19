// 前端 WebSocket 客户端：连接网关、自动重连、心跳测延迟、消息解析。
// 网关地址优先级：?gateway= 查询参数 > 构建期 VITE_GATEWAY_URL > ws(s)://<当前主机>:3001
import type { ClientMessage, ServerMessage } from './protocol'
import { parseServerMessage } from './protocol'

export type ConnectionStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed'

export interface GatewayClientOptions {
  username: string
  viewDistance?: number
  /** 显式指定网关地址（开始页输入框），缺省则自动探测 */
  url?: string
  onMessage: (msg: ServerMessage) => void
  onStatus: (status: ConnectionStatus, detail?: string) => void
}

/** 连续重连次数上限，超过后停在 closed 状态等用户手动重试 */
export const MAX_RECONNECT_ATTEMPTS = 8
const HEARTBEAT_MS = 20_000
const BASE_BACKOFF_MS = 800
const MAX_BACKOFF_MS = 10_000

export function resolveGatewayUrl(): string {
  if (typeof window === 'undefined') return 'ws://localhost:3001'
  const override = new URLSearchParams(window.location.search).get('gateway')
  if (override && /^wss?:\/\//i.test(override)) return override
  const envUrl = import.meta.env.VITE_GATEWAY_URL
  if (typeof envUrl === 'string' && envUrl.length > 0) return envUrl
  const secure = window.location.protocol === 'https:'
  const host = window.location.hostname || 'localhost'
  return `${secure ? 'wss' : 'ws'}://${host}:3001`
}

export class GatewayClient {
  readonly url: string
  private ws: WebSocket | null = null
  private attempts = 0
  private disposed = false
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private latency = -1

  constructor(private readonly opts: GatewayClientOptions) {
    const explicit = opts.url?.trim()
    this.url = explicit && /^wss?:\/\//i.test(explicit) ? explicit : resolveGatewayUrl()
  }

  get isOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN
  }

  /** 最近一次 ping/pong 往返毫秒数，-1 表示尚未测得 */
  get latencyMs(): number {
    return this.latency
  }

  connect(): void {
    if (this.disposed) return
    this.clearReconnect()
    this.opts.onStatus(this.attempts === 0 ? 'connecting' : 'reconnecting')
    let ws: WebSocket
    try {
      ws = new WebSocket(this.url)
    } catch (err) {
      this.scheduleReconnect(err instanceof Error ? err.message : 'new_websocket_failed')
      return
    }
    this.ws = ws

    ws.onopen = () => {
      this.attempts = 0
      this.opts.onStatus('open', this.url)
      this.send({
        type: 'hello',
        username: this.opts.username,
        viewDistance: this.opts.viewDistance,
      })
      this.startHeartbeat()
    }

    ws.onmessage = (ev: MessageEvent) => {
      if (typeof ev.data !== 'string') return
      const msg = parseServerMessage(ev.data)
      if (!msg) return
      if (msg.type === 'pong') {
        this.latency = Math.max(0, Math.round(Date.now() - msg.t))
        return
      }
      this.opts.onMessage(msg)
    }

    ws.onclose = (ev: CloseEvent) => {
      this.stopHeartbeat()
      this.ws = null
      if (this.disposed) {
        this.opts.onStatus('closed')
        return
      }
      this.scheduleReconnect(ev.reason || `close_${ev.code}`)
    }
  }

  /** 发送消息；连接未就绪时返回 false（调用方自行决定是否丢弃） */
  send(msg: ClientMessage): boolean {
    if (!this.isOpen) return false
    try {
      this.ws!.send(JSON.stringify(msg))
      return true
    } catch {
      return false
    }
  }

  /** 用户主动断开：不再自动重连 */
  dispose(): void {
    this.disposed = true
    this.clearReconnect()
    this.stopHeartbeat()
    if (this.ws) {
      this.ws.onclose = null
      this.ws.close(1000, 'client_dispose')
      this.ws = null
    }
    this.opts.onStatus('closed')
  }

  private startHeartbeat(): void {
    this.stopHeartbeat()
    this.heartbeatTimer = setInterval(() => {
      this.send({ type: 'ping', t: Date.now() })
    }, HEARTBEAT_MS)
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = null
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
  }

  private scheduleReconnect(reason: string): void {
    if (this.attempts >= MAX_RECONNECT_ATTEMPTS) {
      this.opts.onStatus('closed', `重连失败：${reason}`)
      return
    }
    const delay = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** this.attempts)
    this.attempts++
    this.opts.onStatus('reconnecting', `${reason} · ${Math.round(delay / 100) / 10}s 后重试`)
    this.clearReconnect()
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, delay)
  }
}
