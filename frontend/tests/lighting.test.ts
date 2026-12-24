// 天光传播与平滑光照单测
import { describe, expect, it } from 'vitest'
import {
  LIGHT_MARGIN,
  SKY_LIGHT_MAX,
  computeSkyLight,
  computeVertexLight,
  skyAt,
  skyLightBrightness,
} from '../src/render/lighting'
import { FACES } from '../src/render/mesher'
import { AIR, WATER, type BlockGetter } from './helpers'

function world(entries: Array<[number, number, number, number]>): BlockGetter {
  const m = new Map<string, number>()
  for (const [x, y, z, id] of entries) m.set(`${x},${y},${z}`, id)
  return (x, y, z) => m.get(`${x},${y},${z}`) ?? AIR
}

/** 在 y=64 铺一整层 20x20 石头（覆盖光照网格全部列），中间可留洞 */
function slab(hole?: [number, number]): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = []
  for (let x = -LIGHT_MARGIN; x < 16 + LIGHT_MARGIN; x++) {
    for (let z = -LIGHT_MARGIN; z < 16 + LIGHT_MARGIN; z++) {
      if (hole && hole[0] === x && hole[1] === z) continue
      out.push([x, 64, z, 1])
    }
  }
  return out
}

describe('skyLightBrightness', () => {
  it('15 级满亮为 1，0 级极暗但非 0，单调递增', () => {
    expect(skyLightBrightness(SKY_LIGHT_MAX)).toBe(1)
    expect(skyLightBrightness(0)).toBeGreaterThan(0)
    expect(skyLightBrightness(0)).toBeLessThan(0.15)
    let prev = -1
    for (let l = 0; l <= 15; l++) {
      const b = skyLightBrightness(l)
      expect(b).toBeGreaterThan(prev)
      prev = b
    }
  })
})

describe('computeSkyLight', () => {
  it('全空气世界：所有格子天光 15', () => {
    const sky = computeSkyLight(world([]), 0, 0)
    expect(skyAt(sky, 0, 100, 0)).toBe(15)
    expect(skyAt(sky, 8, 10, 8)).toBe(15)
  })

  it('完整不透明顶盖下方完全变暗（洞穴）', () => {
    const sky = computeSkyLight(world(slab()), 0, 0)
    // 顶盖上方露天
    expect(skyAt(sky, 8, 65, 8)).toBe(15)
    // 顶盖下方 1 格起即为 0（四周没有洞口，BFS 进不来）
    expect(skyAt(sky, 8, 63, 8)).toBe(0)
    expect(skyAt(sky, 8, 50, 8)).toBe(0)
  })

  it('洞口下方有光且随深度/距离衰减', () => {
    const sky = computeSkyLight(world(slab([8, 8])), 0, 0)
    // 洞口正下方：垂直直射不衰减
    expect(skyAt(sky, 8, 63, 8)).toBe(15)
    // 水平扩散：离洞口 1 格开始每格 -1，离得更远更暗
    expect(skyAt(sky, 9, 63, 8)).toBe(14)
    const near = skyAt(sky, 10, 63, 8)
    const far = skyAt(sky, 13, 63, 8)
    expect(near).toBe(13)
    expect(far).toBeLessThan(near)
    expect(far).toBeGreaterThanOrEqual(0)
  })

  it('整片水域每格衰减 1，越深越暗', () => {
    // 整个光照网格范围铺满水（避免侧面空气补光干扰）
    const entries: Array<[number, number, number, number]> = []
    for (let x = -LIGHT_MARGIN; x < 16 + LIGHT_MARGIN; x++) {
      for (let z = -LIGHT_MARGIN; z < 16 + LIGHT_MARGIN; z++) {
        for (let y = 60; y <= 64; y++) entries.push([x, y, z, WATER])
      }
    }
    const sky = computeSkyLight(world(entries), 0, 0)
    const top = skyAt(sky, 4, 64, 4)
    const mid = skyAt(sky, 4, 62, 4)
    const bottom = skyAt(sky, 4, 60, 4)
    expect(top).toBe(14)
    expect(mid).toBe(12)
    expect(bottom).toBe(10)
  })
})

describe('computeVertexLight', () => {
  const TOP = FACES[2]

  it('露天孤立方块顶面四顶点均为满亮', () => {
    const sky = computeSkyLight(world([[5, 10, 5, 1]]), 0, 0)
    const l = [...computeVertexLight(sky, 5, 10, 5, TOP)]
    expect(l).toEqual([1, 1, 1, 1])
  })

  it('被顶盖压住的方块顶面顶点明显变暗', () => {
    // 方块 (5,63,5) 上方 (5,64,5) 被整层石头盖住
    const sky = computeSkyLight(world([...slab(), [5, 63, 5, 1]]), 0, 0)
    const l = [...computeVertexLight(sky, 5, 63, 5, TOP)]
    for (const v of l) expect(v).toBeLessThan(0.3)
  })
})
