// 验证前端（vite dev）直连真实 Paper 插件中继（ws://127.0.0.1:8081）的端到端链路。
// 前置：本地 Paper 测试服已启动且 McWebRelay 监听 8081（见 scripts/paper-local-test.sh）。
// 运行：node frontend/e2e/paper-frontend.mjs
// 产出：.cache/paper-test/frontend.png
import { spawn } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../..')
const frontendDir = resolve(repo, 'frontend')
const chromiumPath =
  process.env.E2E_CHROMIUM || resolve(repo, '.toolchain/browsers/chromium-1260/chrome-linux64/chrome')
const RELAY = process.env.PAPER_WS || 'ws://127.0.0.1:8081'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const vite = spawn(process.execPath, [resolve(frontendDir, 'node_modules/vite/bin/vite.js'), '--strictPort'], {
  cwd: frontendDir,
  stdio: ['ignore', 'pipe', 'pipe'],
})
let viteOut = ''
vite.stdout.on('data', (b) => (viteOut += b))
vite.stderr.on('data', (b) => (viteOut += b))

let ok = true
const browser = await chromium.launch({
  executablePath: chromiumPath,
  args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
})
try {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch('http://127.0.0.1:5173/')
      if (r.ok) break
    } catch {
      /* 未就绪 */
    }
    await sleep(300)
  }
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  // Origin 必须是插件白名单里的 http://localhost:5173
  await page.goto(`http://localhost:5173/?gateway=${encodeURIComponent(RELAY)}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#join-button', { timeout: 20000 })
  await page.fill('#username', 'WebViewer')
  await page.click('#join-button')
  await page.waitForFunction(() => window.__MCWEB__?.worldReady && window.__MCWEB__.chunkCount > 0, null, {
    timeout: 30000,
  })
  await sleep(1500)
  // 先低头看向脚下方块：水平视线 5 格内无方块，射线会落空（与 smoke.mjs 同法）
  await page.evaluate(() => {
    const c = window.__MCWEB__.controls
    c.setPose(c.pose.x, c.pose.y, c.pose.z, c.pose.yaw, 89)
  })
  await sleep(600)
  const info = await page.evaluate(() => ({
    mode: window.__MCWEB__.mode,
    chunks: window.__MCWEB__.chunkCount,
    target: window.__MCWEB__.target,
    locked: window.__MCWEB__.locked,
    noticeText: document.body.innerText.includes('Paper 插件中继'),
  }))
  // 真实 Paper 服上的观察者动作：破坏 → 放置（服务端可能拒绝，记录而非强断言）
  const target = info.target
  let afterBreak = null
  let afterPlace = null
  let placeSlot = null
  if (target) {
    await page.evaluate(() => window.__MCWEB__.breakBlock())
    await sleep(900)
    afterBreak = await page.evaluate(({ x, y, z }) => window.__MCWEB__.getBlock(x, y, z), target)
    await sleep(400)
    // 低头 89° 时放置位就是玩家身体 → 前端 overlapsPlayer 主动拦。
    // 改为走到旁边空旷处、落到地面后斜向下看地面，放在不远处的地表上。
    placeSlot = await page.evaluate(async () => {
      const c = window.__MCWEB__.controls
      const gb = window.__MCWEB__.getBlock
      const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms))
      for (const spot of [[0.5, 78, 6.5], [3.5, 78, -4.5], [-5.5, 80, 2.5]]) {
        c.setPose(spot[0], spot[1], spot[2], c.pose.yaw, 60)
        for (let i = 0; i < 40 && !c.pose.onGround; i++) await sleepMs(100)
        await sleepMs(200)
        for (const pitch of [35, 25, 45, 15, 55]) {
          c.setPose(c.pose.x, c.pose.y, c.pose.z, c.pose.yaw, pitch)
          await sleepMs(240)
          const hit = c.target
          if (!hit || hit.ny !== 1) continue
          const s = { x: hit.x, y: hit.y + 1, z: hit.z }
          const p = c.pose
          const overlap =
            s.x + 1 > p.x - 0.3 && s.x < p.x + 0.3 &&
            s.y + 1 > p.y && s.y < p.y + 1.8 &&
            s.z + 1 > p.z - 0.3 && s.z < p.z + 0.3
          if (overlap || gb(s.x, s.y, s.z) !== 0) continue
          s.before = gb(s.x, s.y, s.z)
          s.pose = { x: p.x, y: p.y, z: p.z, pitch }
          window.__MCWEB__.placeBlock()
          return s
        }
      }
      return null
    })
    await sleep(1200)
    if (placeSlot) {
      afterPlace = await page.evaluate(({ x, y, z }) => window.__MCWEB__.getBlock(x, y, z), placeSlot)
    }
  }
  // 聊天：T → 输入 → Enter，看是否出现在 HUD 聊天列表
  await page.keyboard.press('KeyT')
  await sleep(300)
  await page.keyboard.type('paper e2e chat')
  await page.keyboard.press('Enter')
  await sleep(1200)
  const chatVisible = await page.evaluate(() => document.body.innerText.includes('paper e2e chat'))
  await page.screenshot({ path: resolve(repo, '.cache/paper-test/frontend.png') })
  console.log(
    'FRONTEND-PAPER',
    JSON.stringify({ ...info, afterBreak, placeSlot, afterPlace, chatVisible, errors }).slice(0, 700),
  )
  ok =
    info.mode === 'paper' &&
    info.chunks > 0 &&
    errors.length === 0 &&
    info.noticeText &&
    chatVisible &&
    !!target &&
    afterBreak === 0 &&
    placeSlot !== null &&
    afterPlace !== 0 &&
    afterPlace !== null
} catch (e) {
  console.log('FAIL', e.message)
  ok = false
} finally {
  await browser.close()
  vite.kill('SIGTERM')
}
console.log(ok ? 'PAPER-FRONTEND-PASS' : 'PAPER-FRONTEND-FAIL')
process.exit(ok ? 0 : 1)
