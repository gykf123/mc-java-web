// 长稳测试：构建产物 + 网关（offline）+ Chromium 挂机，周期采样 FPS / JS 堆 / 区块数，检测泄漏与崩溃。
// 运行：npm run e2e:longrun（需先 npm run build 与 gateway 的 npm run build）
// 环境变量：DURATION（秒，默认 1800）、SAMPLE（采样间隔秒，默认 30）、
//           E2E_GW_PORT / E2E_FE_PORT / E2E_CHROMIUM（同 bench.mjs）、
//           LONGRUN_HEADED=1 用有头模式。无 GPU 的 Linux 上 Chromium headless 无法建立 WebGL 上下文，
//           请配合 xvfb：LONGRUN_HEADED=1 xvfb-run -a -s "-screen 0 1280x720x24" npm run e2e:longrun
// 说明：默认走 SwiftShader 软件光栅，FPS 仅作下限参考；挂机期间每 5 分钟前进+转视角一次，
//       触发区块加载/卸载与网格重建；结果写入 .cache/bench/longrun.jsonl 并打印 SUMMARY。
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../..')
const gatewayDir = resolve(repoRoot, 'gateway')
const frontendDir = resolve(repoRoot, 'frontend')
const outDir = resolve(repoRoot, '.cache/bench')

const GW_PORT = Number(process.env.E2E_GW_PORT) || 3001
const FE_PORT = Number(process.env.E2E_FE_PORT) || 4173
const FE_URL = `http://127.0.0.1:${FE_PORT}/`
const DURATION = Number(process.env.DURATION) || 1800
const SAMPLE = Number(process.env.SAMPLE) || 30

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const procs = []

function start(name, cmd, args, opts) {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts })
  child.stdout.on('data', (b) => process.env.LONGRUN_VERBOSE && process.stdout.write(`[${name}] ${b}`))
  child.stderr.on('data', (b) => process.env.LONGRUN_VERBOSE && process.stderr.write(`[${name}] ${b}`))
  procs.push(child)
  return child
}

async function waitForHttp(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return true
    } catch {
      /* 未就绪 */
    }
    await sleep(250)
  }
  return false
}

let browser = null
try {
  mkdirSync(outDir, { recursive: true })
  if (!existsSync(resolve(frontendDir, 'dist/index.html'))) throw new Error('缺少 frontend/dist，请先 npm run build')
  if (!existsSync(resolve(gatewayDir, 'dist/index.js'))) throw new Error('缺少 gateway/dist，请先 npm run build')

  start('gateway', process.execPath, ['dist/index.js'], {
    cwd: gatewayDir,
    env: {
      ...process.env,
      MODE: 'offline',
      GATEWAY_HOST: '127.0.0.1',
      GATEWAY_PORT: String(GW_PORT),
      ALLOWED_ORIGIN: `http://127.0.0.1:${FE_PORT},http://localhost:${FE_PORT}`,
      WORLD_SEED: '20261218',
      RENDER_RADIUS: '3',
    },
  })
  start('preview', process.execPath, [resolve(frontendDir, 'node_modules/vite/bin/vite.js'), 'preview', '--strictPort', '--port', String(FE_PORT)], {
    cwd: frontendDir,
  })
  const ok = (await waitForHttp(`http://127.0.0.1:${GW_PORT}/healthz`)) && (await waitForHttp(FE_URL))
  if (!ok) throw new Error('服务未就绪')

  const chromiumPath =
    process.env.E2E_CHROMIUM || resolve(repoRoot, '.toolchain/browsers/chromium-1260/chrome-linux64/chrome')
  if (!existsSync(chromiumPath)) throw new Error(`未找到 Chromium：${chromiumPath}`)

  browser = await chromium.launch({
    executablePath: chromiumPath,
    headless: process.env.LONGRUN_HEADED !== '1',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--enable-precise-memory-info'],
  })
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text())
  })

  await page.goto(FE_URL, { waitUntil: 'domcontentloaded' })
  await page.fill('#username', 'LongRun')
  await page.fill('#gateway', `ws://127.0.0.1:${GW_PORT}`)
  await page.click('#join-button')
  await page.waitForFunction(() => {
    const h = window.__MCWEB__
    return h && h.worldReady && h.chunkCount > 0
  }, null, { timeout: 45_000 })
  await sleep(2000)

  const logPath = resolve(outDir, 'longrun.jsonl')
  writeFileSync(logPath, '')
  const t0 = Date.now()
  let lastMove = 0
  const rows = []
  while (Date.now() - t0 < DURATION * 1000) {
    // 每 5 分钟走动一下（触发区块加载/卸载、物理、网格重建），其余时间挂机
    if (Date.now() - lastMove > 300_000 || lastMove === 0) {
      lastMove = Date.now()
      await page.keyboard.down('KeyW')
      await sleep(1500)
      await page.keyboard.up('KeyW')
      await page.mouse.move(640, 360)
      await page.mouse.down()
      await page.mouse.move(760, 360, { steps: 5 })
      await page.mouse.up()
    }
    const fps = await page.evaluate(() => new Promise((res) => {
      let n = 0
      const s = performance.now()
      const f = () => {
        n++
        if (performance.now() - s < 2000) requestAnimationFrame(f)
        else res(+(n / ((performance.now() - s) / 1000)).toFixed(1))
      }
      requestAnimationFrame(f)
    }))
    const st = await page.evaluate(() => {
      const h = window.__MCWEB__
      const m = performance.memory
      return {
        heapMB: m ? +(m.usedJSHeapSize / 1048576).toFixed(1) : null,
        chunks: h.chunkCount,
        ready: h.worldReady,
        pose: h.controls ? { x: +h.controls.pose.x.toFixed(1), z: +h.controls.pose.z.toFixed(1) } : null,
      }
    })
    const row = { t: Math.round((Date.now() - t0) / 1000), fps, ...st, errs: errs.length }
    rows.push(row)
    writeFileSync(logPath, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
    console.log(JSON.stringify(row))
    await sleep(Math.max(0, SAMPLE * 1000 - 2000))
  }

  const fpsList = rows.map((r) => r.fps)
  const heaps = rows.map((r) => r.heapMB).filter((v) => v !== null)
  const summary = {
    durationS: Math.round((Date.now() - t0) / 1000),
    samples: rows.length,
    fpsMin: Math.min(...fpsList),
    fpsAvg: +(fpsList.reduce((a, b) => a + b, 0) / fpsList.length).toFixed(1),
    fpsMax: Math.max(...fpsList),
    heapFirstMB: heaps[0] ?? null,
    heapLastMB: heaps[heaps.length - 1] ?? null,
    heapMaxMB: heaps.length ? Math.max(...heaps) : null,
    errs: errs.length,
    errSamples: errs.slice(0, 5),
  }
  console.log('SUMMARY', JSON.stringify(summary))
  writeFileSync(resolve(outDir, 'longrun-summary.json'), JSON.stringify({ env: { duration: DURATION, sample: SAMPLE, renderRadiusChunks: 3, worldSeed: 20261218 }, ...summary }, null, 2))
} catch (e) {
  console.error('FAIL', e.message)
  process.exitCode = 1
} finally {
  if (browser) await browser.close().catch(() => {})
  for (const p of procs) {
    if (!p.killed) p.kill('SIGTERM')
  }
}
