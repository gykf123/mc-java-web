// 原版风格 2D 云层纯逻辑（不依赖 three / DOM，便于单测）。
// 原版云是一张低分辨率的块状 alpha 图，在 y≈128 高处沿 +X 缓慢飘动。

export const CLOUD_TEX_SIZE = 128
export const CLOUD_CELL_PX = 4 // 每 4px 为一个云块，形成原版像素块状轮廓
export const CLOUD_DRIFT_PER_TICK = 10 / 24000 // 每 tick 的 UV 漂移（一天正好 10 个平铺周期，跨天无跳变）

/** 确定性整数哈希 0..1 */
function hash2(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) ^ 0x5bf03635
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** 周期性双线性平滑值噪声（格坐标对 period 取模，保证平铺无缝） */
function valueNoise(x: number, y: number, period: number): number {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const fx = x - x0
  const fy = y - y0
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const wrap = (v: number): number => ((v % period) + period) % period
  const a = hash2(wrap(x0), wrap(y0))
  const b = hash2(wrap(x0 + 1), wrap(y0))
  const c = hash2(wrap(x0), wrap(y0 + 1))
  const d = hash2(wrap(x0 + 1), wrap(y0 + 1))
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy
}

/** 单个云格的 alpha（0 或 255）；gx/gy 对 32 格周期取模，保证平铺无缝 */
export function cloudCellAlpha(gx: number, gy: number): number {
  const cells = CLOUD_TEX_SIZE / CLOUD_CELL_PX // 32 格
  const x = ((gx % cells) + cells) % cells
  const y = ((gy % cells) + cells) % cells
  // 低频大块云（每 8 格一个噪声周期），稀疏阈值，贴近原版 2D 云观感
  const p = 4
  const n1 = valueNoise((x / cells) * p, (y / cells) * p, p)
  const n2 = valueNoise((x / cells) * p + 1.7, (y / cells) * p + 0.9, p)
  const v = n1 * 0.78 + n2 * 0.22
  return v > 0.64 ? 255 : 0
}

/**
 * 生成周期性云层 alpha 图（RGBA，CLOUD_TEX_SIZE 平方），
 * 周期平铺无接缝（噪声坐标对周期取模）。返回 Uint8ClampedArray。
 */
export function buildCloudPixels(): Uint8ClampedArray {
  const N = CLOUD_TEX_SIZE
  const cells = N / CLOUD_CELL_PX // 32 格
  const out = new Uint8ClampedArray(N * N * 4)
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const alpha = cloudCellAlpha(cx, cy)
      for (let dy = 0; dy < CLOUD_CELL_PX; dy++) {
        for (let dx = 0; dx < CLOUD_CELL_PX; dx++) {
          const x = cx * CLOUD_CELL_PX + dx
          const y = cy * CLOUD_CELL_PX + dy
          const i = (y * N + x) * 4
          out[i] = 255
          out[i + 1] = 255
          out[i + 2] = 255
          out[i + 3] = alpha
        }
      }
    }
  }
  return out
}

/** 按世界时间返回云层 UV 漂移量（0..1 循环） */
export function cloudDrift(dayTime: number): number {
  const t = Number.isFinite(dayTime) ? dayTime : 0
  return (((t * CLOUD_DRIFT_PER_TICK) % 1) + 1) % 1
}
