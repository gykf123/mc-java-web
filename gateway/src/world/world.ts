// 离线演示世界：区块存储、方块读写、RLE 打包。所有会话共享同一世界实例（多人可见彼此改动）。
import { CHUNK_SIZE, WORLD_HEIGHT } from './blocks.js'
import { TerrainGenerator } from './generator.js'

export const chunkKey = (cx: number, cz: number): string => `${cx},${cz}`

/** 体素索引：y 主序，x 次之，z 最内 */
export const voxelIndex = (x: number, y: number, z: number): number => (y * CHUNK_SIZE + x) * CHUNK_SIZE + z

/** RLE 压缩：成对 [blockId, runLength]，runLength ∈ [1,255]。返回 Uint8Array。 */
export function rleEncode(data: Uint8Array): Uint8Array {
  const out: number[] = []
  let i = 0
  while (i < data.length) {
    const v = data[i]
    let run = 1
    while (i + run < data.length && data[i + run] === v && run < 255) run++
    out.push(v, run)
    i += run
  }
  return Uint8Array.from(out)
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

export function u8ToBase64(u8: Uint8Array): string {
  return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64')
}

export function base64ToU8(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'))
}

export class World {
  readonly gen: TerrainGenerator
  private chunks = new Map<string, Uint8Array>()
  private dirty = new Set<string>()

  constructor(seed: number) {
    this.gen = new TerrainGenerator({ seed })
  }

  /** 按需生成（或返回缓存）区块 */
  ensureChunk(cx: number, cz: number): Uint8Array {
    const k = chunkKey(cx, cz)
    let c = this.chunks.get(k)
    if (!c) {
      c = this.gen.generateChunk(cx, cz)
      this.chunks.set(k, c)
    }
    return c
  }

  hasChunk(cx: number, cz: number): boolean {
    return this.chunks.has(chunkKey(cx, cz))
  }

  loadedChunkCount(): number {
    return this.chunks.size
  }

  getBlock(wx: number, wy: number, wz: number): number {
    if (wy < 0 || wy >= WORLD_HEIGHT) return 0
    const cx = Math.floor(wx / CHUNK_SIZE), cz = Math.floor(wz / CHUNK_SIZE)
    const c = this.ensureChunk(cx, cz)
    return c[voxelIndex(wx - cx * CHUNK_SIZE, wy, wz - cz * CHUNK_SIZE)]
  }

  setBlock(wx: number, wy: number, wz: number, id: number): boolean {
    if (wy < 0 || wy >= WORLD_HEIGHT) return false
    const cx = Math.floor(wx / CHUNK_SIZE), cz = Math.floor(wz / CHUNK_SIZE)
    const c = this.ensureChunk(cx, cz)
    const idx = voxelIndex(wx - cx * CHUNK_SIZE, wy, wz - cz * CHUNK_SIZE)
    if (c[idx] === id) return false
    c[idx] = id
    this.dirty.add(chunkKey(cx, cz))
    return true
  }

  /** 取出某区块的 RLE+base64 负载；如果区块不存在会先生成 */
  serializeChunk(cx: number, cz: number): string {
    const c = this.ensureChunk(cx, cz)
    this.dirty.delete(chunkKey(cx, cz))
    return u8ToBase64(rleEncode(c))
  }

  isDirty(cx: number, cz: number): boolean {
    return this.dirty.has(chunkKey(cx, cz))
  }

  /** 离线演示世界：每个 16 格高 section 固定为 plains（与 F3 面板协议一致） */
  biomes(_cx: number, _cz: number): string[] {
    return Array.from({ length: Math.floor(WORLD_HEIGHT / 16) }, () => 'plains')
  }

  /** 卸载远离玩家且改动的区块（释放内存；离线演示小世界，仅用于防止无界增长） */
  unloadFar(centerCx: number, centerCz: number, keepRadius: number): number {
    let n = 0
    for (const k of [...this.chunks.keys()]) {
      const [cx, cz] = k.split(',').map(Number)
      if (Math.max(Math.abs(cx - centerCx), Math.abs(cz - centerCz)) > keepRadius) {
        this.chunks.delete(k)
        this.dirty.delete(k)
        n++
      }
    }
    return n
  }
}
