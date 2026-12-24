// 太阳阴影纯逻辑单测：强度曲线、相机中心量化、重渲染条件、深度比较。
import { describe, expect, it } from 'vitest'
import {
  SHADOW_STRENGTH, shadowStrength, shadowCenter, needsShadowUpdate, shadowVisible,
} from '../src/render/shadow'
import { celestialDirection, skyPalette } from '../src/render/daylight'

describe('太阳阴影纯逻辑', () => {
  it('阴影强度：夜晚为 0、正午达到基准、贴近地平线时淡出', () => {
    expect(shadowStrength(0, 0.7)).toBe(0)
    expect(shadowStrength(1, 0.66)).toBeCloseTo(SHADOW_STRENGTH, 5)
    // 太阳高度 0.09 = 阈值一半 → 强度减半
    expect(shadowStrength(1, 0.09)).toBeCloseTo(SHADOW_STRENGTH / 2, 5)
    // 太阳在地平线以下不投影
    expect(shadowStrength(1, -0.2)).toBe(0)
    expect(shadowStrength(0.5, 0.36)).toBeCloseTo(SHADOW_STRENGTH * 0.5, 5)
    // 输入越界被钳制
    expect(shadowStrength(2, 2)).toBeCloseTo(SHADOW_STRENGTH, 5)
  })

  it('与昼夜时间联动：正午强阴影、午夜无阴影、日出日落淡出', () => {
    for (const t of [6000, 1000]) {
      const p = skyPalette(t)
      const sun = celestialDirection(t)
      expect(shadowStrength(p.sunAlpha, sun[1])).toBeGreaterThan(0.5)
    }
    const nightP = skyPalette(18000)
    const nightSun = celestialDirection(18000)
    expect(shadowStrength(nightP.sunAlpha, nightSun[1])).toBe(0)
  })

  it('阴影相机中心按 2 格量化', () => {
    expect(shadowCenter(8.3, 73.9, -3.2)).toEqual({ x: 8, y: 74, z: -4 })
    expect(shadowCenter(9.1, 74.0, 7.0)).toEqual({ x: 10, y: 74, z: 8 })
    expect(shadowCenter(8.6, 74.0, 7.0)).toEqual(shadowCenter(8.4, 74.0, 7.0))
  })

  it('重渲染条件：脏标记/首次/太阳变化/中心移动', () => {
    const sun: [number, number, number] = [0, 0.7, -0.3]
    const c = { x: 8, y: 74, z: 8 }
    expect(needsShadowUpdate(true, sun, sun, c, c)).toBe(true)
    expect(needsShadowUpdate(false, null, sun, c, c)).toBe(true)
    expect(needsShadowUpdate(false, sun, sun, c, c)).toBe(false)
    expect(needsShadowUpdate(false, sun, [0.01, 0.7, -0.3], c, c)).toBe(true)
    expect(needsShadowUpdate(false, sun, sun, c, { x: 10, y: 74, z: 8 })).toBe(true)
    expect(needsShadowUpdate(false, sun, [0.001, 0.7, -0.3], c, c)).toBe(false)
  })

  it('深度比较：更远且超出 bias 的片元判为被遮挡', () => {
    expect(shadowVisible(0.5, 0.6)).toBe(1)
    expect(shadowVisible(0.5, 0.4)).toBe(0)
    // bias 内视为同一表面（避免自阴影）
    expect(shadowVisible(0.5003, 0.5)).toBe(1)
    expect(shadowVisible(0.5007, 0.5)).toBe(0)
  })
})
