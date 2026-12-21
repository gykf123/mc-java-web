// 性能基准采集：构建产物 + 网关（offline）+ Chromium，输出可复现的真实数字。
// 采集项：首屏（进入世界）耗时、稳态 FPS、draw calls/三角形/几何体/纹理数、
//        浏览器 JS 堆峰值（performance.memory）、网关进程 RSS 峰值。
// 运行：npm run bench（需先 npm run build 与 gateway 的 npm run build）
// 说明：本环境无 GPU，Chromium 走 SwiftShader 软件光栅，FPS 仅作下限参考，
//       不代表真实显卡上的 1080p 表现；文档中必须如实标注测量条件。
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../..')
const gatewayDir = resolve(repoRoot, 'gateway')
const frontendDir = resolve(repoRoot, 'frontend')
const outDir = resolve(repoRoot, '.cache/bench')

// 端口可用环境变量覆盖（默认 3001/4173），避免与本机已占用的网关冲突
const GW_PORT = Number(process.env.E2E_GW_PORT) || 3001
const FE_PORT = Number(process.env.E2E_FE_PORT) || 4173
const FE_URL = `http://127.0.0.1:${FE_PORT}/`
const VIEWPORTS = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1280x720', width: 1280, height: 720 },
]
const STEADY_MS = 6000

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const procs = []

function start(name, cmd, args, opts) {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts })
  child.stdout.on('data', (b) => process.env.BENCH_VERBOSE && process.stdout.write(`[${name}] ${b}`))
  child.stderr.on('data', (b) => process.env.BENCH_VERBOSE && process.stderr.write(`[${name}] ${b}`))
  procs.push(child)
  return child
}

/** 进程常驻内存（KB）：Linux 下读 /proc，失败返回 null */
function rssKb(pid) {
  try {
    const out = execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim()
    const n = Number(out)
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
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

function cleanup() {
  for (const p of procs) if (!p.killed) p.kill('SIGTERM')
}

const report = { at: new Date().toISOString(), env: {}, runs: [] }

try {
  mkdirSync(outDir, { recursive: true })
  if (!existsSync(resolve(frontendDir, 'dist/index.html'))) throw new Error('缺少 frontend/dist，请先 npm run build')
  if (!existsSync(resolve(gatewayDir, 'dist/index.js'))) throw new Error('缺少 gateway/dist，请先 npm run build')

  const gateway = start('gateway', process.execPath, ['dist/index.js'], {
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

  // 网关 RSS 峰值采样（200ms 一次，贯穿整个测量过程）
  let gwPeakKb = 0
  const sampler = setInterval(() => {
    const kb = rssKb(gateway.pid)
    if (kb && kb > gwPeakKb) gwPeakKb = kb
  }, 200)

  const chromiumPath =
    process.env.E2E_CHROMIUM || resolve(repoRoot, '.toolchain/browsers/chromium-1260/chrome-linux64/chrome')
  if (!existsSync(chromiumPath)) throw new Error(`未找到 Chromium：${chromiumPath}`)

  // 默认强制 SwiftShader（本仓库 CI/沙箱环境无 GPU，保证可复现）；
  // 在本机有真实 GPU 时设 BENCH_HARDWARE_GL=1，就不加软件光栅参数。
  const hwGl = process.env.BENCH_HARDWARE_GL === '1'
  const glArgs = hwGl ? [] : ['--use-gl=swiftshader', '--enable-unsafe-swiftshader']
  const browser = await chromium.launch({
    executablePath: chromiumPath,
    args: [...glArgs, '--no-sandbox', '--enable-precise-memory-info'],
  })

  report.env = {
    chromium: browser.version(),
    renderer: hwGl ? '本机硬件 GL（BENCH_HARDWARE_GL=1）' : 'SwiftShader（软件光栅，无 GPU）',
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    renderRadiusChunks: 3,
    worldSeed: 20261218,
  }

  for (const vp of VIEWPORTS) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } })
    const t0 = Date.now()
    await page.goto(FE_URL, { waitUntil: 'domcontentloaded' })
    await page.fill('#username', 'BenchSteve')
    await page.fill('#gateway', `ws://127.0.0.1:${GW_PORT}`)
    await page.click('#join-button')
    await page.waitForFunction(() => window.__MCWEB__ && window.__MCWEB__.worldReady && window.__MCWEB__.chunkCount > 0, null, {
      timeout: 60_000,
    })
    const firstPaintMs = Date.now() - t0

    // 稳态采样：每 500ms 取一次 fps / 堆 / 渲染统计
    const samples = []
    const end = Date.now() + STEADY_MS
    while (Date.now() < end) {
      const s = await page.evaluate(() => {
        const h = window.__MCWEB__
        const st = h.renderer.getStats()
        const mem = performance.memory
        return {
          fps: st.fps,
          frameMs: st.frameMs,
          drawCalls: st.drawCalls,
          triangles: st.triangles,
          geometries: st.geometries,
          textures: st.textures,
          chunks: st.chunks,
          heapMB: mem ? Math.round((mem.usedJSHeapSize / 1048576) * 10) / 10 : null,
        }
      })
      samples.push(s)
      await sleep(500)
    }

    const fps = samples.map((s) => s.fps).filter((n) => Number.isFinite(n) && n > 0)
    const heap = samples.map((s) => s.heapMB).filter((n) => n !== null)
    const last = samples[samples.length - 1] ?? {}
    report.runs.push({
      viewport: vp.name,
      firstPaintMs,
      chunkCount: await page.evaluate(() => window.__MCWEB__.chunkCount),
      fpsAvg: fps.length ? Math.round((fps.reduce((a, b) => a + b, 0) / fps.length) * 10) / 10 : null,
      fpsMin: fps.length ? Math.min(...fps) : null,
      fpsMax: fps.length ? Math.max(...fps) : null,
      frameMsAvg: last.frameMs ?? null,
      drawCalls: last.drawCalls ?? null,
      triangles: last.triangles ?? null,
      geometries: last.geometries ?? null,
      textures: last.textures ?? null,
      chunkMeshes: last.chunks ?? null,
      jsHeapPeakMB: heap.length ? Math.max(...heap) : null,
      jsHeapStartMB: heap.length ? heap[0] : null,
      samples: samples.length,
    })
    console.log(`[bench] ${vp.name} 首屏 ${firstPaintMs}ms, fps ${report.runs.at(-1).fpsAvg}`)
    await page.close()
  }

  await browser.close()
  clearInterval(sampler)
  report.gatewayPeakRssMB = Math.round((gwPeakKb / 1024) * 10) / 10
  console.log(`[bench] 网关 RSS 峰值 ${report.gatewayPeakRssMB} MB`)
} catch (err) {
  report.error = err instanceof Error ? err.message : String(err)
  console.error('[bench] 失败：', report.error)
} finally {
  cleanup()
}

writeFileSync(resolve(outDir, 'bench.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
process.exit(report.error ? 1 : 0)
