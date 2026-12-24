// 云层纯逻辑单测：图集尺寸、无缝周期、块状结构与漂移
import { describe, expect, it } from 'vitest'
import { buildCloudPixels, cloudCellAlpha, cloudDrift, CLOUD_CELL_PX, CLOUD_TEX_SIZE } from '../src/render/clouds'

describe('云层 clouds', () => {
  const px = buildCloudPixels()

  it('尺寸与 RGBA 通道正确', () => {
    expect(px.length).toBe(CLOUD_TEX_SIZE * CLOUD_TEX_SIZE * 4)
    for (let i = 0; i < px.length; i += 4) {
      expect(px[i]).toBe(255)
      expect(px[i + 1]).toBe(255)
      expect(px[i + 2]).toBe(255)
      expect(px[i + 3] === 0 || px[i + 3] === 255).toBe(true)
    }
  })

  it('有云也有空隙，覆盖率在合理区间', () => {
    let opaque = 0
    for (let i = 3; i < px.length; i += 4) if (px[i] > 0) opaque++
    const ratio = opaque / (CLOUD_TEX_SIZE * CLOUD_TEX_SIZE)
    expect(ratio).toBeGreaterThan(0.15)
    expect(ratio).toBeLessThan(0.7)
  })

  it('按云块取整：同一 4x4 块内 alpha 一致（原版块状轮廓）', () => {
    for (let cy = 0; cy < CLOUD_TEX_SIZE / CLOUD_CELL_PX; cy++) {
      for (let cx = 0; cx < CLOUD_TEX_SIZE / CLOUD_CELL_PX; cx++) {
        const first = px[((cy * CLOUD_CELL_PX) * CLOUD_TEX_SIZE + cx * CLOUD_CELL_PX) * 4 + 3]
        for (let dy = 0; dy < CLOUD_CELL_PX; dy++) {
          for (let dx = 0; dx < CLOUD_CELL_PX; dx++) {
            const a = px[((cy * CLOUD_CELL_PX + dy) * CLOUD_TEX_SIZE + cx * CLOUD_CELL_PX + dx) * 4 + 3]
            expect(a).toBe(first)
          }
        }
      }
    }
  })

  it('周期无缝：第 32 格 = 第 0 格、负坐标也正确取模', () => {
    const cells = CLOUD_TEX_SIZE / CLOUD_CELL_PX
    for (let y = 0; y < cells; y++) {
      expect(cloudCellAlpha(cells, y)).toBe(cloudCellAlpha(0, y))
      expect(cloudCellAlpha(-1, y)).toBe(cloudCellAlpha(cells - 1, y))
    }
    for (let x = 0; x < cells; x++) {
      expect(cloudCellAlpha(x, cells)).toBe(cloudCellAlpha(x, 0))
      expect(cloudCellAlpha(x, -1)).toBe(cloudCellAlpha(x, cells - 1))
    }
  })

  it('漂移随世界时间单调循环且落在 [0,1)', () => {
    expect(cloudDrift(0)).toBe(0)
    expect(cloudDrift(24000)).toBeCloseTo(0, 5)
    expect(cloudDrift(1000)).toBeGreaterThan(cloudDrift(0))
    expect(cloudDrift(2000)).toBeGreaterThan(cloudDrift(1000))
    expect(cloudDrift(Number.NaN)).toBe(0)
    for (const t of [0, 1000, 6000, 18000, 24000, 99999]) {
      const v = cloudDrift(t)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })
})
