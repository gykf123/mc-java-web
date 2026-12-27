// 集成测试：真实启动网关（离线演示模式），用 ws 客户端走完整握手链路。
// 覆盖：Origin 白名单拒绝/放行、hello → welcome、区块下发、聊天广播、方块修改、限流、最大并发。
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { createGateway, type GatewayServer } from '../src/server.js'
import type { ServerMessage } from '../src/protocol/messages.js'

const ALLOWED = 'https://mc.example.com'

let gw: GatewayServer
let port: number
let baseEnv: Record<string, string>

beforeAll(async () => {
  baseEnv = {
    MODE: 'offline',
    GATEWAY_HOST: '127.0.0.1',
    GATEWAY_PORT: '0',
    ALLOWED_ORIGIN: ALLOWED,
    MAX_SESSIONS: '4',
    RATE_LIMIT_PER_SECOND: '200',
    RENDER_RADIUS: '1',
    WORLD_SEED: '424242',
  }
  gw = createGateway(baseEnv)
  const addr = await gw.listen()
  port = addr.port
})

afterAll(async () => {
  await gw.close()
})

interface Conn {
  ws: WebSocket
  messages: ServerMessage[]
  waitFor(type: string, timeout?: number): Promise<ServerMessage>
  send(msg: unknown): void
  close(): void
}

function connect(origin = ALLOWED, url = `ws://127.0.0.1:${port}`): Promise<Conn> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers: { origin } })
    const messages: ServerMessage[] = []
    const waiters: Array<{ type: string; resolve: (m: ServerMessage) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }> = []

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ServerMessage
      messages.push(msg)
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].type === msg.type) {
          clearTimeout(waiters[i].timer)
          waiters[i].resolve(msg)
          waiters.splice(i, 1)
        }
      }
    })
    ws.on('error', (err) => {
      for (const w of waiters) { clearTimeout(w.timer); w.reject(err) }
      waiters.length = 0
      reject(err)
    })
    ws.on('open', () => {
      resolve({
        ws,
        messages,
        waitFor(type, timeout = 4000) {
          const existing = messages.find((m) => m.type === type)
          if (existing) return Promise.resolve(existing)
          return new Promise<ServerMessage>((res, rej) => {
            const timer = setTimeout(() => rej(new Error(`等待 ${type} 超时；已收到：${messages.map((m) => m.type).join(',')}`)), timeout)
            waiters.push({ type, resolve: res, reject: rej, timer })
          })
        },
        send(msg) { ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)) },
        close() { ws.close() },
      })
    })
  })
}

async function expectUpgradeRejected(origin: string | null): Promise<number> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {}
    if (origin !== null) headers.origin = origin
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers })
    ws.on('open', () => { ws.close(); reject(new Error(`Origin=${origin} 不应被放行`)) })
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0))
    ws.on('error', (err: Error & { code?: string }) => {
      if (err.message.includes('Unexpected server response')) return
      resolve(-1)
    })
  })
}

describe('网关 HTTP 健康检查', () => {
  it('/healthz 返回 JSON 且不含会话细节', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`)
    expect(res.status).toBe(200)
    const body = await res.json() as Record<string, unknown>
    expect(body.ok).toBe(true)
    expect(body.mode).toBe('offline')
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('未知路径 404', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/nope`)
    expect(res.status).toBe(404)
  })
})

describe('Origin 白名单（跨域安全）', () => {
  it('白名单 Origin 可升级', async () => {
    const c = await connect(ALLOWED)
    c.send({ type: 'hello', username: 'Origin' })
    await c.waitFor('welcome')
    c.close()
  })

  it('非白名单 Origin 被 403 拒绝', async () => {
    expect(await expectUpgradeRejected('https://evil.example.com')).toBe(403)
  })

  it('同主域但不同子域被拒绝', async () => {
    expect(await expectUpgradeRejected('https://sub.mc.example.com')).toBe(403)
  })

  it('无 Origin 头（非浏览器客户端）被拒绝', async () => {
    expect(await expectUpgradeRejected(null)).toBe(403)
  })

  it('http 版本 Origin 被拒绝（协议不匹配）', async () => {
    expect(await expectUpgradeRejected('http://mc.example.com')).toBe(403)
  })
})

