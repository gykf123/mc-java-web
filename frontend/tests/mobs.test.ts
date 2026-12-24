// 生物模型分类与摆臂动画单测
import { describe, expect, it } from 'vitest'
import { limbAngle, limbSwing, mobSpec } from '../src/render/mobs'

describe('生物模型 mobs', () => {
  it('常见生物归类正确且有中文名', () => {
    expect(mobSpec('pig').body).toBe('quadruped')
    expect(mobSpec('pig').label).toBe('猪')
    expect(mobSpec('cow').label).toBe('牛')
    expect(mobSpec('zombie').body).toBe('humanoid')
    expect(mobSpec('zombie').label).toBe('僵尸')
    expect(mobSpec('creeper').body).toBe('creeper')
    expect(mobSpec('chicken').body).toBe('chicken')
    expect(mobSpec('spider').body).toBe('spider')
    expect(mobSpec('player').body).toBe('humanoid')
  })

  it('未知实体用通用盒子，不冒充具体生物', () => {
    const u = mobSpec('unknown_mob_xyz')
    expect(u.body).toBe('generic')
    expect(u.label).toBe('unknown_mob_xyz')
    expect(mobSpec(undefined).body).toBe('generic')
  })

  it('所有规格配色与高度合法', () => {
    for (const t of ['pig', 'cow', 'zombie', 'creeper', 'chicken', 'spider', 'bee', 'ender_dragon', 'foo']) {
      const s = mobSpec(t)
      expect(s.main).toBeGreaterThanOrEqual(0)
      expect(s.main).toBeLessThanOrEqual(0xffffff)
      expect(s.height).toBeGreaterThan(0)
      expect(s.label.length).toBeGreaterThan(0)
    }
  })

  it('摆臂相位随位移累积、静止回正，摆角有界', () => {
    let phase = 0
    phase = limbSwing(phase, 0.5)
    expect(phase).toBeGreaterThan(0)
    expect(Math.abs(limbAngle(phase, true))).toBeLessThanOrEqual(0.65)
    expect(limbAngle(phase, false)).toBe(0)
    const still = limbSwing(1.0, 0)
    expect(still).toBeLessThan(1.0)
  })
})
