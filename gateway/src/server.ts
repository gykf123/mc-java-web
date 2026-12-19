// 网关入口：HTTP 健康检查 + WebSocket 升级（Origin 白名单校验）。
// 浏览器前端通过 wss://api.<domain> 连接，会话对象持有 WS 与（live 模式下）TCP 双端状态。
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import { loadConfig, type GatewayConfig } from './config.js'
import { isOriginAllowed, parseAllowlist, normalizeOrigin } from './security/origin.js'
import { parseClientMessage, type ServerMessage } from './protocol/messages.js'
import { OfflineMode, type SessionSink } from './modes/offlineMode.js'
import { LiveMode } from './modes/liveMode.js'

interface Backend {
  join(id: string, name: string, sink: SessionSink, viewDistance?: number): void
  handle(id: string, msg: import('./protocol/messages.js').ClientMessage): void
  leave(id: string): void
  dispose(): void
  sessionCount(): number
}

interface Session {
  id: string
  ws: WebSocket
  joined: boolean
  alive: boolean
  /** 令牌桶：限制单连接消息速率 */
  tokens: number
  lastRefill: number
  rateLimited: boolean
}

let nextId = 1

export interface GatewayServer {
  config: GatewayConfig
  listen(): Promise<{ host: string; port: number }>
  close(): Promise<void>
  stats(): { sessions: number; maxSessions: number; backend: string }
}

