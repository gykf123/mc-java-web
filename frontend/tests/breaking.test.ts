// 挖掘手感单测：方块硬度表、挖掘进度推进、裂纹级数映射，以及 public/textures/crack.png 的布局校验。
// 与 atlasPack.test.ts 同样用最小 PNG 解码器直接读像素，避免裂纹图错位/空白却无人发现。
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { resolve } from 'node:path'
import { blockHardness, crackStage } from '../src/world/blocks'
import { advanceBreak } from '../src/input/controls'
import { CRACK_STAGES } from '../src/textures/crackMeta'

const PNG = readFileSync(resolve(__dirname, '../public/textures/crack.png'))
const TILE_PX = 16

interface Decoded {
  width: number
  height: number
  bpp: number
  data: Buffer
}

function decodePng(buf: Buffer): Decoded {
  const width = buf.readUInt32BE(16)
  const height = buf.readUInt32BE(20)
  const bitDepth = buf[24]
  const colorType = buf[25]
  const interlace = buf[28]
  if (bitDepth !== 8 || interlace !== 0) throw new Error('仅支持 8-bit 非隔行 PNG')
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0
  if (!bpp) throw new Error(`不支持的 PNG colorType=${colorType}`)
  const idat: Buffer[] = []
  let off = 8
  while (off < buf.length) {
    const len = buf.readUInt32BE(off)
    const type = buf.toString('ascii', off + 4, off + 8)
    if (type === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + len))
    off += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * bpp
  const out = Buffer.alloc(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0
      const b = y > 0 ? out[(y - 1) * stride + x] : 0
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp] : 0
      let v = line[x]
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      out[y * stride + x] = v & 0xff
    }
  }
  return { width, height, bpp, data: out }
}

/** 第 stage 格中不透明像素的数量 */
function stageOpaque(img: Decoded, stage: number): number {
  let n = 0
  for (let y = 0; y < img.height; y++) {
    for (let x = stage * TILE_PX; x < (stage + 1) * TILE_PX; x++) {
      const a = img.data[(y * img.width + x) * img.bpp + 3]
      if (a > 16) n++
    }
  }
  return n
}

describe('blockHardness（空手挖掘耗时）', () => {
  it('常见方块取原版量级：石头 1.5s、泥土更快、黑曜石最慢', () => {
    expect(blockHardness(1)).toBeCloseTo(1.5, 5) // stone
    expect(blockHardness(2)).toBeLessThan(1.5) // dirt
    expect(blockHardness(2)).toBeGreaterThan(0.2)
    expect(blockHardness(28)).toBeGreaterThan(10) // obsidian
  })

  it('基岩不可破坏（Infinity），leaf/glass 偏快', () => {
    expect(blockHardness(11)).toBe(Infinity)
    expect(blockHardness(7)).toBeLessThan(0.5) // leaves
    expect(blockHardness(9)).toBeLessThan(0.5) // glass
  })

  it('未知 id 回退到默认耗时而不是 0（避免瞬间破坏）', () => {
    expect(blockHardness(9999)).toBeGreaterThan(0.2)
    expect(Number.isFinite(blockHardness(9999))).toBe(true)
  })
})

describe('advanceBreak（按住秒数 → 进度）', () => {
  it('按硬度线性累积，封顶 1', () => {
    // stone 1.5s：0.75s 后约 0.5
    expect(advanceBreak(0, 0.75, 1.5)).toBeCloseTo(0.5, 5)
    expect(advanceBreak(0.9, 0.3, 1.5)).toBe(1)
  })

  it('不可破坏方块进度恒为 0', () => {
    expect(advanceBreak(0, 10, Infinity)).toBe(0)
    expect(advanceBreak(0.99, 10, Infinity)).toBe(0)
  })

  it('dt 为 0 时进度不变', () => {
    expect(advanceBreak(0.42, 0, 1.5)).toBeCloseTo(0.42, 5)
  })
})

describe('crackStage（进度 → 裂纹级数）', () => {
  it('未开挖为 0（不显示），满进度为 9', () => {
    expect(crackStage(0)).toBe(0)
    expect(crackStage(-1)).toBe(0)
    expect(crackStage(0.01)).toBe(1)
    expect(crackStage(0.99)).toBe(9)
    expect(crackStage(1)).toBe(9)
  })

  it('级数单调不减且落在 1..9 区间', () => {
    let prev = 0
    for (let p = 0; p <= 1.0001; p += 0.02) {
      const s = crackStage(p)
      expect(s).toBeGreaterThanOrEqual(prev)
      expect(s).toBeLessThanOrEqual(9)
      prev = s
    }
  })
})

describe('裂纹贴图 crack.png', () => {
  it('尺寸为 10 格 × 16px 横向条，前 4 字节是 PNG 魔数', () => {
    expect(PNG.subarray(1, 4).toString('ascii')).toBe('PNG')
    expect(PNG.readUInt32BE(16)).toBe(CRACK_STAGES * TILE_PX)
    expect(PNG.readUInt32BE(20)).toBe(TILE_PX)
  })

  it('stage0 全透明，stage1-9 不透明像素递增', () => {
    const img = decodePng(PNG)
    expect(stageOpaque(img, 0)).toBe(0)
    let prev = 0
    for (let s = 1; s < CRACK_STAGES; s++) {
      const n = stageOpaque(img, s)
      expect(n, `stage${s} 应比上一级更明显`).toBeGreaterThan(prev)
      prev = n
    }
    // 最后一级也应只覆盖部分面积，否则整块变黑不像原版
    expect(prev).toBeLessThan(TILE_PX * TILE_PX * 0.6)
  })
})
