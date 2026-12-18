import { describe, expect, it } from 'vitest'
import { isOriginAllowed, normalizeOrigin, parseAllowlist } from '../src/security/origin.js'
import { loadConfig } from '../src/config.js'

describe('Origin 白名单', () => {
  const list = parseAllowlist('https://mc.example.com, https://mc.example.com/, http://localhost:5173')

  it('精确匹配放行', () => {
    expect(isOriginAllowed('https://mc.example.com', list)).toBe(true)
    expect(isOriginAllowed('http://localhost:5173', list)).toBe(true)
  })

  it('尾部斜杠与大小写被归一化', () => {
    expect(isOriginAllowed('HTTPS://MC.Example.com/', list)).toBe(true)
  })

  it('拒绝子域、其他端口与其他协议', () => {
    expect(isOriginAllowed('https://evil.mc.example.com', list)).toBe(false)
    expect(isOriginAllowed('https://mc.example.com:8443', list)).toBe(false)
    expect(isOriginAllowed('http://mc.example.com', list)).toBe(false)
    expect(isOriginAllowed('wss://mc.example.com', list)).toBe(false)
  })

  it('拒绝空 Origin 与 null 字面量（非浏览器客户端）', () => {
    expect(isOriginAllowed(undefined, list)).toBe(false)
    expect(isOriginAllowed('', list)).toBe(false)
    expect(isOriginAllowed('null', list)).toBe(false)
  })

  it('通配符不会被写入白名单', () => {
    expect(parseAllowlist('*')).toEqual([])
    expect(parseAllowlist('*,null,https://mc.example.com')).toEqual(['https://mc.example.com'])
    // 空白名单一律拒绝
    expect(isOriginAllowed('https://mc.example.com', [])).toBe(false)
  })

  it('normalizeOrigin 处理非法输入', () => {
    expect(normalizeOrigin('not a url')).toBeNull()
    expect(normalizeOrigin('file:///etc/passwd')).toBeNull()
    expect(normalizeOrigin('https://mc.example.com/path?q=1')).toBe('https://mc.example.com')
  })
})

describe('配置加载', () => {
  it('默认离线模式，不读取任何硬编码密钥', () => {
    const cfg = loadConfig({})
    expect(cfg.mode).toBe('offline')
    expect(cfg.mcHost).toBe('')
    expect(cfg.allowedOrigins.length).toBeGreaterThan(0)
    expect(cfg.allowedOrigins).not.toContain('*')
  })

  it('MODE=live 且带 MC_HOST 时切到 live', () => {
    const cfg = loadConfig({ MODE: 'live', MC_HOST: 'mc.example.net', MC_PORT: '25566', MC_VERSION: '1.20.4' })
    expect(cfg.mode).toBe('live')
    expect(cfg.mcHost).toBe('mc.example.net')
    expect(cfg.mcPort).toBe(25566)
  })

  it('数值型环境变量被夹紧到合法区间', () => {
    const cfg = loadConfig({ MAX_SESSIONS: '99999', RENDER_RADIUS: '99', GATEWAY_PORT: '70000', RATE_LIMIT_PER_SECOND: '1' })
    expect(cfg.maxSessions).toBe(256)
    expect(cfg.renderRadius).toBe(4)
    expect(cfg.port).toBe(65535)
    expect(cfg.rateLimitPerSecond).toBe(10)
  })

  it('非法数值回退默认值', () => {
    const cfg = loadConfig({ MAX_SESSIONS: 'abc', GATEWAY_PORT: 'x' })
    expect(cfg.maxSessions).toBe(32)
    expect(cfg.port).toBe(3001)
  })

  it('ALLOWED_ORIGIN 中的通配符被剔除', () => {
    const cfg = loadConfig({ ALLOWED_ORIGIN: '*,https://mc.example.com' })
    expect(cfg.allowedOrigins).toEqual(['https://mc.example.com'])
  })
})
