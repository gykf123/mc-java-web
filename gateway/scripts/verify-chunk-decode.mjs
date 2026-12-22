// 抽查真实服务器区块解码与调色板映射（出生地形核对）。
//
// 做法：用 minecraft-protocol 以离线模式连真实 MC 服务器，收若干区块，
// 用 prismarine-chunk 独立解码得到每个坐标的真实方块名，再与网关
// blocksToVoxels() 的调色板结果对照，输出：
//   1) 抽查坐标：真实方块名 vs 调色板 ID/名
//   2) 被降级为 stone 的未知方块名 Top 列表（调色板映射缺口）
//   3) 各 section 的 biome 名（chunkBiomes）
//
// 用法（凭据只从环境变量读，不写入仓库）：
//   MC_HOST=<host> MC_PORT=25565 MC_USERNAME=<name> MC_VERSION=1.21.4 \
//     node scripts/verify-chunk-decode.mjs
//
// 注意：真实服务器空闲会休眠，握手可能等待约 30 秒，脚本超时设为 90 秒。
import { createRequire } from 'node:module'
import { blocksToVoxels, chunkBiomes, blockNameToPalette } from '../dist/world/liveChunk.js'
import { BLOCKS } from '../dist/world/blocks.js'

const require = createRequire(import.meta.url)
const mcProtocol = require('minecraft-protocol')
const prismarineChunk = require('prismarine-chunk')
const prismarineRegistry = require('prismarine-registry')

const HOST = process.env.MC_HOST
const PORT = Number(process.env.MC_PORT || 25565)
const USERNAME = process.env.MC_USERNAME || 'TerrainCheck'
const VERSION = process.env.MC_VERSION || '1.21.4'
const MAX_CHUNKS = Number(process.env.MAX_CHUNKS || 9)
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS || 90000)

if (!HOST) {
  console.error('缺少 MC_HOST 环境变量')
  process.exit(2)
}

const PALETTE_NAMES = Object.fromEntries(Object.entries(BLOCKS).map(([k, v]) => [v, k]))
const registry = prismarineRegistry(VERSION)
const Chunk = prismarineChunk(VERSION)

const chunks = new Map() // "cx,cz" -> { cx, cz, data }
let spawn = null
let done = false

const client = mcProtocol.createClient({
  host: HOST,
  port: PORT,
  username: USERNAME,
  auth: 'offline',
  version: VERSION,
  hideErrors: true,
  keepAlive: true,
  closeTimeout: TIMEOUT_MS,
  checkTimeoutInterval: 30000,
})

const timer = setTimeout(() => finish('timeout'), TIMEOUT_MS)

client.on('login', () => {
  console.log(`[login] 已登录 ${HOST}:${PORT} (${VERSION})`)
})

client.on('spawn', (p) => {
  spawn = { x: p.x, y: p.y, z: p.z }
  console.log(`[spawn] x=${p.x.toFixed(2)} y=${p.y.toFixed(2)} z=${p.z.toFixed(2)}`)
})

client.on('map_chunk', (p) => {
  if (done) return
  const key = `${p.x},${p.z}`
  if (!chunks.has(key)) chunks.set(key, { cx: p.x, cz: p.z, data: p.chunkData })
  if (chunks.size >= MAX_CHUNKS) finish('enough_chunks')
})

client.on('error', (e) => {
  console.error('[error]', e.message)
  finish('error')
})

client.on('end', () => {
  if (!done) finish('end')
})

function finish(reason) {
  if (done) return
  done = true
  clearTimeout(timer)
  try { client.end('done') } catch { /* ignore */ }
  report(reason)
  setTimeout(() => process.exit(0), 200)
}