describe('离线演示模式完整链路', () => {
  it('hello → welcome 携带世界参数与「非真实服务器」标注', async () => {
    const c = await connect()
    c.send({ type: 'hello', username: 'Steve' })
    const w = await c.waitFor('welcome') as Extract<ServerMessage, { type: 'welcome' }>
    expect(w.mode).toBe('offline')
    expect(w.notice).toContain('非真实服务器连接')
    expect(w.worldHeight).toBe(128)
    expect(w.minY).toBe(0)
    expect(w.chunkSize).toBe(16)
    expect(w.player.name).toBe('Steve')
    c.close()
  })

  it('加入后收到区块与玩家列表，区块可 base64+RLE 解码为完整体素', async () => {
    const c = await connect()
    c.send({ type: 'hello', username: 'Alex', viewDistance: 1 })
    await c.waitFor('welcome')
    const chunk = await c.waitFor('chunk') as Extract<ServerMessage, { type: 'chunk' }>
    expect(typeof chunk.cx).toBe('number')
    expect(chunk.cols.length).toBeGreaterThan(16)

    const packed = Buffer.from(chunk.cols, 'base64')
    let total = 0
    for (let i = 1; i < packed.length; i += 2) total += packed[i]
    // 视距 1 的区块必须是完整 16*128*16 体素
    expect(total).toBe(16 * 128 * 16)

    const players = await c.waitFor('players')
    expect(Array.isArray((players as { players: unknown[] }).players)).toBe(true)
    c.close()
  })

  it('chunk_request 可重发视距内区块，视距外被拒绝', async () => {
    const c = await connect()
    c.send({ type: 'hello', username: 'Resender', viewDistance: 1 })
    const w = await c.waitFor('welcome') as Extract<ServerMessage, { type: 'welcome' }>
    await c.waitFor('chunk')
    const pcx = Math.floor(w.player.x / w.chunkSize)
    const pcz = Math.floor(w.player.z / w.chunkSize)
    const before = c.messages.filter((m) => m.type === 'chunk').length

    // 视距内（玩家所在区块）请求应收到同一个区块的新副本
    c.send({ type: 'chunk_request', cx: pcx, cz: pcz })
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('未收到重发的区块')), 3000)
      const iv = setInterval(() => {
        const chunks = c.messages.filter((m) => m.type === 'chunk') as Array<Extract<ServerMessage, { type: 'chunk' }>>
        if (chunks.length > before && chunks.some((m) => m.cx === pcx && m.cz === pcz)) {
          clearInterval(iv); clearTimeout(timer); resolve()
        }
      }, 20)
    })

    // 视距外请求直接拒绝，不生成数据
    c.send({ type: 'chunk_request', cx: pcx + 99, cz: pcz })
    const err = await c.waitFor('error') as Extract<ServerMessage, { type: 'error' }>
    expect(err.code).toBe('chunk_out_of_view')
    c.close()
  })

  it('聊天在自己与其他会话间广播', async () => {
    const a = await connect()
    const b = await connect()
    a.send({ type: 'hello', username: 'Talker' })
    b.send({ type: 'hello', username: 'Listener' })
    await a.waitFor('welcome')
    await b.waitFor('welcome')
    a.send({ type: 'chat', text: 'hello world' })
    const chat = await b.waitFor('chat') as Extract<ServerMessage, { type: 'chat' }>
    expect(chat.from).toBe('Talker')
    expect(chat.text).toBe('hello world')
    a.close(); b.close()
  })

  it('方块修改广播给其他会话，且改动落到共享世界', async () => {
    const a = await connect()
    const b = await connect()
    a.send({ type: 'hello', username: 'Builder' })
    b.send({ type: 'hello', username: 'Watcher' })
    await a.waitFor('welcome')
    await b.waitFor('welcome')
    // 在 y=70 放一块玻璃（空气层，一定发生变化）
    a.send({ type: 'block_set', x: 2, y: 100, z: 2, id: 9 })
    const bs = await b.waitFor('block_set') as Extract<ServerMessage, { type: 'block_set' }>
    expect(bs).toMatchObject({ x: 2, y: 100, z: 2, id: 9, by: 'Builder' })
    a.close(); b.close()
  })

  it('未 hello 就发 move 会被拒绝并提示 not_joined', async () => {
    const c = await connect()
    c.send({ type: 'move', x: 1, y: 64, z: 1, yaw: 0, pitch: 0 })
    const err = await c.waitFor('error') as Extract<ServerMessage, { type: 'error' }>
    expect(err.code).toBe('not_joined')
    c.close()
  })

  it('非法 JSON 返回 bad_json 而不崩溃', async () => {
    const c = await connect()
    c.send('{not json')
    const err = await c.waitFor('error') as Extract<ServerMessage, { type: 'error' }>
    expect(err.code).toBe('bad_json')
    c.send({ type: 'hello', username: 'StillAlive' })
    await c.waitFor('welcome')
    c.close()
  })

  it('ping → pong 原样回传时间戳', async () => {
    const c = await connect()
    c.send({ type: 'hello', username: 'Pinger' })
    await c.waitFor('welcome')
    c.send({ type: 'ping', t: 1234567 })
    const pong = await c.waitFor('pong') as Extract<ServerMessage, { type: 'pong' }>
    expect(pong.t).toBe(1234567)
    c.close()
  })

  it('重复 hello 被拒绝', async () => {
    const c = await connect()
    c.send({ type: 'hello', username: 'Dup' })
    await c.waitFor('welcome')
    c.send({ type: 'hello', username: 'Dup2' })
    const err = await c.waitFor('error') as Extract<ServerMessage, { type: 'error' }>
    expect(err.code).toBe('already_joined')
    c.close()
  })

  it('二进制帧被拒绝（协议只允许文本 JSON）', async () => {
    const c = await connect()
    c.ws.send(Buffer.from([1, 2, 3]))
    const err = await c.waitFor('error') as Extract<ServerMessage, { type: 'error' }>
    expect(err.code).toBe('binary_not_supported')
    c.close()
  })
})

