// 昼夜循环纯逻辑单测：时间归一、太阳高度、天空色阶与日月可见度
import { describe, expect, it } from 'vitest'
import {
  TICKS_PER_DAY,
  celestialDirection,
  skyPalette,
  sunElevation,
  wrapDayTime,
} from '../src/render/daylight'

describe('昼夜循环 daylight', () => {
  it('时间归一到 [0, 24000)', () => {
    expect(wrapDayTime(0)).toBe(0)
    expect(wrapDayTime(6000)).toBe(6000)
    expect(wrapDayTime(24000)).toBe(0)
    expect(wrapDayTime(24005)).toBe(5)
    expect(wrapDayTime(-5)).toBe(23995)
    expect(wrapDayTime(Number.NaN)).toBe(6000)
  })

  it('太阳高度符合原版：日出 0、正午 +1、日落 0、午夜 -1', () => {
    expect(sunElevation(0)).toBeCloseTo(0, 5)
    expect(sunElevation(6000)).toBeCloseTo(1, 5)
    expect(sunElevation(12000)).toBeCloseTo(0, 5)
    expect(sunElevation(18000)).toBeCloseTo(-1, 5)
    expect(sunElevation(24000)).toBeCloseTo(0, 5)
  })

  it('正午亮、午夜暗，天空色随昼夜变化', () => {
    const noon = skyPalette(6000)
    const night = skyPalette(18000)
    expect(noon.light).toBe(1)
    expect(night.light).toBeLessThan(0.25)
    expect(noon.top[2]).toBeGreaterThan(noon.top[0]) // 正午蓝
    expect(noon.horizon[2]).toBeGreaterThan(noon.horizon[0])
    expect(night.top[0] + night.top[1] + night.top[2]).toBeLessThan(60)
    // 日出日落偏暖（红 > 蓝）
    const sunrise = skyPalette(0)
    expect(sunrise.horizon[0]).toBeGreaterThan(sunrise.horizon[2])
  })

  it('太阳白天可见、月亮夜晚可见，过渡连续不跳变', () => {
    expect(skyPalette(6000).sunAlpha).toBe(1)
    expect(skyPalette(6000).moonAlpha).toBe(0)
    expect(skyPalette(18000).sunAlpha).toBe(0)
    expect(skyPalette(18000).moonAlpha).toBe(1)
    // 逐 tick 扫描：受光系数变化平滑（无阶跃 > 0.05）
    let prev = skyPalette(0).light
    for (let t = 1; t <= TICKS_PER_DAY; t++) {
      const cur = skyPalette(t).light
      expect(Math.abs(cur - prev)).toBeLessThan(0.05)
      prev = cur
    }
  })

  it('日月方向为单位向量且方向相反', () => {
    for (const t of [0, 3000, 6000, 9000, 12000, 18000]) {
      const s = celestialDirection(t)
      const m = celestialDirection(t, true)
      expect(Math.hypot(...s)).toBeCloseTo(1, 5)
      expect(Math.hypot(...m)).toBeCloseTo(1, 5)
      expect(s[0] + m[0]).toBeCloseTo(0, 5)
      expect(s[1] + m[1]).toBeCloseTo(0, 5)
    }
    expect(celestialDirection(6000)[1]).toBeGreaterThan(0.9)
    expect(celestialDirection(18000)[1]).toBeLessThan(-0.9)
  })
})
