// 真实服务器区块 → 前端体素格式的转换。
// 前端只用 0..15 的调色板 ID（与离线演示模式一致），因此这里把 MC 的 block state
// 映射到最接近的调色板项；未覆盖的方块降级为石头/空气，并在 docs/REPLICATION.md 记录。
import { createRequire } from 'node:module'
import { BLOCKS, CHUNK_SIZE } from './blocks.js'

/** prismarine-chunk 的 ChunkColumn 最小接口（只用到这几个方法） */
export interface ChunkLike {
  load(data: Buffer): void
  getBlockStateId(pos: { x: number; y: number; z: number }): number
  sections?: unknown[]
}

/** block name → 调色板 ID。按名字前缀匹配，覆盖常见方块。 */
const NAME_TO_ID: Array<[RegExp, number]> = [
  [/^(air|cave_air|void_air)$/, BLOCKS.AIR],
  [/water/, BLOCKS.WATER],
  [/^(bedrock)$/, BLOCKS.BEDROCK],
  [/^(grass_block)$/, BLOCKS.GRASS],
  [/^(dirt|coarse_dirt|rooted_dirt|podzol|mycelium|farmland|dirt_path)$/, BLOCKS.DIRT],
  [/^(sand|red_sand|sandstone|suspicious_sand)$/, BLOCKS.SAND],
  [/^(gravel)$/, BLOCKS.GRAVEL],
  [/^(snow|snow_block|powder_snow)$/, BLOCKS.SNOW],
  [/^(glass|glass_pane|tinted_glass)$/, BLOCKS.GLASS],
  [/^(cobblestone|mossy_cobblestone)$/, BLOCKS.COBBLESTONE],
  [/^(coal_ore|deepslate_coal_ore)$/, BLOCKS.COAL_ORE],
  [/^(iron_ore|deepslate_iron_ore)$/, BLOCKS.IRON_ORE],
  [/(_log|_wood|_stem|_hyphae)$/, BLOCKS.LOG],
  [/(_leaves)$/, BLOCKS.LEAVES],
  [/(_planks)$/, BLOCKS.PLANKS],
  [/stone/, BLOCKS.STONE],
]

export function blockNameToPalette(name: string): number {
  for (const [re, id] of NAME_TO_ID) if (re.test(name)) return id
  // 未知方块：不透明方块统一按石头渲染，避免出现「空气墙」影响碰撞判断
  return BLOCKS.STONE
}

export interface BlockRegistryLike {
  blocksByStateId: Record<number, { name: string } | undefined>
}

let cachedRegistry: BlockRegistryLike | null = null
let cachedVersion = ''
const nodeRequire = createRequire(import.meta.url)

function getRegistry(version: string): BlockRegistryLike {
  if (cachedRegistry && cachedVersion === version) return cachedRegistry
  // 延迟加载，避免网关启动即加载几十 MB 的 registry
  const registry = nodeRequire('prismarine-registry')(version) as BlockRegistryLike
  cachedRegistry = registry
  cachedVersion = version
  return registry
}

/** 把一列区块（含 384 高度）拍平成 y-major 的 Uint8Array 调色板体素 */
export function blocksToVoxels(chunk: ChunkLike, minY: number, worldHeight: number, version = '1.20.4'): Uint8Array {
  const registry = getRegistry(version)
  const out = new Uint8Array(CHUNK_SIZE * worldHeight * CHUNK_SIZE)
  const pos = { x: 0, y: 0, z: 0 }
  // stateId → 调色板 ID 缓存，避免每格重复正则匹配（26644 个 state 但实际命中少）
  const stateCache = new Map<number, number>()
  for (let y = minY; y < minY + worldHeight; y++) {
    const yBase = (y - minY) * CHUNK_SIZE * CHUNK_SIZE
    for (let x = 0; x < CHUNK_SIZE; x++) {
      for (let z = 0; z < CHUNK_SIZE; z++) {
        pos.x = x; pos.y = y; pos.z = z
        const stateId = chunk.getBlockStateId(pos)
        if (stateId === 0) continue
        let id = stateCache.get(stateId)
        if (id === undefined) {
          const name = registry.blocksByStateId[stateId]?.name ?? 'stone'
          id = blockNameToPalette(name)
          stateCache.set(stateId, id)
        }
        out[yBase + x * CHUNK_SIZE + z] = id
      }
    }
  }
  return out
}
