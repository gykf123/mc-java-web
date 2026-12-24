// 粒子系统纯逻辑单测：三种爆发、容量上限、寿命与落地
import { describe, expect, it } from 'vitest'
import { MAX_PARTICLES, ParticleSystem, tileColor } from '../src/render/particles'

const seeded = (seed: number): (() => number) => {
  let s = seed
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

describe('粒子系统 particles', () => {
  it('破坏方块产生碎屑，颜色与方块瓦片一致', () => {
    const ps = new ParticleSystem()
    ps.burstBlock(10, 70, 20, ['grass_top', 'dirt'], seeded(1), 12)
    expect(ps.activeCount).toBe(12)
    for (const p of ps.items) {
      if (!p.active) continue
      expect(p.x).toBeGreaterThan(10)
      expect(p.x).toBeLessThan(11)
      expect(p.y).toBeGreaterThan(70)
      expect(p.y).toBeLessThan(71)
      expect(p.life).toBeGreaterThan(0)
    }
  })

  it('落地尘土与入水水花都能生成', () => {
    const ps = new ParticleSystem()
    ps.burstLand(3, 64, 4, seeded(2), 5)
    expect(ps.activeCount).toBe(5)
    ps.burstSplash(3, 62, 4, seeded(3), 7)
    expect(ps.activeCount).toBe(12)
    // 水花偏蓝
    const water = ps.items.filter((p) => p.active).slice(5)
    expect(water.every((p) => p.b > p.r)).toBe(true)
  })

  it('容量严格受 MAX_PARTICLES 限制，不无限增长', () => {
    const ps = new ParticleSystem()
    for (let i = 0; i < 40; i++) ps.burstBlock(i, 70, 0, ['stone'], seeded(i), 14)
    expect(ps.items.length).toBe(MAX_PARTICLES)
    expect(ps.activeCount).toBeLessThanOrEqual(MAX_PARTICLES)
  })

  it('粒子随时间衰减、到期回收，且不会落到 floorY 以下', () => {
    const ps = new ParticleSystem()
    ps.burstBlock(0, 100, 0, ['stone'], seeded(9), 8)
    let minY = Infinity
    for (let i = 0; i < 200; i++) {
      ps.update(0.016)
      for (const p of ps.items) if (p.active) minY = Math.min(minY, p.y)
    }
    expect(minY).toBeGreaterThanOrEqual(100)
    expect(ps.activeCount).toBe(0)
  })

  it('瓦片主色表覆盖常用方块，未知瓦片有兜底色', () => {
    expect(tileColor('grass_top')[1]).toBeGreaterThan(tileColor('grass_top')[0])
    expect(tileColor('water')[2]).toBeGreaterThan(tileColor('water')[0])
    expect(tileColor('diamond_ore').length).toBe(3)
  })
})
