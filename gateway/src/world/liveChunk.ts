// 真实服务器区块 → 前端体素格式的转换。
// 前端只用 0..46 的调色板 ID（与离线演示模式一致），因此这里把 MC 的 block state
// 映射到最接近的调色板项；未覆盖的方块降级为石头/空气，并在 docs/REPLICATION.md 记录。
import { createRequire } from 'node:module'
import { BLOCKS, CHUNK_SIZE } from './blocks.js'

/** prismarine-chunk 的 ChunkColumn 最小接口（只用到这几个方法） */
export interface ChunkLike {
  load(data: Buffer): void
  getBlockStateId(pos: { x: number; y: number; z: number }): number
  getBiome?(pos: { x: number; y: number; z: number }): number
  sections?: unknown[]
}

/** block name → 调色板 ID。按名字前缀匹配，覆盖常见方块。 */
const NAME_TO_ID: Array<[RegExp, number]> = [
  [/^(air|cave_air|void_air)$/, BLOCKS.AIR],
  // 植物/装饰：非固体，暂不渲染（映射为空气，避免出现空气墙）
  [/^(short_grass|tall_grass|fern|large_fern|dead_bush|dandelion|poppy|blue_orchid|allium|azure_bluet|red_tulip|orange_tulip|white_tulip|pink_tulip|oxeye_daisy|cornflower|lily_of_the_valley|wither_rose|torchflower|pink_petals|sunflower|lilac|rose_bush|peony|glow_lichen|vine|hanging_roots|seagrass|tall_seagrass|kelp|kelp_plant|sugar_cane|bamboo|bamboo_sapling|sweet_berry_bush|cactus|brown_mushroom|red_mushroom|crimson_fungus|warped_fungus|wheat|carrots|potatoes|beetroots|melon_stem|pumpkin_stem|attached_melon_stem|attached_pumpkin_stem|nether_sprouts|weeping_vines|twisting_vines|small_dripleaf|big_dripleaf|spore_blossom|moss_carpet|pale_moss_carpet|leaf_litter|wildflowers|bush|firefly_bush|short_dry_grass|tall_dry_grass|cactus_flower|pitcher_plant|torchflower_crop)$/, BLOCKS.AIR],
  [/water/, BLOCKS.WATER],
  [/^lava$/, BLOCKS.LAVA],
  [/^(magma_block)$/, BLOCKS.LAVA],
  [/^(bubble_column)$/, BLOCKS.WATER],
  [/^(cobweb)$/, BLOCKS.AIR],
  [/(_fence|_fence_gate|_door|_trapdoor|_sign|_wall|_stairs|_slab)$/, BLOCKS.PLANKS],
  [/^(bedrock)$/, BLOCKS.BEDROCK],
  [/^(grass_block)$/, BLOCKS.GRASS],
  [/^(coarse_dirt)$/, BLOCKS.COARSE_DIRT],
  [/^(dirt|rooted_dirt|podzol|mycelium|farmland|dirt_path)$/, BLOCKS.DIRT],
  [/^(sand|red_sand|suspicious_sand)$/, BLOCKS.SAND],
  [/^(sandstone|smooth_sandstone|cut_sandstone|chiseled_sandstone|red_sandstone|smooth_red_sandstone|cut_red_sandstone|chiseled_red_sandstone)$/, BLOCKS.SANDSTONE],
  [/^(gravel)$/, BLOCKS.GRAVEL],
  [/^(snow|snow_block|powder_snow)$/, BLOCKS.SNOW],
  [/^(glass|glass_pane|tinted_glass)$/, BLOCKS.GLASS],
  [/^(ice|packed_ice|blue_ice|frosted_ice)$/, BLOCKS.ICE],
  [/^(clay)$/, BLOCKS.CLAY],
  [/^(obsidian|crying_obsidian)$/, BLOCKS.OBSIDIAN],
  [/^(mossy_cobblestone)$/, BLOCKS.MOSSY_COBBLESTONE],
  [/^(cobblestone)$/, BLOCKS.COBBLESTONE],
  [/^(stone_bricks|mossy_stone_bricks)$/, BLOCKS.STONE_BRICKS],
  [/^(cracked_stone_bricks)$/, BLOCKS.CRACKED_STONE_BRICKS],
  [/^(chiseled_stone_bricks)$/, BLOCKS.CHISELED_STONE_BRICKS],
  [/^(smooth_stone)$/, BLOCKS.SMOOTH_STONE],
  [/^(bricks)$/, BLOCKS.BRICKS],
  [/^(bookshelf)$/, BLOCKS.BOOKSHELF],
  [/^(crafting_table)$/, BLOCKS.CRAFTING_TABLE],
  [/^(furnace)$/, BLOCKS.FURNACE],
  [/^(glowstone)$/, BLOCKS.GLOWSTONE],
  [/^(netherrack)$/, BLOCKS.NETHERRACK],
  [/^(blackstone|gilded_blackstone|polished_blackstone)$/, BLOCKS.BLACKSTONE],
  [/^(calcite)$/, BLOCKS.CALCITE],
  [/(_wool)$/, BLOCKS.WHITE_WOOL],
  [/^(deepslate_coal_ore)$/, BLOCKS.COAL_ORE],
  [/^(deepslate_iron_ore)$/, BLOCKS.IRON_ORE],
  [/^(deepslate_copper_ore)$/, BLOCKS.COPPER_ORE],
  [/^(deepslate_gold_ore)$/, BLOCKS.GOLD_ORE],
  [/^(deepslate_diamond_ore)$/, BLOCKS.DIAMOND_ORE],
  [/^(deepslate_lapis_ore)$/, BLOCKS.LAPIS_ORE],
  [/^(deepslate_redstone_ore)$/, BLOCKS.REDSTONE_ORE],
  [/^(deepslate_emerald_ore)$/, BLOCKS.EMERALD_ORE],
  [/^(coal_ore)$/, BLOCKS.COAL_ORE],
  [/^(iron_ore)$/, BLOCKS.IRON_ORE],
  [/^(copper_ore)$/, BLOCKS.COPPER_ORE],
  [/^(gold_ore)$/, BLOCKS.GOLD_ORE],
  [/^(diamond_ore)$/, BLOCKS.DIAMOND_ORE],
  [/^(lapis_ore)$/, BLOCKS.LAPIS_ORE],
  [/^(redstone_ore)$/, BLOCKS.REDSTONE_ORE],
  [/^(emerald_ore)$/, BLOCKS.EMERALD_ORE],
  [/^(deepslate|cobbled_deepslate|polished_deepslate|deepslate_bricks|deepslate_tiles|chiseled_deepslate|cracked_deepslate_bricks|cracked_deepslate_tiles)$/, BLOCKS.DEEPSLATE],
  [/^(tuff|polished_tuff|tuff_bricks|chiseled_tuff|chiseled_tuff_bricks)$/, BLOCKS.TUFF],
  [/^(diorite|polished_diorite)$/, BLOCKS.DIORITE],
  [/^(andesite|polished_andesite)$/, BLOCKS.ANDESITE],
  [/^(granite|polished_granite)$/, BLOCKS.GRANITE],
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
  biomes?: Record<number, { name?: string } | undefined>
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

/**
 * 取每个 16 格高 section 中心点的 biome 名（section 级精度，用于 F3 调试面板核对）。
 * 1.18+ 的 biome 是 4x4x4 网格，这里只取中心采样，不下发整张 biome 网格。
 * 解码失败或 chunk 不支持 getBiome 时返回空数组（前端显示「未知」）。
 */
export function chunkBiomes(chunk: ChunkLike, minY: number, worldHeight: number, version = '1.20.4'): string[] {
  if (typeof chunk.getBiome !== 'function') return []
  const registry = getRegistry(version)
  const sections = Math.floor(worldHeight / 16)
  const out: string[] = []
  const pos = { x: 8, y: 0, z: 8 }
  for (let i = 0; i < sections; i++) {
    pos.y = minY + i * 16 + 8
    let name = 'unknown'
    try {
      const id = chunk.getBiome(pos)
      name = registry.biomes?.[id]?.name ?? `biome#${id}`
    } catch {
      name = 'unknown'
    }
    out.push(name)
  }
  return out
}
