// 粒子系统纯逻辑（不依赖 three / DOM，便于单测）。
// 对象池复用固定容量粒子，避免每帧分配造成移动端 GC 抖动。
// 三种来源：破坏方块碎屑、落地尘土、入水水花。

import type { TileName } from '../world/blocks'

export interface Particle {
  active: boolean
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  /** 剩余寿命（秒） */
  life: number
  maxLife: number
  /** 方块粒子边长（格） */
  size: number
  /** 近似地面高度（生成点所在方块底面），落到此处反弹衰减 */
  floorY: number
  r: number
  g: number
  b: number
}

export const MAX_PARTICLES = 240
export const GRAVITY = 18

/** 各瓦片的近似主色（0..1），用于碎屑粒子，贴近原版方块色卡 */
const TILE_COLORS: Partial<Record<TileName, readonly [number, number, number]>> = {
  stone: [0.5, 0.5, 0.5],
  dirt: [0.53, 0.38, 0.26],
  grass_top: [0.49, 0.74, 0.29],
  grass_side: [0.5, 0.42, 0.26],
  sand: [0.86, 0.83, 0.63],
  water: [0.25, 0.46, 0.89],
  log_side: [0.42, 0.31, 0.18],
  log_top: [0.7, 0.56, 0.36],
  leaves: [0.31, 0.54, 0.18],
  planks: [0.73, 0.59, 0.37],
  glass: [0.84, 0.91, 0.94],
  cobblestone: [0.5, 0.5, 0.5],
  bedrock: [0.24, 0.24, 0.24],
  gravel: [0.53, 0.51, 0.49],
  coal_ore: [0.42, 0.42, 0.42],
  iron_ore: [0.6, 0.52, 0.45],
  snow: [0.96, 0.98, 0.98],
  deepslate: [0.31, 0.31, 0.33],
  tuff: [0.44, 0.44, 0.42],
  diorite: [0.76, 0.76, 0.76],
  andesite: [0.54, 0.54, 0.55],
  granite: [0.62, 0.43, 0.38],
  copper_ore: [0.57, 0.45, 0.39],
  lava: [0.89, 0.37, 0.08],
  sandstone: [0.86, 0.81, 0.62],
  clay: [0.63, 0.65, 0.71],
  mossy_cobblestone: [0.45, 0.5, 0.38],
  stone_bricks: [0.49, 0.49, 0.5],
  ice: [0.59, 0.77, 0.96],
  obsidian: [0.1, 0.08, 0.15],
  gold_ore: [0.62, 0.54, 0.36],
  diamond_ore: [0.45, 0.6, 0.62],
}

export function tileColor(tile: TileName): readonly [number, number, number] {
  return TILE_COLORS[tile] ?? [0.6, 0.6, 0.6]
}

/** 可注入的确定性随机源，默认 Math.random */
export type Rng = () => number

export class ParticleSystem {
  readonly items: Particle[] = Array.from({ length: MAX_PARTICLES }, () => ({
    active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, size: 0.1, floorY: 0, r: 1, g: 1, b: 1,
  }))
  private cursor = 0

  private spawn(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    life: number, size: number, floorY: number,
    r: number, g: number, b: number,
  ): void {
    // 环形覆盖最老粒子，容量满时绝不增长数组
    const p = this.items[this.cursor]
    this.cursor = (this.cursor + 1) % MAX_PARTICLES
    p.active = true
    p.x = x; p.y = y; p.z = z
    p.vx = vx; p.vy = vy; p.vz = vz
    p.life = life; p.maxLife = life; p.size = size; p.floorY = floorY
    p.r = r; p.g = g; p.b = b
  }

  /** 方块破坏：在该方块体积内炸出碎屑 */
  burstBlock(x: number, y: number, z: number, tiles: readonly TileName[], rng: Rng = Math.random, count = 14): void {
    const color = tiles.length ? tiles[Math.floor(rng() * tiles.length)] : 'stone'
    const [r, g, b] = tileColor(color)
    for (let i = 0; i < count; i++) {
      const jitter = (v: number): number => (rng() - 0.5) * v
      this.spawn(
        x + 0.5 + jitter(0.7), y + 0.5 + jitter(0.7), z + 0.5 + jitter(0.7),
        jitter(3.2), 1.5 + rng() * 2.5, jitter(3.2),
        0.45 + rng() * 0.35, 0.07 + rng() * 0.06, y,
        Math.min(1, r + jitter(0.08)), Math.min(1, g + jitter(0.08)), Math.min(1, b + jitter(0.08)),
      )
    }
  }

  /** 落地尘土 */
  burstLand(x: number, y: number, z: number, rng: Rng = Math.random, count = 6): void {
    for (let i = 0; i < count; i++) {
      const jitter = (v: number): number => (rng() - 0.5) * v
      this.spawn(
        x + jitter(0.5), y + 0.05, z + jitter(0.5),
        jitter(1.8), 0.4 + rng() * 0.9, jitter(1.8),
        0.3 + rng() * 0.2, 0.05 + rng() * 0.04, y,
        0.62, 0.55, 0.42,
      )
    }
  }

  /** 入水水花（偏蓝、向上溅起） */
  burstSplash(x: number, y: number, z: number, rng: Rng = Math.random, count = 10): void {
    for (let i = 0; i < count; i++) {
      const jitter = (v: number): number => (rng() - 0.5) * v
      this.spawn(
        x + jitter(0.6), y + 0.1, z + jitter(0.6),
        jitter(2.4), 2.0 + rng() * 2.4, jitter(2.4),
        0.4 + rng() * 0.3, 0.05 + rng() * 0.05, y - 0.3,
        0.35, 0.62, 0.95,
      )
    }
  }

  /** 推进所有活跃粒子；返回当前活跃数 */
  update(dt: number): number {
    const step = Math.min(0.05, Math.max(0, dt))
    let alive = 0
    for (const p of this.items) {
      if (!p.active) continue
      p.life -= step
      if (p.life <= 0) { p.active = false; continue }
      p.vy -= GRAVITY * step
      p.x += p.vx * step
      p.y += p.vy * step
      p.z += p.vz * step
      // 落到生成点所在高度后反弹衰减，避免穿地
      if (p.y < p.floorY && p.vy < 0) {
        p.y = p.floorY
        p.vy = -p.vy * 0.2
        p.vx *= 0.6
        p.vz *= 0.6
      }
      alive++
    }
    return alive
  }

  get activeCount(): number {
    let n = 0
    for (const p of this.items) if (p.active) n++
    return n
  }

  clear(): void {
    for (const p of this.items) p.active = false
  }
}