export function createGateway(env: Record<string, string | undefined> = process.env): GatewayServer {
  const config = loadConfig(env)
  // 环境变量 ALLOWED_ORIGIN 优先；parseAllowlist 会剔除 "*" 与 null
  const allowlist = env.ALLOWED_ORIGIN !== undefined ? parseAllowlist(env.ALLOWED_ORIGIN) : config.allowedOrigins
  config.allowedOrigins = allowlist

  const backend: Backend = config.mode === 'live'
    ? new LiveMode({
        host: config.mcHost,
        port: config.mcPort,
        version: config.mcVersion,
        renderRadius: config.renderRadius,
        connectTimeoutMs: config.mcConnectTimeoutMs,
        debugUpstream: config.debugUpstream,
      })
    : new OfflineMode({ seed: config.seed, version: config.mcVersion, renderRadius: config.renderRadius })

  const sessions = new Map<string, Session>()
  let nextSessionSeq = 1

  const wss = new WebSocketServer({ noServer: true, maxPayload: config.maxWsPayloadBytes, perMessageDeflate: false })

  const http = createServer((req: IncomingMessage, res: ServerResponse) => {
    // 健康检查不带 CORS 通配；仅返回 JSON
    if (req.method === 'GET' && (req.url === '/healthz' || req.url === '/health')) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify({
        ok: true,
        mode: config.mode,
        sessions: sessions.size,
        maxSessions: config.maxSessions,
        backendSessions: backend.sessionCount(),
      }))
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('not found')
  })

  http.on('upgrade', (req, socket, head) => {
    const origin = req.headers.origin
    const o = normalizeOrigin(origin)
    if (!o || !isOriginAllowed(o, config.allowedOrigins)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      socket.destroy()
      return
    }
    if (sessions.size >= config.maxSessions) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
  })

  wss.on('connection', (ws: WebSocket) => {
    const id = `s${nextSessionSeq++}`
    const session: Session = { id, ws, joined: false, alive: true, tokens: config.rateLimitPerSecond, lastRefill: Date.now(), rateLimited: false }
    sessions.set(id, session)

    const sink: SessionSink = {
      send: (msg: ServerMessage) => {
        if (ws.readyState === ws.OPEN) {
          try { ws.send(JSON.stringify(msg)) } catch { /* 连接正在关闭 */ }
        }
      },
      close: (code: number, reason: string) => {
        try { ws.close(code, reason.slice(0, 120)) } catch { /* 已关闭 */ }
      },
    }

    ws.on('pong', () => { session.alive = true })

    ws.on('message', (data, isBinary) => {
      // 协议只用文本 JSON 帧；二进制帧直接拒绝
      if (isBinary) {
        sink.send({ type: 'error', code: 'binary_not_supported', message: '网关只接受文本 JSON 帧' })
        return
      }
      const now = Date.now()
      // 令牌桶限速：每秒补充 rateLimitPerSecond，最多累积一秒的量
      const elapsed = (now - session.lastRefill) / 1000
      if (elapsed > 0) {
        session.tokens = Math.min(config.rateLimitPerSecond, session.tokens + elapsed * config.rateLimitPerSecond)
        session.lastRefill = now
      }
      if (session.tokens < 1) {
        if (!session.rateLimited) {
          session.rateLimited = true
          sink.send({ type: 'error', code: 'rate_limited', message: '消息过于频繁，请稍后再试' })
        }
        return
      }
      session.tokens -= 1
      session.rateLimited = false

      const parsed = parseClientMessage(data.toString('utf8'))
      if (!parsed.ok) {
        sink.send({ type: 'error', code: parsed.error, message: `无效消息：${parsed.error}` })
        return
      }
      const msg = parsed.msg
      if (msg.type === 'ping') {
        sink.send({ type: 'pong', t: msg.t })
        return
      }
      if (msg.type === 'hello') {
        if (session.joined) {
          sink.send({ type: 'error', code: 'already_joined', message: '会话已加入' })
          return
        }
        session.joined = true
        backend.join(id, msg.username, sink, msg.viewDistance)
        return
      }
      if (!session.joined) {
        sink.send({ type: 'error', code: 'not_joined', message: '请先发送 hello 加入世界' })
        return
      }
      backend.handle(id, msg)
    })

    const cleanup = () => {
      if (!sessions.has(id)) return
      sessions.delete(id)
      if (session.joined) {
        try { backend.leave(id) } catch { /* 已清理 */ }
      }
    }
    ws.on('close', cleanup)
    ws.on('error', cleanup)

    // 心跳：清理半开连接，避免会话与上游 TCP 泄漏
    const heartbeat = setInterval(() => {
      if (ws.readyState !== ws.OPEN) return
      if (!session.alive) {
        clearInterval(heartbeat)
        ws.terminate()
        cleanup()
        return
      }
      session.alive = false
      try { ws.ping() } catch { /* 忽略 */ }
    }, 30_000)
    ws.on('close', () => clearInterval(heartbeat))
  })

  const heartbeatSweep = setInterval(() => { /* 占位，心跳在各连接内 */ }, 60_000)
  heartbeatSweep.unref()

  return {
    config,
    async listen() {
      await new Promise<void>((resolve, reject) => {
        http.once('error', reject)
        http.listen(config.port, config.host, () => resolve())
      })
      const addr = http.address()
      const port = typeof addr === 'object' && addr ? addr.port : config.port
      return { host: config.host, port }
    },
    async close() {
      clearInterval(heartbeatSweep)
      for (const s of sessions.values()) {
        try { s.ws.close(1001, 'shutdown') } catch { /* 忽略 */ }
      }
      backend.dispose()
      sessions.clear()
      await new Promise<void>((resolve) => wss.close(() => resolve()))
      await new Promise<void>((resolve) => http.close(() => resolve()))
    },
    stats() {
      return { sessions: sessions.size, maxSessions: config.maxSessions, backend: config.mode }
    },
  }
}

// 启动入口（供 index.ts 调用）；测试导入 createGateway 不会自动监听
export function startGateway(env: Record<string, string | undefined> = process.env): GatewayServer {
  const gw = createGateway(env)
  gw.listen().then(({ host, port }) => {
    console.log(JSON.stringify({
      evt: 'gateway_started',
      mode: gw.config.mode,
      host,
      port,
      allowedOrigins: gw.config.allowedOrigins,
      maxSessions: gw.config.maxSessions,
      target: gw.config.mode === 'live' ? `${gw.config.mcHost}:${gw.config.mcPort}` : null,
    }))
  }).catch((err) => {
    console.error(JSON.stringify({ evt: 'gateway_start_failed', message: (err as Error).message }))
    process.exit(1)
  })
  const shutdown = () => {
    gw.close().then(() => process.exit(0)).catch(() => process.exit(1))
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  return gw
}

export { nextId }
