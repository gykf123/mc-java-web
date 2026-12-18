// 确定性程序化地形：同一 seed 在任何机器上生成完全一致的世界（便于单测与重连）。
import { BLOCKS, CHUNK_SIZE, SEA_LEVEL, WORLD_HEIGHT } from './blocks.js'

export interface GeneratorOptions {
  seed: number
}

function hash2(x: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(seed, 2246822519)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t)
}

function valueNoise(x: number, z: number, seed: number): number {
  const x0 = Math.floor(x), z0 = Math.floor(z)
  const fx = smooth(x - x0), fz = smooth(z - z0)
  const a = hash2(x0, z0, seed), b = hash2(x0 + 1, z0, seed)
  const c = hash2(x0, z0 + 1, seed), d = hash2(x0 + 1, z0 + 1, seed)
  return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz
}

function fbm(x: number, z: number, seed: number, octaves = 4): number {
  let amp = 1, freq = 1, sum = 0, norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * freq, z * freq, seed + i * 7919) * amp
    norm += amp
    amp *= 0.5
    freq *= 2
  }
  return sum / norm
}

export class TerrainGenerator {
  readonly seed: number

  constructor(opts: GeneratorOptions) {
    this.seed = opts.seed | 0
  }

  /** 列高度（地表最高实心方块的 y） */
  columnHeight(wx: number, wz: number): number {
    const base = fbm(wx / 96, wz / 96, this.seed, 4)
    const detail = fbm(wx / 23, wz / 23, this.seed ^ 0x9e3779b9, 2)
    const mountains = Math.pow(fbm(wx / 240, wz / 240, this.seed ^ 0x51ed270b, 3), 3)
    // 以海平面为基准居中，约 1/4 的列低于海平面形成湖泊与海面
    const h = SEA_LEVEL + 3 + (base - 0.5) * 36 + (detail - 0.5) * 8 + mountains * 20
    return Math.max(4, Math.min(WORLD_HEIGHT - 20, Math.floor(h)))
  }

  /**
   * 单列生成（自下而上写入 out）。
   * wx/wz 是世界坐标（用于地形噪声与确定性），localX/localZ 是写入 out 的列下标，
   * 二者必须分开：直接把世界坐标当数组下标会在负坐标区块上越界、静默写坏地形。
   */
  fillColumn(
    wx: number, wz: number, out: Uint8Array, strideX: number, strideZ: number,
    yOffset = 0, localX = 0, localZ = 0,
  ): void {
    const height = this.columnHeight(wx, wz)
    const beach = height <= SEA_LEVEL + 1
    const snowy = height > SEA_LEVEL + 26
    for (let y = 0; y < WORLD_HEIGHT; y++) {
      let id: number = BLOCKS.AIR
      if (y === 0) id = BLOCKS.BEDROCK
      else if (y < height - 4) id = hash2(wx * 31 + y, wz * 17 - y, this.seed) > 0.97 ? BLOCKS.COAL_ORE : BLOCKS.STONE
      else if (y < height) id = beach ? BLOCKS.SAND : BLOCKS.DIRT
      else if (y === height) id = snowy ? BLOCKS.SNOW : beach ? BLOCKS.SAND : BLOCKS.GRASS
      else if (y <= SEA_LEVEL) id = BLOCKS.WATER
      out[(y - yOffset) * strideX * strideZ + localX * strideZ + localZ] = id
    }
    // 树：稀疏、确定性地表点缀
    if (!beach && !snowy && height + 6 < WORLD_HEIGHT) {
      const r = hash2(wx, wz, this.seed ^ 0x1b873593)
      if (r > 0.995) this.writeTree(wx, wz, height + 1, out, strideX, strideZ, yOffset, localX, localZ)
    }
  }

  private writeTree(
    wx: number, wz: number, baseY: number, out: Uint8Array,
    strideX: number, strideZ: number, yOffset: number, localX: number, localZ: number,
  ): void {
    // 树冠允许跨区块边界，越界部分直接丢弃（区块外由邻块自行生成，视觉上可接受）
    const put = (lx: number, y: number, lz: number, id: number) => {
      if (lx < 0 || lx >= strideX || lz < 0 || lz >= strideZ) return
      const i = (y - yOffset) * strideX * strideZ + lx * strideZ + lz
      if (i >= 0 && i < out.length) out[i] = id
    }
    const trunk = 4 + (hash2(wx, wz, this.seed ^ 0x2) > 0.5 ? 1 : 0)
    for (let i = 0; i < trunk; i++) put(localX, baseY + i, localZ, BLOCKS.LOG)
    const top = baseY + trunk
    for (let dy = -2; dy <= 1; dy++) {
      const r = dy <= -1 ? 2 : 1
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.abs(dx) === r && Math.abs(dz) === r && hash2(wx + dx, wz + dz, this.seed ^ dy) > 0.35) continue
          put(localX + dx, top + dy, localZ + dz, BLOCKS.LEAVES)
        }
      }
    }
  }

  /** 生成整块（16 x WORLD_HEIGHT x 16）体素，索引 (y*16 + x)*16 + z */
  generateChunk(cx: number, cz: number): Uint8Array {
    const data = new Uint8Array(CHUNK_SIZE * WORLD_HEIGHT * CHUNK_SIZE)
    for (let x = 0; x < CHUNK_SIZE; x++) {
      for (let z = 0; z < CHUNK_SIZE; z++) {
        this.fillColumn(cx * CHUNK_SIZE + x, cz * CHUNK_SIZE + z, data, CHUNK_SIZE, CHUNK_SIZE, 0, x, z)
      }
    }
    return data
  }
}

/** 出生点：地表高度 + 1，保证不卡在方块里；优先选陆地上方 */
export function spawnPoint(gen: TerrainGenerator): { x: number; y: number; z: number } {
  // 从原点向外螺旋搜索一块高于海平面的地，找不到就退回原点
  let best: { x: number; z: number } | null = null
  for (let r = 0; r <= 96 && !best; r += 4) {
    for (let dx = -r; dx <= r && !best; dx += 4) {
      for (let dz = -r; dz <= r && !best; dz += 4) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue
        const h = gen.columnHeight(8 + dx, 8 + dz)
        if (h > SEA_LEVEL + 1 && h + 6 < WORLD_HEIGHT) best = { x: 8 + dx, z: 8 + dz }
      }
    }
  }
  const x = best?.x ?? 8
  const z = best?.z ?? 8
  return { x: x + 0.5, y: gen.columnHeight(x, z) + 1.62, z: z + 0.5 }
}