describe('资源限制', () => {
  it('超过 MAX_SESSIONS 的连接被 503 拒绝', async () => {
    const env = { ...baseEnv, MAX_SESSIONS: '2' }
    const limited = createGateway(env)
    const addr = await limited.listen()
    const url = `ws://127.0.0.1:${addr.port}`
    const c1 = await connect(ALLOWED, url)
    const c2 = await connect(ALLOWED, url)
    const status = await new Promise<number>((resolve) => {
      const ws = new WebSocket(url, { headers: { origin: ALLOWED } })
      ws.on('unexpected-response', (_q, res) => resolve(res.statusCode ?? 0))
      ws.on('error', () => resolve(-1))
      ws.on('open', () => { ws.close(); resolve(0) })
    })
    expect(status).toBe(503)
    c1.close(); c2.close()
    await limited.close()
  })

  it('消息速率超限时返回 rate_limited', async () => {
    const env = { ...baseEnv, RATE_LIMIT_PER_SECOND: '10' }
    const slow = createGateway(env)
    const addr = await slow.listen()
    const c = await connect(ALLOWED, `ws://127.0.0.1:${addr.port}`)
    c.send({ type: 'hello', username: 'Spammer' })
    await c.waitFor('welcome')
    // 瞬间打 60 帧 ping，令牌桶只有 ~10 个令牌
    for (let i = 0; i < 60; i++) c.send({ type: 'ping', t: i })
    const err = await c.waitFor('error') as Extract<ServerMessage, { type: 'error' }>
    expect(err.code).toBe('rate_limited')
    c.close()
    await slow.close()
  })

  it('超大帧被 ws 层拒绝（maxPayload）', async () => {
    const env = { ...baseEnv, MAX_WS_PAYLOAD: '1024' }
    const small = createGateway(env)
    const addr = await small.listen()
    const c = await connect(ALLOWED, `ws://127.0.0.1:${addr.port}`)
    c.send({ type: 'chat', text: 'x'.repeat(4000) })
    const closed = await new Promise<boolean>((resolve) => {
      c.ws.on('close', () => resolve(true))
      setTimeout(() => resolve(false), 3000)
    })
    expect(closed).toBe(true)
    await small.close()
  })
})

