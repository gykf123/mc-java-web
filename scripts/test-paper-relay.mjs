// Paper 插件形态中继的集成测试：连真实 Paper 1.20.4 + McWebRelay 插件的 WS 端点，
// 验证 Origin 校验、hello → welcome → chunk 流、move 广播、chat 回环、速率/越界拒绝。
//
// 前置：已启动本地 Paper 测试服（见 scripts/paper-local-test.sh），插件监听 127.0.0.1:8081。
// 运行：node scripts/test-paper-relay.mjs
// 环境变量：PAPER_WS（默认 ws://127.0.0.1:8081）、PAPER_ORIGIN（默认 http://localhost:5173）
import { setTimeout as sleep } from 'node:timers/promises'
import { createRequire } from 'node:module'

// 本机 Node 18 没有全局 WebSocket，统一用 gateway 依赖的 ws 库。
const require = createRequire(new URL('../gateway/', import.meta.url))
const WebSocket = require('ws')

const WS_URL = process.env.PAPER_WS || 'ws://127.0.0.1:8081'
const ORIGIN = process.env.PAPER_ORIGIN || 'http://localhost:5173'

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

/** 打开一个 WS，收集消息，返回句柄 */
function open({ url = WS_URL, origin = ORIGIN } = {}) {
  const ws = new WebSocket(url, origin ? { headers: { Origin: origin } } : undefined)
  const inbox = []
  const waiters = []
  ws.on('message', (data) => {
    let msg
    try {
      msg = JSON.parse(data.toString())
    } catch {
      return
    }
    inbox.push(msg)
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].pred(msg)) {
        waiters[i].resolve(msg)
        waiters.splice(i, 1)
      }
    }
  })
  const opened = new Promise((resolve, reject) => {
    ws.on('open', () => resolve(true))
    ws.on('error', () => reject(new Error('ws error')))
    setTimeout(() => reject(new Error('ws open timeout')), 8000)
  })
  return {
    ws,
    inbox,
    opened,
    send: (obj) => ws.send(JSON.stringify(obj)),
    next(pred, timeoutMs = 12000) {
      const hit = inbox.find(pred)
      if (hit) return Promise.resolve(hit)
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('timeout waiting message')), timeoutMs)
        waiters.push({
          pred,
          resolve: (m) => {
            clearTimeout(t)
            resolve(m)
          },
        })
      })
    },
    close: () => ws.close(),
  }
}

try {
  // 1) 恶意 Origin 必须被拒
  let rejected = false
  try {
    const bad = open({ origin: 'https://evil.example.com' })
    await bad.opened
    // 若握手成功但随即被关闭，也算拒绝
    await Promise.race([
      new Promise((r) => bad.ws.on('close', () => r('closed'))),
      sleep(2500).then(() => 'open'),
    ]).then((r) => {
      rejected = r === 'closed'
    })
    bad.close()
  } catch {
    rejected = true
  }
  check('非白名单 Origin 被拒绝', rejected)

  // 2) 正常握手
  const a = open()
  await a.opened
  check('白名单 Origin 可升级 WebSocket', true, WS_URL)

  a.send({ type: 'hello', username: 'WebTester' })
  const welcome = await a.next((m) => m.type === 'welcome')
  check('hello → welcome', welcome.type === 'welcome', `mode=${welcome.mode} version=${welcome.version}`)
  check('welcome.mode = paper', welcome.mode === 'paper', String(welcome.mode))
  check('welcome 含玩家出生坐标', typeof welcome.player?.x === 'number',
    `${welcome.player?.x?.toFixed?.(1)}, ${welcome.player?.y?.toFixed?.(1)}, ${welcome.player?.z?.toFixed?.(1)}`)

  // 3) 区块流（帧格式：{type:'chunk', cx, cz, cols: base64(RLE)}）
  const chunk = await a.next((m) => m.type === 'chunk', 20000)
  check(
    '收到真实服务器区块',
    chunk.type === 'chunk' && typeof chunk.cols === 'string' && chunk.cols.length > 0,
    `chunk ${chunk.cx},${chunk.cz} cols=${chunk.cols?.length ?? 0} B(base64)`,
  )
  let chunkCount = a.inbox.filter((m) => m.type === 'chunk').length
  await sleep(3000)
  chunkCount = a.inbox.filter((m) => m.type === 'chunk').length
  check('区块持续下发（非单帧）', chunkCount > 1, `3 秒内收到 ${chunkCount} 个区块`)

  // 4) 第二个会话 + move 广播
  const b = open()
  await b.opened
  b.send({ type: 'hello', username: 'WebTester2' })
  await b.next((m) => m.type === 'welcome')
  await sleep(500)
  const players = b.inbox.find((m) => m.type === 'players')
  check('新会话收到在线玩家列表', !!players, players ? `${players.players?.length} 人` : '无')

  const base = welcome.player
  a.send({ type: 'move', x: base.x + 2, y: base.y, z: base.z, yaw: 90, pitch: 0 })
  const moved = await b.next((m) => m.type === 'player_move' && m.player?.name === 'WebTester', 8000)
  check('move 广播到其他会话', !!moved, `x=${moved.player.x?.toFixed?.(1)}`)

  // 5) 越界坐标被拒（move 有 33ms 节流窗口，先等一拍）
  await sleep(150)
  a.send({ type: 'move', x: 999999, y: 70, z: 0, yaw: 0, pitch: 0 })
  const rangeErr = await a.next((m) => m.type === 'error' && m.code === 'move_out_of_range', 6000)
  check('越界坐标返回 move_out_of_range', !!rangeErr)

  // 6) 聊天回环（真实 Paper 聊天总线）
  a.send({ type: 'chat', text: 'hello from browser e2e' })
  const chat = await b.next((m) => m.type === 'chat' && /hello from browser/.test(m.text ?? ''), 10000)
  check('聊天经 Paper 服务端广播回其他会话', !!chat, JSON.stringify(chat.text ?? '').slice(0, 60))

  // 7) 未 hello 先 move 被拒
  const c = open()
  await c.opened
  c.send({ type: 'move', x: 0, y: 70, z: 0, yaw: 0, pitch: 0 })
  const notReady = await c.next((m) => m.type === 'error' && m.code === 'not_ready', 6000)
  check('未 hello 的 move 返回 not_ready', !!notReady)

  a.close()
  b.close()
  c.close()
} catch (e) {
  check('集成脚本无异常中断', false, e.message)
} finally {
  const failed = results.filter((r) => !r.ok)
  console.log(`\n===== Paper 插件中继集成结果 =====`)
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`)
  console.log(`合计 ${results.length} 项，失败 ${failed.length} 项`)
  process.exit(failed.length === 0 ? 0 : 1)
}
