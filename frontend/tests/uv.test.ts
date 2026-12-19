// 图集 UV 单测：瓦片索引、UV 落在 [0,1] 且不跨格、相邻瓦片互不重叠。
import { describe, expect, it } from 'vitest'
import { ATLAS_COLS, ATLAS_ROWS, ATLAS_TILE_PX, tileIndex, tileUV } from '../src/textures/uv'
import { atlasLayout, TILE_NAMES } from '../src/world/blocks'

describe('atlas layout', () => {
  it('布局常量与 blocks.ts 一致', () => {
    expect(ATLAS_COLS).toBe(atlasLayout.cols)
    expect(ATLAS_ROWS).toBe(atlasLayout.rows)
    expect(ATLAS_TILE_PX).toBe(atlasLayout.tilePx)
  })

  it('瓦片数量不超过图集容量', () => {
    expect(TILE_NAMES.length).toBeLessThanOrEqual(ATLAS_COLS * ATLAS_ROWS)
  })

  it('所有瓦片名唯一', () => {
    expect(new Set(TILE_NAMES).size).toBe(TILE_NAMES.length)
  })
})

describe('tileUV', () => {
  it('每个瓦片的 UV 都在 [0,1] 且宽高等于一格', () => {
    for (const name of TILE_NAMES) {
      const [u0, v0, u1, v1] = tileUV(name)
      expect(u0).toBeGreaterThanOrEqual(0)
      expect(v0).toBeGreaterThanOrEqual(0)
      expect(u1).toBeLessThanOrEqual(1)
      expect(v1).toBeLessThanOrEqual(1)
      expect(u1 - u0).toBeCloseTo(1 / ATLAS_COLS, 3)
      expect(v1 - v0).toBeCloseTo(1 / ATLAS_ROWS, 3)
    }
  })

  it('不同瓦片的 UV 矩形不重叠', () => {
    const rects = TILE_NAMES.map((n) => ({ n, uv: tileUV(n) }))
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const [a0, b0, a1, b1] = rects[i].uv
        const [c0, d0, c1, d1] = rects[j].uv
        const overlap = a0 < c1 && c0 < a1 && b0 < d1 && d0 < b1
        expect(overlap, `${rects[i].n} 与 ${rects[j].n} 重叠`).toBe(false)
      }
    }
  })

  it('tileIndex 与 TILE_NAMES 顺序一致', () => {
    TILE_NAMES.forEach((name, i) => expect(tileIndex(name)).toBe(i))
  })
})
