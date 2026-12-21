// 触屏端到端测试：真实启动网关（offline 模式）+ Vite 前端 + Chromium（hasTouch），
// 用 CDP 派发真实 touch 事件，覆盖「虚拟摇杆移动 → 滑动转视角 → 点按挖掘 → 长按放置」。
// 运行：npm run e2e:touch（需先 npm run build 生成 gateway/dist）
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../..')
const gatewayDir = resolve(repoRoot, 'gateway')
const frontendDir = resolve(repoRoot, 'frontend')
const shotDir = resolve(repoRoot, '.cache/e2e')

const GW_PORT = 3002
const FE_PORT = 5174
const FE_URL = `http://127.0.0.1:${FE_PORT}/?touch=1`
const ORIGINS = `http://localhost:${FE_PORT},http://127.0.0.1:${FE_PORT}`

const log = (...args) => console.log('[e2e-touch]', ...args)
const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  log(ok ? 'PASS' : 'FAIL', name, detail ? `— ${detail}` : '')
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function startProcess(name, cmd, args, opts) {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts })
  child.stdout.on('data', (b) => process.env.E2E_VERBOSE && process.stdout.write(`[${name}] ${b}`))
  child.stderr.on('data', (b) => process.env.E2E_VERBOSE && process.stderr.write(`[${name}] ${b}`))
  child.on('exit', (code) => log(`${name} 退出 code=${code}`))
  return child
}

async function waitForHttp(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return true
    } catch {
      /* 还没起来 */
    }
    await sleep(300)
  }
  return false
}

const procs = []
function cleanup() {
  for (const p of procs) if (!p.killed) p.kill('SIGTERM')
}

