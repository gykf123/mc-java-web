// 太阳阴影纯逻辑（不依赖 three / DOM，便于单测）。
// 实现：正交相机沿太阳方向渲染深度图，方块材质片元按阴影矩阵比较深度（3×3 PCF）。
export const SHADOW_SIZE = 1024
export const SHADOW_EXTENT = 44
export const SHADOW_DISTANCE = 120
export const SHADOW_STRENGTH = 0.85
// 深度比较偏移（[0,1] 深度空间；正交相机 far-near=300 格 → 0.0005 ≈ 0.15 格）
export const SHADOW_BIAS = 0.0005
// 太阳方向变化阈值（L1 距离，约 0.25°）：一天 20 分钟，约每 2 秒重渲染一次阴影图
export const SUN_EPS = 0.004

/** 阴影强度 = 太阳可见度 × 太阳高度淡出 × 基准强度；贴地/地平线下为 0 */
export function shadowStrength(sunAlpha: number, sunY: number): number {
  const a = Math.max(0, Math.min(1, sunAlpha))
  const h = Math.max(0, Math.min(1, sunY / 0.18))
  return a * h * SHADOW_STRENGTH
}

/** 阴影相机中心按 2 格量化：玩家小幅移动不触发阴影重渲染 */
export function shadowCenter(x: number, y: number, z: number): { x: number; y: number; z: number } {
  return { x: Math.round(x / 2) * 2, y: Math.round(y / 2) * 2, z: Math.round(z / 2) * 2 }
}

/** 是否需要重渲染阴影深度图：区块/实体变化（dirty）、首次、太阳方向变化、中心移动 */
export function needsShadowUpdate(
  dirty: boolean,
  lastSun: readonly [number, number, number] | null,
  sun: readonly [number, number, number],
  lastCenter: { x: number; y: number; z: number },
  center: { x: number; y: number; z: number },
  eps = SUN_EPS,
): boolean {
  if (dirty || !lastSun) return true
  const d = Math.abs(sun[0] - lastSun[0]) + Math.abs(sun[1] - lastSun[1]) + Math.abs(sun[2] - lastSun[2])
  if (d > eps) return true
  return center.x !== lastCenter.x || center.y !== lastCenter.y || center.z !== lastCenter.z
}

/** 深度比较：片元深度 fragZ 比阴影图深度 mapDepth 更远（超出 bias）则被遮挡，返回 0；否则受光返回 1 */
export function shadowVisible(fragZ: number, mapDepth: number, bias = SHADOW_BIAS): number {
  return fragZ - bias <= mapDepth ? 1 : 0
}