function report(reason) {
  console.log(`\n[report] 结束原因: ${reason}，收到区块 ${chunks.size} 个`)
  if (!chunks.size) {
    console.log('未收到任何区块，无法核对')
    return
  }

  const nameCounts = new Map()
  const degraded = new Map()
  const paletteCounts = new Map()
  let totalBlocks = 0
  let totalNonAir = 0

  const decoded = []
  for (const c of chunks.values()) {
    const chunk = new Chunk({ minY: -64, worldHeight: 384 })
    try {
      chunk.load(c.data)
    } catch (e) {
      console.log(`[decode-fail] chunk ${c.cx},${c.cz}: ${e.message}`)
      continue
    }
    const voxels = blocksToVoxels(chunk, -64, 384, VERSION)
    const biomes = chunkBiomes(chunk, -64, 384, VERSION)
    decoded.push({ ...c, chunk, voxels, biomes })

    const pos = { x: 0, y: 0, z: 0 }
    for (let y = -64; y < 320; y++) {
      for (let x = 0; x < 16; x++) {
        for (let z = 0; z < 16; z++) {
          pos.x = x; pos.y = y; pos.z = z
          const stateId = chunk.getBlockStateId(pos)
          totalBlocks++
          if (stateId === 0) continue
          totalNonAir++
          const name = registry.blocksByStateId[stateId]?.name ?? `state#${stateId}`
          nameCounts.set(name, (nameCounts.get(name) || 0) + 1)
          const pid = voxels[(y + 64) * 256 + x * 16 + z]
          paletteCounts.set(pid, (paletteCounts.get(pid) || 0) + 1)
          // 调色板映射缺口：非 stone 类方块被降级为 STONE
          if (pid === BLOCKS.STONE && !/stone/.test(name)) {
            degraded.set(name, (degraded.get(name) || 0) + 1)
          }
        }
      }
    }
  }

  console.log(`\n[统计] 扫描方块 ${totalBlocks}，非空气 ${totalNonAir}，不同方块名 ${nameCounts.size}`)
  console.log('\n[调色板分布]')
  for (const [pid, n] of [...paletteCounts.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(pid).padStart(2)} ${(PALETTE_NAMES[pid] || '?').padEnd(12)} ${n}`)
  }

  console.log('\n[被降级为 stone 的未知方块 Top 20]')
  const deg = [...degraded.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)
  if (!deg.length) console.log('  （无）')
  for (const [name, n] of deg) console.log(`  ${name.padEnd(28)} ${n}`)

  console.log('\n[真实方块名 Top 20]')
  for (const [name, n] of [...nameCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
    console.log(`  ${name.padEnd(28)} ${n}  -> palette ${blockNameToPalette(name)} (${PALETTE_NAMES[blockNameToPalette(name)]})`)
  }

  // 抽查：出生点所在区块（若服务器未发 spawn，如登录插件拦截，则取第一个收到的区块）
  if (decoded.length) {
    const scx = spawn ? Math.floor(spawn.x / 16) : decoded[0].cx
    const scz = spawn ? Math.floor(spawn.z / 16) : decoded[0].cz
    const target = decoded.find((d) => d.cx === scx && d.cz === scz) || decoded[0]
    const lx = spawn ? ((Math.floor(spawn.x) % 16) + 16) % 16 : 8
    const lz = spawn ? ((Math.floor(spawn.z) % 16) + 16) % 16 : 8
    let topY = spawn ? Math.floor(spawn.y) + 2 : 319
    if (!spawn) {
      // 无 spawn 时从该列最高的非空气方块开始
      const probe = { x: lx, y: 0, z: lz }
      for (let y = 319; y >= -64; y--) {
        probe.y = y
        if (target.chunk.getBlockStateId(probe) !== 0) { topY = y + 1; break }
      }
    }
    console.log(`\n[抽查] ${spawn ? '出生点' : '首区块中心'} 区块 ${target.cx},${target.cz} 局部坐标 x=${lx} z=${lz}`)
    const pos = { x: lx, y: 0, z: lz }
    for (let y = topY; y >= topY - 8; y--) {
      pos.y = y
      const stateId = target.chunk.getBlockStateId(pos)
      const name = registry.blocksByStateId[stateId]?.name ?? `state#${stateId}`
      const pid = target.voxels[(y + 64) * 256 + lx * 16 + lz]
      console.log(`  y=${String(y).padStart(4)}  ${name.padEnd(24)} -> palette ${pid} (${PALETTE_NAMES[pid] || '?'})`)
    }
    console.log(`\n[biome] 区块各 section: ${target.biomes.join(', ')}`)
  }
}