try {
  mkdirSync(shotDir, { recursive: true })

  log('启动网关（MODE=offline）…')
  procs.push(
    startProcess('gateway', process.execPath, ['dist/index.js'], {
      cwd: gatewayDir,
      env: {
        ...process.env,
        MODE: 'offline',
        GATEWAY_HOST: '127.0.0.1',
        GATEWAY_PORT: String(GW_PORT),
        ALLOWED_ORIGIN: ORIGINS,
        WORLD_SEED: '20261218',
      },
    }),
  )

  log('启动前端 dev server…')
  procs.push(
    startProcess(
      'vite',
      process.execPath,
      [resolve(frontendDir, 'node_modules/vite/bin/vite.js'), '--port', String(FE_PORT), '--strictPort'],
      { cwd: frontendDir, env: { ...process.env } },
    ),
  )

  const gwUp = await waitForHttp(`http://127.0.0.1:${GW_PORT}/healthz`)
  const feUp = await waitForHttp(`http://127.0.0.1:${FE_PORT}/`)
  check('网关 /healthz 可访问', gwUp)
  check('前端 dev server 可访问', feUp)
  if (!gwUp || !feUp) throw new Error('服务未就绪，终止 E2E')

  const chromiumPath = process.env.E2E_CHROMIUM || resolve(repoRoot, '.toolchain/browsers/chromium-1260/chrome-linux64/chrome')
  if (!existsSync(chromiumPath)) throw new Error(`未找到 Chromium：${chromiumPath}`)
  const browser = await chromium.launch({
    executablePath: chromiumPath,
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  })
  const context = await browser.newContext({
    viewport: { width: 1024, height: 768 },
    hasTouch: true,
    isMobile: true,
  })
  const page = await context.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(m.text())
  })
  const cdp = await context.newCDPSession(page)

  const touch = async (type, points) => {
    await cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map((p) => ({ x: p.x, y: p.y, id: p.id ?? 1 })),
    })
  }

  await page.goto(FE_URL, { waitUntil: 'domcontentloaded' })
  check('?touch=1 启用触屏模式', await page.evaluate(() => window.__MCWEB__.touchMode === true))
  check('触屏控制层已挂载', (await page.locator('.touch-layer').count()) === 1)

  await page.fill('#username', 'TouchSteve')
  await page.fill('#gateway', `ws://127.0.0.1:${GW_PORT}`)
  await page.click('#join-button')

  await page.waitForFunction(() => {
    const h = window.__MCWEB__
    return h && h.worldReady && h.chunkCount > 0
  }, null, { timeout: 30_000 })
  check('进入世界并收到区块', true)

  const lockHintHidden = await page.evaluate(() => {
    const el = document.querySelector('.lock-hint')
    return !el || el.hidden
  })
  check('触屏模式不显示「点击画面进入游戏」提示', lockHintHidden)

  // ---- 1) 虚拟摇杆：向上推 = 前进 ----
  const stickBox = await page.locator('.touch-stick').boundingBox()
  const cx = stickBox.x + stickBox.width / 2
  const cy = stickBox.y + stickBox.height / 2
  const before = await page.evaluate(() => ({ ...window.__MCWEB__.controls.pose }))
  await touch('touchStart', [{ x: cx, y: cy }])
  await touch('touchMove', [{ x: cx, y: cy - 56 }])
  await sleep(800)
  const during = await page.evaluate(() => ({ ...window.__MCWEB__.controls.pose }))
  await touch('touchEnd', [])
  await sleep(300)
  const after = await page.evaluate(() => ({ ...window.__MCWEB__.controls.pose }))
  const moved = Math.hypot(during.x - before.x, during.z - before.z)
  check('虚拟摇杆前进生效', moved > 0.5, `位移 ${moved.toFixed(2)} 格`)
  const drift = Math.hypot(after.x - during.x, after.z - during.z)
  check('松开摇杆后停止移动', drift < 0.6, `惯性位移 ${drift.toFixed(2)} 格`)

  // ---- 2) 右侧滑动转视角 ----
  const lookBox = await page.locator('.touch-look').boundingBox()
  const lx = lookBox.x + lookBox.width * 0.6
  const ly = lookBox.y + lookBox.height * 0.4
  const yawBefore = await page.evaluate(() => window.__MCWEB__.controls.pose.yaw)
  await touch('touchStart', [{ x: lx, y: ly }])
  for (let i = 1; i <= 5; i++) {
    await touch('touchMove', [{ x: lx + i * 20, y: ly }])
    await sleep(16)
  }
  await touch('touchEnd', [])
  await sleep(100)
  const yawAfter = await page.evaluate(() => window.__MCWEB__.controls.pose.yaw)
  const dyaw = Math.abs(((yawAfter - yawBefore + 540) % 360) - 180)
  check('右侧滑动转视角生效', dyaw > 5, `yaw 变化 ${dyaw.toFixed(1)}°`)

  // ---- 3) 点按 = 挖掘 ----
  await page.evaluate(() => {
    const c = window.__MCWEB__.controls
    c.setPose(c.pose.x, c.pose.y, c.pose.z, c.pose.yaw, 89)
  })
  await sleep(300)
  const target = await page.evaluate(() => window.__MCWEB__.target)
  check('准星拾取到脚下方块', !!target, target ? `${target.x},${target.y},${target.z}` : '无命中')
  if (target) {
    await touch('touchStart', [{ x: lx, y: ly }])
    await sleep(60)
    await touch('touchEnd', [])
    await page.waitForFunction(
      ({ x, y, z }) => window.__MCWEB__.getBlock(x, y, z) === 0,
      { x: target.x, y: target.y, z: target.z },
      { timeout: 5000 },
    ).then(() => check('点按挖掘生效', true)).catch(() => check('点按挖掘生效', false, '方块未变为空气'))
  }

  // ---- 4) 长按 = 放置（需要手上有方块） ----
  const held = await page.evaluate(() => {
    const it = window.__MCWEB__.hud.selectedItem
    return it ? { label: it.label, blockId: it.blockId } : null
  })
  if (held && held.blockId) {
    await page.evaluate(() => {
      const c = window.__MCWEB__.controls
      c.setPose(c.pose.x, c.pose.y, c.pose.z, c.pose.yaw, 89)
    })
    await sleep(300)
    const t2 = await page.evaluate(() => window.__MCWEB__.target)
    if (t2) {
      const px = t2.x + t2.nx
      const py = t2.y + t2.ny
      const pz = t2.z + t2.nz
      await touch('touchStart', [{ x: lx, y: ly }])
      await sleep(450)
      await touch('touchEnd', [])
      await page.waitForFunction(
        ({ x, y, z }) => window.__MCWEB__.getBlock(x, y, z) !== 0,
        { x: px, y: py, z: pz },
        { timeout: 5000 },
      ).then(() => check('长按放置生效', true, `放置 ${held.label} 于 ${px},${py},${pz}`))
        .catch(() => check('长按放置生效', false, '目标位置仍为空气'))
    } else {
      check('长按放置生效', false, '无瞄准目标')
    }
  } else {
    check('长按放置生效', false, 'offline 演示模式手上无方块，跳过')
  }

  // ---- 5) 跳跃按钮 ----
  const jumpBox = await page.locator('.touch-jump').boundingBox()
  const jx = jumpBox.x + jumpBox.width / 2
  const jy = jumpBox.y + jumpBox.height / 2
  const yBefore = await page.evaluate(() => window.__MCWEB__.controls.pose.y)
  await touch('touchStart', [{ x: jx, y: jy }])
  await sleep(120)
  const yPeak = await page.evaluate(() => window.__MCWEB__.controls.pose.y)
  await touch('touchEnd', [])
  check('跳跃按钮生效', yPeak - yBefore > 0.1, `上升 ${(yPeak - yBefore).toFixed(2)} 格`)

  // ---- 6) 聊天按钮唤起输入框 ----
  const chatBox = await page.locator('.touch-chat').boundingBox()
  await touch('touchStart', [{ x: chatBox.x + chatBox.width / 2, y: chatBox.y + chatBox.height / 2 }])
  await touch('touchEnd', [])
  await sleep(200)
  check('聊天按钮打开聊天输入框', await page.evaluate(() => window.__MCWEB__.hud.isChatOpen))

  await page.screenshot({ path: resolve(shotDir, 'touch.png') })
  check('无页面运行时错误', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '))

  await browser.close()
} catch (err) {
  check('E2E 执行未抛异常', false, String(err))
} finally {
  cleanup()
}

const failed = results.filter((r) => !r.ok)
log(`结果：${results.length - failed.length}/${results.length} 通过`)
if (failed.length) {
  for (const f of failed) log('  FAILED:', f.name, f.detail)
  process.exit(1)
}
