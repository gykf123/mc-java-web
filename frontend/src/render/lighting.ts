// 天光传播与平滑光照（纯逻辑，不依赖 three / DOM，便于单测）：
// 1) 垂直直射：从世界顶向下，露天格子天光 15；不透明方块完全遮挡；水/树叶/玻璃每格衰减 1。
// 2) 水平扩散：6 邻 BFS，每格 -1（模拟原版天光绕进洞口 / 屋檐下）。
// 3) 顶点平滑：每个面顶点取外侧格 + 两侧邻 + 角邻 4 格天光平均值 → 亮度系数，与 AO 相乘写入顶点色。
import { CHUNK_SIZE, WORLD_HEIGHT, AIR, blockDef } from '../world/blocks'

export type BlockSampler = (wx: number, wy: number, wz: number) => number

/** 光照网格在区块四周额外覆盖的格数（让洞口光线能传进区块内） */
export const LIGHT_MARGIN = 2
/** 光照网格边长（区块 16 + 四周 margin） */
export const LIGHT_SIZE = CHUNK_SIZE + LIGHT_MARGIN * 2
export const SKY_LIGHT_MAX = 15

export interface SkyLightGrid {
  size: number
  height: number
  baseX: number
  baseZ: number
  /** 天光 0..15，索引 (y*size + i)*size + k；i/k 对应世界 baseX - margin + i / baseZ - margin + k */
  light: Uint8Array
  /** 1 = 不透明方块（不接受也不传播光照） */
  solid: Uint8Array
}

/** 面几何最小描述（与 mesher.FaceDef 结构兼容，避免循环依赖） */
export interface FaceLike {
  dir: [number, number, number]
  corners: [number, number, number][]
  tangents: [number, number]
}

/** 天光等级 → 亮度系数（0..1）：15 满亮；越暗衰减越陡；0 保留极低可见度，洞穴可辨轮廓 */
export function skyLightBrightness(level: number): number {
  if (level >= SKY_LIGHT_MAX) return 1
  const t = Math.max(0, level) / SKY_LIGHT_MAX
  return 0.08 + 0.92 * Math.pow(t, 1.5)
}

/**
 * 计算区块（含四周 margin）的天光网格。
 * getBlock 由调用方提供，可跨区块读取相邻区块体素。
 */
export function computeSkyLight(getBlock: BlockSampler, baseX: number, baseZ: number): SkyLightGrid {
  const S = LIGHT_SIZE
  const H = WORLD_HEIGHT
  const n = S * S * H
  const light = new Uint8Array(n)
  const solid = new Uint8Array(n)
  const at = (i: number, y: number, k: number): number => (y * S + i) * S + k

  // 1) 垂直直射
  for (let i = 0; i < S; i++) {
    const wx = baseX - LIGHT_MARGIN + i
    for (let k = 0; k < S; k++) {
      const wz = baseZ - LIGHT_MARGIN + k
      let cur = SKY_LIGHT_MAX
      for (let y = H - 1; y >= 0; y--) {
        const p = at(i, y, k)
        const id = getBlock(wx, y, wz)
        if (id !== AIR) {
          const def = blockDef(id)
          if (def.opaque) {
            // 不透明方块完全遮挡：自身与下方都从 0 开始，靠水平扩散补充
            solid[p] = 1
            cur = 0
            continue
          }
          // 植物（十字模型）几乎不挡光；水 / 树叶 / 玻璃每格衰减 1
          if (!def.cross) cur = Math.max(0, cur - 1)
        }
        light[p] = cur
      }
    }
  }

  // 2) 水平扩散（6 邻 BFS，每格 -1）
  const queue: number[] = []
  for (let p = 0; p < n; p++) {
    if (light[p] > 1) queue.push(p)
  }
  const S2 = S * S
  let head = 0
  while (head < queue.length) {
    const p = queue[head++]
    const l = light[p]
    if (l <= 1) continue
    const nl = l - 1
    const k = p % S
    const t = (p - k) / S
    const i = t % S
    const y = (t - i) / S
    if (k > 0) {
      const q = p - 1
      if (!solid[q] && light[q] < nl) { light[q] = nl; queue.push(q) }
    }
    if (k < S - 1) {
      const q = p + 1
      if (!solid[q] && light[q] < nl) { light[q] = nl; queue.push(q) }
    }
    if (i > 0) {
      const q = p - S
      if (!solid[q] && light[q] < nl) { light[q] = nl; queue.push(q) }
    }
    if (i < S - 1) {
      const q = p + S
      if (!solid[q] && light[q] < nl) { light[q] = nl; queue.push(q) }
    }
    if (y > 0) {
      const q = p - S2
      if (!solid[q] && light[q] < nl) { light[q] = nl; queue.push(q) }
    }
    if (y < H - 1) {
      const q = p + S2
      if (!solid[q] && light[q] < nl) { light[q] = nl; queue.push(q) }
    }
  }

  return { size: S, height: H, baseX, baseZ, light, solid }
}

/** 读取世界坐标处的天光等级（越界按露天 15 处理） */
export function skyAt(sky: SkyLightGrid, wx: number, wy: number, wz: number): number {
  const i = wx - (sky.baseX - LIGHT_MARGIN)
  const k = wz - (sky.baseZ - LIGHT_MARGIN)
  if (i < 0 || i >= sky.size || k < 0 || k >= sky.size || wy < 0 || wy >= sky.height) return SKY_LIGHT_MAX
  return sky.light[(wy * sky.size + i) * sky.size + k]
}

/** 复用的顶点光照结果数组 */
const lightScratch = [1, 1, 1, 1]

/**
 * 顶点平滑天光：外侧格 + 两个侧邻 + 角邻共 4 格取平均，再映射为亮度系数。
 * 与 computeAO 的采样位置一致，两者相乘得到最终顶点亮度。
 */
export function computeVertexLight(sky: SkyLightGrid, wx: number, wy: number, wz: number, face: FaceLike): number[] {
  const [t1, t2] = face.tangents
  const bx = wx + face.dir[0]
  const by = wy + face.dir[1]
  const bz = wz + face.dir[2]
  const l0 = skyAt(sky, bx, by, bz)
  const p = [bx, by, bz]
  for (let i = 0; i < 4; i++) {
    const c = face.corners[i]
    const s1 = c[t1] === 1 ? 1 : -1
    const s2 = c[t2] === 1 ? 1 : -1
    p[0] = bx; p[1] = by; p[2] = bz
    p[t1] += s1
    const l1 = skyAt(sky, p[0], p[1], p[2])
    p[0] = bx; p[1] = by; p[2] = bz
    p[t2] += s2
    const l2 = skyAt(sky, p[0], p[1], p[2])
    p[0] = bx; p[1] = by; p[2] = bz
    p[t1] += s1
    p[t2] += s2
    const l3 = skyAt(sky, p[0], p[1], p[2])
    lightScratch[i] = skyLightBrightness((l0 + l1 + l2 + l3) / 4)
  }
  return lightScratch
}
