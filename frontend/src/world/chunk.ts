// 区块负载解码：网关发送 base64( RLE [id,run] 成对 )。体素索引：(y*16+x)*16+z。
import { CHUNK_SIZE, WORLD_HEIGHT } from './blocks'

export function base64ToU8(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function rleDecode(packed: Uint8Array): Uint8Array {
  let total = 0
  for (let i = 1; i < packed.length; i += 2) total += packed[i]
  const out = new Uint8Array(total)
  let o = 0
  for (let i = 0; i < packed.length; i += 2) {
    out.fill(packed[i], o, o + packed[i + 1])
    o += packed[i + 1]
  }
  return out
}

export const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT

export const voxelIndex = (x: number, y: number, z: number): number => (y * CHUNK_SIZE + x) * CHUNK_SIZE + z

/** 解码 cols 字段为 16*128*16 体素数组；尺寸不符返回 null */
export function decodeChunkPayload(cols: string): Uint8Array | null {
  try {
    const packed = base64ToU8(cols)
    if (packed.length % 2 !== 0) return null
    const data = rleDecode(packed)
    if (data.length !== CHUNK_VOLUME) return null
    return data
  } catch {
    return null
  }
}

export const chunkKey = (cx: number, cz: number): string => `${cx},${cz}`
