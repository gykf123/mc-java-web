// 昼夜循环纯逻辑（不依赖 three / DOM，便于单测）。
// 时间口径对齐 Minecraft Java：一天 24000 tick（20 分钟真实时间），
// 0 = 日出(6:00)，6000 = 正午(12:00)，12000 = 日落(18:00)，18000 = 午夜(0:00)。

export const TICKS_PER_DAY = 24000
export const TICKS_PER_SECOND = 20

export type RGB = readonly [number, number, number]
export interface SkyPalette {
  top: RGB
  horizon: RGB
  /** 方块受光系数（0.18 夜晚 ~ 1.0 正午），乘到材质 color 上 */
  light: number
  /** 太阳可见度 0..1 */
  sunAlpha: number
  /** 月亮可见度 0..1 */
  moonAlpha: number
}

/** 把任意 tick 归一到 [0, 24000) */
export function wrapDayTime(t: number): number {
  if (!Number.isFinite(t)) return 6000
  return ((t % TICKS_PER_DAY) + TICKS_PER_DAY) % TICKS_PER_DAY
}

/** 太阳高度：-1 天底（午夜）~ +1 天顶（正午） */
export function sunElevation(dayTime: number): number {
  return Math.sin((wrapDayTime(dayTime) / TICKS_PER_DAY) * Math.PI * 2)
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
const lerpRGB = (a: RGB, b: RGB, t: number): RGB => [
  Math.round(lerp(a[0], b[0], t)),
  Math.round(lerp(a[1], b[1], t)),
  Math.round(lerp(a[2], b[2], t)),
]
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v))

interface Keyframe {
  tick: number
  top: RGB
  horizon: RGB
  light: number
}

// 贴近原版默认天空：白天蓝、日出日落暖橙、夜晚深蓝黑
const KEYS: readonly Keyframe[] = [
  { tick: 0,     top: [58, 90, 156],  horizon: [240, 154, 90],  light: 0.48 },
  { tick: 1000,  top: [58, 116, 200], horizon: [216, 208, 176], light: 0.80 },
  { tick: 6000,  top: [74, 127, 212], horizon: [191, 216, 242], light: 1.00 },
  { tick: 11000, top: [58, 112, 192], horizon: [220, 200, 160], light: 0.82 },
  { tick: 12000, top: [53, 80, 144],  horizon: [238, 143, 82],  light: 0.48 },
  { tick: 13000, top: [20, 30, 68],   horizon: [58, 53, 92],    light: 0.24 },
  { tick: 18000, top: [7, 11, 26],    horizon: [18, 24, 48],    light: 0.18 },
  { tick: 23000, top: [18, 28, 62],   horizon: [58, 56, 96],    light: 0.24 },
  { tick: 24000, top: [58, 90, 156],  horizon: [240, 154, 90],  light: 0.48 },
]

/** 按 dayTime 插值出天空顶色 / 地平线色 / 方块受光系数 */
export function skyPalette(dayTime: number): SkyPalette {
  const t = wrapDayTime(dayTime)
  let i = 0
  while (i < KEYS.length - 2 && t >= KEYS[i + 1].tick) i++
  const a = KEYS[i]
  const b = KEYS[i + 1]
  const f = clamp01((t - a.tick) / (b.tick - a.tick))
  const elev = sunElevation(t)
  return {
    top: lerpRGB(a.top, b.top, f),
    horizon: lerpRGB(a.horizon, b.horizon, f),
    light: lerp(a.light, b.light, f),
    sunAlpha: clamp01((elev + 0.12) / 0.22),
    moonAlpha: clamp01((-elev + 0.12) / 0.22),
  }
}

/** 太阳 / 月亮单位方向向量（略微偏南，模拟北半球观感） */
export function celestialDirection(dayTime: number, moon = false): readonly [number, number, number] {
  const a = (wrapDayTime(dayTime) / TICKS_PER_DAY) * Math.PI * 2 + (moon ? Math.PI : 0)
  const x = Math.cos(a)
  const y = Math.sin(a)
  const z = -0.35
  const len = Math.hypot(x, y, z)
  return [x / len, y / len, z / len]
}
