// 图集 UV 计算（不依赖 three，可在 Web Worker 中复用）
import { TILE_NAMES, atlasLayout, type TileName } from '../world/blocks'

export const ATLAS_TILE_PX = atlasLayout.tilePx
export const ATLAS_COLS = atlasLayout.cols
export const ATLAS_ROWS = atlasLayout.rows

export function tileIndex(name: TileName): number {
  return TILE_NAMES.indexOf(name)
}

/** 图集 UV：返回 [u0, v0, u1, v1]。DataTexture 未翻转（flipY=false），
 * 数据第 0 行对应 v=0，故行号越大 v 越大；贴图顶部为 v1。 */
export function tileUV(name: TileName): [number, number, number, number] {
  const i = tileIndex(name)
  const col = i % ATLAS_COLS
  const row = Math.floor(i / ATLAS_COLS)
  const eps = 0.0002
  const u0 = (col + eps) / ATLAS_COLS
  const u1 = (col + 1 - eps) / ATLAS_COLS
  const v0 = (row + eps) / ATLAS_ROWS
  const v1 = (row + 1 - eps) / ATLAS_ROWS
  return [u0, v0, u1, v1]
}
