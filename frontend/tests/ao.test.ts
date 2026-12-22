// 环境光遮蔽（AO）单测：computeAO 的遮挡分级、水不遮挡、以及 meshChunk 顶点色确实被 AO 调制。
import { describe, expect, it } from 'vitest'
import { FACES, computeAO, meshChunk } from '../src/render/mesher'
import { AIR, WATER, type BlockGetter } from './helpers'

function world(entries: Array<[number, number, number, number]>): BlockGetter {
  const m = new Map<string, number>()
  for (const [x, y, z, id] of entries) m.set(`${x},${y},${z}`, id)
  return (x, y, z) => m.get(`${x},${y},${z}`) ?? AIR
}

/** 顶面（+Y）：corners = [[0,1,0],[0,1,1],[1,1,1],[1,1,0]]，tangents = [x, z] */
const TOP = FACES[2]

describe('computeAO', () => {
  it('无遮挡时四个顶点亮度均为 1', () => {
    const ao = [...computeAO(world([]), 0, 0, 0, TOP)]
    expect(ao).toEqual([1, 1, 1, 1])
  })

  it('单侧邻居只压暗共享该边的两个顶点（0.84）', () => {
    // 顶面外侧是 (0,1,0)；顶点 2=[1,1,1] 与顶点 3=[1,1,0] 的 side1 采样点都是 (1,1,0)
    const ao = [...computeAO(world([[1, 1, 0, 1]]), 0, 0, 0, TOP)]
    expect(ao[2]).toBeCloseTo(0.84, 5)
    expect(ao[3]).toBeCloseTo(0.84, 5)
    expect(ao[0]).toBe(1)
    expect(ao[1]).toBe(1)
  })

  it('两侧都被遮挡时该顶点最暗（0.5）', () => {
    // 顶点 3 的 side1 = (1,1,0)，side2 = (0,1,-1)
    const ao = [...computeAO(world([[1, 1, 0, 1], [0, 1, -1, 1]]), 0, 0, 0, TOP)]
    expect(ao[3]).toBeCloseTo(0.5, 5)
  })

  it('只有角邻被遮挡时压暗一档（0.84）', () => {
    // 顶点 3 的 corner = (1,1,-1)
    const ao = [...computeAO(world([[1, 1, -1, 1]]), 0, 0, 0, TOP)]
    expect(ao[3]).toBeCloseTo(0.84, 5)
  })

  it('水不参与遮挡', () => {
    const ao = [...computeAO(world([[1, 1, 0, WATER], [0, 1, -1, WATER]]), 0, 0, 0, TOP)]
    expect(ao).toEqual([1, 1, 1, 1])
  })
})

describe('meshChunk 的 AO 输出', () => {
  it('对角邻居让顶面顶点色低于面方向明暗', () => {
    const m = meshChunk(0, 0, world([
      [5, 10, 5, 1],
      [6, 11, 5, 1],
    ]))
    // 顶面 shade = 1，被 AO 压暗的顶点应出现 < 1 的亮度
    let minColor = Infinity
    for (let i = 0; i < m.opaque.colors.length; i += 3) minColor = Math.min(minColor, m.opaque.colors[i])
    expect(minColor).toBeLessThan(1)
    expect(minColor).toBeGreaterThanOrEqual(0.5 * 0.55)
  })

  it('孤立方块（无邻居）顶点色等于面方向明暗，不被 AO 改动', () => {
    const m = meshChunk(0, 0, world([[5, 10, 5, 1]]))
    const shades = new Set<number>()
    for (let i = 0; i < m.opaque.colors.length; i += 3) shades.add(Number(m.opaque.colors[i].toFixed(4)))
    // 6 个面各自的 shade：0.8 / 0.72 / 1 / 0.55 / 0.88 / 0.66
    expect(shades.size).toBe(6)
    expect(shades.has(1)).toBe(true)
  })
})
