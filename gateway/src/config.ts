// 网关配置：只从环境变量读取，仓库与代码中不出现任何密钥。
export type GatewayMode = 'offline' | 'live'

export interface GatewayConfig {
  mode: GatewayMode
  host: string
  port: number
  allowedOrigins: string[]
  maxSessions: number
  maxWsPayloadBytes: number
  rateLimitPerSecond: number
  renderRadius: number
  mcHost: string
  mcPort: number
  mcVersion: string
  seed: number
}

function intEnv(v: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(String(v ?? ''), 10)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

export function loadConfig(env: Record<string, string | undefined> = process.env): GatewayConfig {
  const mode: GatewayMode = env.MODE === 'live' ? 'live' : 'offline'
  return {
    mode,
    host: env.GATEWAY_HOST || '0.0.0.0',
    // 0 = 由系统分配空闲端口（仅测试用）；生产环境请显式指定
    port: intEnv(env.GATEWAY_PORT, 3001, 0, 65535),
    // 逗号分隔的 Origin 白名单；网关在 WS 升级阶段严格校验，禁止 "*"
    allowedOrigins: (env.ALLOWED_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173')
      .split(',').map((s) => s.trim()).filter((s) => s && s !== '*'),
    maxSessions: intEnv(env.MAX_SESSIONS, 32, 1, 256),
    maxWsPayloadBytes: intEnv(env.MAX_WS_PAYLOAD, 8192, 256, 65536),
    rateLimitPerSecond: intEnv(env.RATE_LIMIT_PER_SECOND, 120, 10, 2000),
    renderRadius: intEnv(env.RENDER_RADIUS, 3, 1, 4),
    mcHost: env.MC_HOST || '',
    mcPort: intEnv(env.MC_PORT, 25565, 1, 65535),
    mcVersion: env.MC_VERSION || '1.20.4',
    seed: intEnv(env.WORLD_SEED, 20261218, 0, 2147483647),
  }
}
