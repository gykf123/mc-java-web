// 端到端冒烟测试：真实启动网关（offline 模式）+ Vite 前端 + Chromium，
// 覆盖「打开页面 → 连接 → 进入世界 → 移动 → 破坏/放置方块 → 聊天」全链路。
// 运行：npm run e2e（需先 npm run build 生成 gateway/dist，见 README）
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../..')
const gatewayDir = resolve(repoRoot, 'gateway')
const frontendDir = resolve(repoRoot, 'frontend')
const shotDir = resolve(repoRoot, '.cache/e2e')

// 端口可用环境变量覆盖（默认 3001/5173），避免与本机已占用的网关/开发服务器冲突
const GW_PORT = Number(process.env.E2E_GW_PORT) || 3001
const FE_PORT = Number(process.env.E2E_FE_PORT) || 5173
const FE_URL = `http://127.0.0.1:${FE_PORT}/`
const ORIGINS = `http://localhost:${FE_PORT},http://127.0.0.1:${FE_PORT}`

const log = (...args) => console.log('[e2e]', ...args)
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
  for (const p of procs) {
    if (!p.killed) p.kill('SIGTERM')
  }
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
    startProcess('vite', process.execPath, [resolve(frontendDir, 'node_modules/vite/bin/vite.js'), '--strictPort', '--port', String(FE_PORT)], {
      cwd: frontendDir,
      env: { ...process.env },
    }),
  )

  const gwUp = await waitForHttp(`http://127.0.0.1:${GW_PORT}/healthz`)
  const feUp = await waitForHttp(FE_URL)
  check('网关 /healthz 可访问', gwUp)
  check('前端 dev server 可访问', feUp)
  if (!gwUp || !feUp) throw new Error('服务未就绪，终止 E2E')

  // 使用仓库本地 .toolchain 内的 Playwright 浏览器（可用 E2E_CHROMIUM 覆盖），
  // 沙箱不提供系统浏览器路径，也不写入任何凭据。
  const chromiumPath = process.env.E2E_CHROMIUM || resolve(repoRoot, '.toolchain/browsers/chromium-1260/chrome-linux64/chrome')
  if (!existsSync(chromiumPath)) throw new Error(`未找到 Chromium：${chromiumPath}（参见 README 测试章节）`)
  const browser = await chromium.launch({
    executablePath: chromiumPath,
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  })
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(m.text())
  })

  const t0 = Date.now()
  await page.goto(FE_URL, { waitUntil: 'domcontentloaded' })
  check('开始页渲染出「加入世界」按钮', (await page.locator('#join-button').count()) === 1)

  await page.fill('#username', 'E2ESteve')
  await page.fill('#gateway', `ws://127.0.0.1:${GW_PORT}`)
  await page.click('#join-button')

  // 1) 进入世界：worldReady 为真且收到区块
  await page.waitForFunction(() => {
    const h = window.__MCWEB__
    return h && h.worldReady && h.chunkCount > 0
  }, null, { timeout: 30_000 })
  const firstPaintMs = Date.now() - t0
  const chunkCount = await page.evaluate(() => window.__MCWEB__.chunkCount)
  check('进入世界并收到区块数据', chunkCount > 0, `${chunkCount} 个区块，耗时 ${firstPaintMs} ms`)

  const mode = await page.evaluate(() => window.__MCWEB__.mode)
  check('welcome.mode = offline', mode === 'offline', mode)

  const notice = await page.locator('#hud').innerText()
  check('页面显著标注「非真实服务器连接」', notice.includes('非真实服务器连接'))

  // 2) 移动：按住 W 前进，位置应变化
  const before = await page.evaluate(() => ({ ...window.__MCWEB__.controls.pose }))
  await page.keyboard.down('w')
  await sleep(700)
  await page.keyboard.up('w')
  await sleep(200)
  const after = await page.evaluate(() => ({ ...window.__MCWEB__.controls.pose }))
  const moved = Math.hypot(after.x - before.x, after.z - before.z)
  check('WASD 移动生效', moved > 0.5, `位移 ${moved.toFixed(2)} 格`)
  check('重力/碰撞使玩家站在地面上', after.onGround === true)

  // 3) 看向地面并破坏方块
  await page.evaluate(() => {
    const c = window.__MCWEB__.controls
    c.setPose(c.pose.x, c.pose.y, c.pose.z, c.pose.yaw, 89)
  })
  await sleep(300)
  const target = await page.evaluate(() => window.__MCWEB__.target)
  check('准星射线拾取到脚下方块', !!target, target ? `${target.x},${target.y},${target.z} id=${target.id}` : '无命中')

  if (target) {
    // 3.1) 按住左键挖掘：进度累积 → 裂纹层可见；松开 → 裂纹消失
    await page.evaluate(() => window.__MCWEB__.controls.beginBreak())
    await sleep(350)
    const crackOn = await page.evaluate(() => window.__MCWEB__.renderer.crackVisible)
    await page.evaluate(() => window.__MCWEB__.controls.endBreak())
    await sleep(120)
    const crackOff = await page.evaluate(() => window.__MCWEB__.renderer.crackVisible)
    check('按住挖掘显示裂纹进度层', crackOn === true && crackOff === false, `按住=${crackOn} 松开=${crackOff}`)

    await page.evaluate(() => window.__MCWEB__.breakBlock())
    await page.waitForFunction(
      ({ x, y, z }) => window.__MCWEB__.getBlock(x, y, z) === 0,
      { x: target.x, y: target.y, z: target.z },
      { timeout: 5_000 },
    )
    const broken = await page.evaluate(({ x, y, z }) => window.__MCWEB__.getBlock(x, y, z), target)
    check('破坏方块：本地与世界状态同步为空气', broken === 0)
  }

  // 4) 放置方块：朝下放置，应在命中面外侧出现新方块
  // 破坏后射线目标需下一帧重算，这里等目标变化而不是死等固定时长（避免 flaky）
  await page
    .waitForFunction(
      (t) => {
        const cur = window.__MCWEB__.target
        return !!cur && !(cur.x === t.x && cur.y === t.y && cur.z === t.z)
      },
      target ?? { x: 0, y: 0, z: 0 },
      { timeout: 5_000 },
    )
    .catch(() => undefined)
  const placeTarget = await page.evaluate(() => window.__MCWEB__.target)
  if (placeTarget) {
    const slot = { x: placeTarget.x + placeTarget.nx, y: placeTarget.y + placeTarget.ny, z: placeTarget.z + placeTarget.nz }
    const beforeId = await page.evaluate(({ x, y, z }) => window.__MCWEB__.getBlock(x, y, z), slot)
    await page.evaluate(() => window.__MCWEB__.placeBlock())
    // 轮询等待方块真正出现（网关往返 + 广播回环），最多 3s
    await page
      .waitForFunction(
        ({ x, y, z, prev }) => window.__MCWEB__.getBlock(x, y, z) !== prev,
        { ...slot, prev: beforeId },
        { timeout: 3_000 },
      )
      .catch(() => undefined)
    const afterId = await page.evaluate(({ x, y, z }) => window.__MCWEB__.getBlock(x, y, z), slot)
    check('放置方块：目标位置出现新方块', afterId !== 0 && afterId !== beforeId, `${beforeId} → ${afterId}`)
  } else {
    check('放置方块：目标位置出现新方块', false, '无射线命中，无法放置')
  }

  // 5) 聊天：T 打开输入框 → 输入 → 回车 → 服务端广播回来
  await page.evaluate(() => window.__MCWEB__.controls.setPose(window.__MCWEB__.controls.pose.x, window.__MCWEB__.controls.pose.y, window.__MCWEB__.controls.pose.z, 0, 0))
  await page.keyboard.press('t')
  await page.waitForTimeout(300)
  const chatOpen = await page.evaluate(() => window.__MCWEB__.hud.isChatOpen)
  check('T 键打开聊天输入框', chatOpen === true)
  await page.fill('.chat-box input', 'hello e2e')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => {
    const el = document.querySelector('.chat-log')
    return el && el.textContent.includes('hello e2e')
  }, null, { timeout: 5_000 })
  const chatLine = await page.locator('.chat-log').innerText()
  check('聊天消息经网关回环显示', chatLine.includes('hello e2e'))

  // 6) HUD 与渲染统计
  const stats = await page.evaluate(() => {
    const h = window.__MCWEB__
    return { fps: h.renderer.getStats().fps, drawCalls: h.renderer.getStats().drawCalls, meshes: h.renderer.chunkCount() }
  })
  check('渲染出区块网格（draw call 合并）', stats.meshes > 0, `${stats.meshes} 个网格 / ${stats.drawCalls} draw calls`)
  check('帧率统计可用', Number.isFinite(stats.fps) && stats.fps > 0, `${stats.fps.toFixed(1)} fps（软件渲染，仅作参考）`)

  await page.keyboard.press('F3')
  await page.waitForTimeout(400)
  const debugText = await page.evaluate(() => document.body.innerText)
  check('F3 调试面板显示坐标与统计', /XYZ:/.test(debugText))

  // Tab 切换玩家列表（原版按住显示，这里做成切换）
  const listBefore = await page.evaluate(() => {
    const el = document.querySelector('.player-list')
    return el ? el.hidden : null
  })
  await page.keyboard.press('Tab')
  await page.waitForTimeout(200)
  const listAfter = await page.evaluate(() => {
    const el = document.querySelector('.player-list')
    return el ? el.hidden : null
  })
  check('Tab 键切换玩家列表', listBefore !== null && listAfter !== null && listBefore !== listAfter, `hidden ${listBefore} → ${listAfter}`)
  await page.keyboard.press('Tab')
  await page.waitForTimeout(150)

  // 6.5) 背包界面（E 键）：打开 → 拿起主背包物品 → 放到空槽 → 关闭
  await page.keyboard.press('e')
  await page.waitForTimeout(300)
  const invOpen = await page.evaluate(() => window.__MCWEB__.inventoryOpen)
  const invMainCount = await page.evaluate(() => document.querySelectorAll('.inv-grid.main .inv-slot').length)
  check('E 键打开背包界面（27 格主背包 + 9 格快捷栏）', invOpen === true && invMainCount === 27, `open=${invOpen} main=${invMainCount}`)
  const invBefore = await page.evaluate(() => document.querySelector('.inv-slot[data-slot="9"]').innerText.trim())
  await page.click('.inv-slot[data-slot="9"]')
  await page.waitForTimeout(350)
  const invCursor = await page.evaluate(() => {
    const el = document.querySelector('.inv-cursor')
    return el && !el.hidden ? el.innerText.trim() : ''
  })
  check('点击背包槽拿起物品（光标出现物品）', invCursor.length > 0 && invCursor !== invBefore, `槽内=${invBefore || '空'} 光标=${invCursor || '空'}`)
  await page.click('.inv-slot[data-slot="20"]')
  await page.waitForTimeout(350)
  const invAfter = await page.evaluate(() => ({
    slot20: document.querySelector('.inv-slot[data-slot="20"]').innerText.trim(),
    cursorHidden: document.querySelector('.inv-cursor').hidden,
    slot9: document.querySelector('.inv-slot[data-slot="9"]').innerText.trim(),
  }))
  check('点击空槽放下物品（主背包更新、光标清空）', invAfter.slot20 === invBefore && invAfter.cursorHidden === true && invAfter.slot9 === '', JSON.stringify(invAfter))
  await page.keyboard.press('Escape')
  await page.waitForTimeout(250)
  const invClosed = await page.evaluate(() => window.__MCWEB__.inventoryOpen)
  check('Esc 关闭背包界面', invClosed === false)

  await page.screenshot({ path: resolve(shotDir, 'world.png') })
  writeFileSync(resolve(shotDir, 'stats.json'), JSON.stringify({ firstPaintMs, chunkCount, stats, results }, null, 2))

  check('页面无未捕获异常', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '))

  await browser.close()
} catch (err) {
  check('E2E 流程未中断', false, err instanceof Error ? err.message : String(err))
} finally {
  cleanup()
}

const failed = results.filter((r) => !r.ok)
console.log('\n===== E2E 结果 =====')
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`)
console.log(`合计 ${results.length} 项，失败 ${failed.length} 项`)
writeFileSync(resolve(shotDir, 'results.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
process.exit(failed.length === 0 ? 0 : 1)