describe('离线演示模式：背包界面点击（click_slot）', () => {
  type InvMsg = Extract<ServerMessage, { type: 'inventory' }>
  const waitInv = (c: Conn, pred: (m: InvMsg) => boolean, timeout = 3000): Promise<InvMsg> =>
    new Promise((resolve, reject) => {
      const start = Date.now()
      const tick = () => {
        const invs = c.messages.filter((m): m is InvMsg => m.type === 'inventory')
        const hit = invs.reverse().find(pred)
        if (hit) return resolve(hit)
        if (Date.now() - start > timeout) return reject(new Error(`等待 inventory 超时；最后一条：${JSON.stringify(invs[0] ?? null).slice(0, 300)}`))
        setTimeout(tick, 15)
      }
      tick()
    })

  it('inventory 消息带主背包（27 格）与快捷栏（9 格），离线演示带演示物品', async () => {
    const c = await connect()
    c.send({ type: 'hello', username: 'InvDemo' })
    await c.waitFor('welcome')
    const inv = await c.waitFor('inventory') as InvMsg
    expect(inv.source).toBe('demo')
    expect(inv.slots).toHaveLength(9)
    expect(inv.main).toHaveLength(27)
    expect(inv.slots[0]).toMatchObject({ name: 'grass_block' })
    expect(inv.main?.[0]).toMatchObject({ name: 'oak_stairs', count: 16 })
    c.close()
  })

  it('拿起主背包物品 → 光标出现物品；放下到空槽 → 主背包更新', async () => {
    const c = await connect()
    c.send({ type: 'hello', username: 'InvClick' })
    await c.waitFor('welcome')
    await c.waitFor('inventory')
    // 容器槽 9 = 主背包第 0 格（oak_stairs ×16）
    c.send({ type: 'click_slot', slot: 9, button: 0, mode: 0 })
    const picked = await waitInv(c, (m) => m.cursor?.name === 'oak_stairs')
    expect(picked.cursor).toMatchObject({ name: 'oak_stairs', count: 16 })
    expect(picked.main?.[0]).toBeNull()
    // 放到容器槽 20（主背包第 12 格，空槽）
    c.send({ type: 'click_slot', slot: 20, button: 0, mode: 0 })
    const placed = await waitInv(c, (m) => m.main?.[11]?.name === 'oak_stairs')
    expect(placed.main?.[11]).toMatchObject({ name: 'oak_stairs', count: 16 })
    expect(placed.cursor).toBeNull()
    c.close()
  })

  it('Shift 快速移动：快捷栏物品移入主背包', async () => {
    const c = await connect()
    c.send({ type: 'hello', username: 'InvShift' })
    await c.waitFor('welcome')
    await c.waitFor('inventory')
    // 容器槽 36 = 快捷栏第 1 格（grass_block）；主背包已占用 9 格，空槽在 18 起
    c.send({ type: 'click_slot', slot: 36, button: 0, mode: 1 })
    const moved = await waitInv(c, (m) => m.slots[0] === null && (m.main ?? []).some((s) => s?.name === 'grass_block'))
    expect(moved.main?.filter((s) => s?.name === 'grass_block')).toHaveLength(1)
    c.close()
  })

  it('非法点击帧被协议层拒绝', async () => {
    const c = await connect()
    c.send({ type: 'hello', username: 'InvBad' })
    await c.waitFor('welcome')
    c.send({ type: 'click_slot', slot: 99, button: 0, mode: 0 })
    const err = await c.waitFor('error') as Extract<ServerMessage, { type: 'error' }>
    expect(err.code).toBe('bad_click_slot')
    c.close()
  })
})
