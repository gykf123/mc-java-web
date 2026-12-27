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

// ---------------------------------------------------------------------------
// 方块名 → 前端调色板 id（与 frontend/src/world/blocks.ts 的 defs 一一对应）
// 说明：调色板已从 47 种扩到 143 种（id 0..142）。这里按「精确表 → 材质后缀规则 →
// 通配兜底」三级映射，尽量把真实服务器里常见的方块都落到最接近的原版贴图，
// 而不是一律降级成石头/空气。未覆盖的方块仍降级为石头并计数（见 docs/REPLICATION.md）。
// ---------------------------------------------------------------------------

/** 木材类型 → [原木, 木板, 树叶] 的调色板 id（oak 是既有 id 6/8/7） */
const WOOD_IDS: Record<string, [number, number, number]> = {
  oak: [6, 8, 7],
  spruce: [77, 78, 79],
  birch: [80, 81, 82],
  jungle: [83, 84, 85],
  acacia: [86, 87, 88],
  dark_oak: [89, 90, 91],
  cherry: [92, 93, 94],
}

/** 16 色羊毛（白 = 既有 id 46；其余 95..109） */
const WOOL_IDS: Record<string, number> = {
  white: 46, black: 95, blue: 96, brown: 97, cyan: 98, gray: 99, green: 100, light_blue: 101,
  light_gray: 102, lime: 103, magenta: 104, orange: 105, pink: 106, purple: 107, red: 108, yellow: 109,
}

/** 精确名字映射（不含木材/羊毛/植物，那些走规则） */
const EXACT: Record<string, number> = {
  // ---- 既有 0..46 ----
  stone: 1, dirt: 2, grass_block: 3, sand: 4, water: 5, glass: 9, cobblestone: 10, bedrock: 11,
  gravel: 12, coal_ore: 13, iron_ore: 14, snow: 15, snow_block: 15, powder_snow: 15, deepslate: 16,
  tuff: 17, diorite: 18, andesite: 19, granite: 20, copper_ore: 21, lava: 22, sandstone: 23,
  clay: 24, mossy_cobblestone: 25, stone_bricks: 26, ice: 27, obsidian: 28, gold_ore: 29,
  diamond_ore: 30, lapis_ore: 31, redstone_ore: 32, emerald_ore: 33, bricks: 34, bookshelf: 35,
  crafting_table: 36, furnace: 37, smooth_stone: 38, cracked_stone_bricks: 39,
  chiseled_stone_bricks: 40, coarse_dirt: 41, glowstone: 42, netherrack: 43, blackstone: 44,
  calcite: 45,
  // 石材变种（归到对应材质）
  polished_andesite: 19, polished_diorite: 18, polished_granite: 20,
  cut_sandstone: 23, chiseled_sandstone: 23, cut_red_sandstone: 48, chiseled_red_sandstone: 48,
  smooth_red_sandstone: 48, red_sandstone: 48,
  deepslate_bricks: 16, deepslate_tiles: 16, chiseled_deepslate: 16, cracked_deepslate_bricks: 16,
  cracked_deepslate_tiles: 16, cobbled_deepslate: 16, polished_deepslate: 16,
  polished_tuff: 17, tuff_bricks: 17, chiseled_tuff: 17, chiseled_tuff_bricks: 17, tuff_brick: 17,
  polished_blackstone: 44, gilded_blackstone: 44, chiseled_polished_blackstone: 44,
  polished_blackstone_bricks: 44, cracked_polished_blackstone_bricks: 44,
  stone_brick: 26, mossy_stone_brick: 26, mossy_stone_bricks: 26, brick: 34,
  // ---- 新增 47..76 ----
  red_sand: 47, smooth_sandstone: 49, mud: 50, packed_mud: 51, mud_brick: 51,
  basalt: 52, polished_basalt: 52, smooth_basalt: 52,
  soul_sand: 53, soul_soil: 54, end_stone: 55, end_stone_brick: 55,
  purpur_block: 56, purpur_pillar: 56, purpur: 56,
  prismarine: 57, prismarine_bricks: 57, prismarine_brick: 57, dark_prismarine: 57,
  sea_lantern: 58, moss_block: 59, dripstone_block: 60,
  quartz_block: 61, quartz_bricks: 61, chiseled_quartz_block: 61, quartz_pillar: 61, quartz: 61,
  amethyst_block: 62, budding_amethyst: 62, terracotta: 63,
  packed_ice: 64, blue_ice: 65,
  nether_bricks: 66, cracked_nether_bricks: 66, chiseled_nether_bricks: 66, nether_brick: 66,
  red_nether_bricks: 67, red_nether_brick: 67,
  nether_wart_block: 68, hay_block: 69, pumpkin: 70, carved_pumpkin: 70, jack_o_lantern: 70,
  melon: 71, bone_block: 72, barrel: 73, smoker: 74, blast_furnace: 75, crying_obsidian: 76,
  // 箱子没有独立贴图（原版是实体模型），用木桶近似
  chest: 73, trapped_chest: 73, ender_chest: 73,
  // ---- 植物 110..142 ----
  short_grass: 110, grass: 110, tall_grass: 111, fern: 112, large_fern: 112, dead_bush: 113,
  dandelion: 114, poppy: 115, blue_orchid: 116, allium: 117, azure_bluet: 118, red_tulip: 119,
  orange_tulip: 120, white_tulip: 121, pink_tulip: 122, oxeye_daisy: 123, cornflower: 124,
  lily_of_the_valley: 125, wither_rose: 126, torchflower: 127, sunflower: 128, lilac: 129,
  rose_bush: 130, peony: 131, vine: 132, cactus: 133, bamboo: 134, sugar_cane: 135,
  brown_mushroom: 136, red_mushroom: 137, torch: 138, crimson_fungus: 139, warped_fungus: 140,
  seagrass: 141, tall_seagrass: 141, pink_petals: 142,
  // 深层矿石（归到对应矿石）
  deepslate_coal_ore: 13, deepslate_iron_ore: 14, deepslate_copper_ore: 21, deepslate_gold_ore: 29,
  deepslate_diamond_ore: 30, deepslate_lapis_ore: 31, deepslate_redstone_ore: 32, deepslate_emerald_ore: 33,
  // 其它常见方块近似
  nether_gold_ore: 29, nether_quartz_ore: 61, ancient_debris: 16, magma_block: 22,
  bubble_column: 5, dirt_path: 2, grass_path: 2, podzol: 2, mycelium: 2, rooted_dirt: 2,
  farmland: 2, suspicious_sand: 4, suspicious_gravel: 12, frosted_ice: 27, tinted_glass: 9,
  turtle_egg: 15, sea_pickle: 141, ladder: 8, scaffolding: 8, chain: 52, lantern: 138,
  soul_lantern: 138, campfire: 6, soul_campfire: 6, flower_pot: 63, beacon: 58, conduit: 58,
}

/** 明确不渲染（非完整方块且没有合适贴图）：映射为空气，避免空气墙 */
const HIDDEN = /^(air|cave_air|void_air|cobweb|wheat|carrots|potatoes|beetroots|nether_wart|melon_stem|pumpkin_stem|attached_melon_stem|attached_pumpkin_stem|sweet_berry_bush|bamboo_sapling|cave_vines|cave_vines_plant|cave_vines_lit|cave_vines_plant_lit|twisting_vines|twisting_vines_plant|weeping_vines|weeping_vines_plant|hanging_roots|glow_lichen|sculk_vein|small_dripleaf|big_dripleaf|big_dripleaf_stem|spore_blossom|moss_carpet|pale_moss_carpet|leaf_litter|wildflowers|bush|firefly_bush|short_dry_grass|tall_dry_grass|cactus_flower|pitcher_plant|torchflower_crop|kelp|kelp_plant|lily_pad|frogspawn|turtle_egg_cracked|resin_clump)$/

/** 材质后缀：楼梯/台阶/墙/栅栏/门/活板门/告示牌等 → 用对应材质完整方块近似 */
const SHAPE_SUFFIX = /_(stairs|slab|wall|fence|fence_gate|door|trapdoor|sign|hanging_sign)$/

const cache = new Map<string, number>()

export function blockNameToPalette(name: string): number {
  const hit = cache.get(name)
  if (hit !== undefined) return hit
  const id = resolvePalette(name)
  cache.set(name, id)
  return id
}

function resolvePalette(name: string): number {
  if (HIDDEN.test(name)) return BLOCKS.AIR

  // 1) 精确表
  const exact = EXACT[name]
  if (exact !== undefined) return exact

  // 2) 羊毛 / 地毯 / 混凝土（同色）与染色玻璃 / 陶瓦
  const colorMatch = /^(white|black|blue|brown|cyan|gray|green|light_blue|light_gray|lime|magenta|orange|pink|purple|red|yellow)_(wool|carpet|concrete|concrete_powder)$/.exec(name)
  if (colorMatch) return WOOL_IDS[colorMatch[1]]
  if (/_stained_glass(_pane)?$/.test(name)) return 9
  if (/(_terracotta|_glazed_terracotta)$/.test(name)) return 63

  // 3) 木材：原木 / 木板 / 树叶（含 stripped_ 变种与下界菌柄）
  const woodMatch = /^(?:stripped_)?(oak|spruce|birch|jungle|acacia|dark_oak|cherry|mangrove|pale_oak|crimson|warped)_(log|wood|stem|hyphae|planks|leaves)$/.exec(name)
  if (woodMatch) {
    const [, wood, kind] = woodMatch
    const ids = WOOD_IDS[wood] ?? WOOD_IDS.oak
    if (kind === 'planks') return ids[1]
    if (kind === 'leaves') return ids[2]
    return ids[0]
  }
  if (/(_log|_wood|_stem|_hyphae)$/.test(name)) return 6
  if (/_leaves$/.test(name)) return 7
  if (/_planks$/.test(name)) return 8

  // 4) 形状近似：楼梯/台阶/墙/栅栏/门/活板门/告示牌 → 对应材质
  const shape = SHAPE_SUFFIX.exec(name)
  if (shape) {
    const base = name.slice(0, -shape[0].length)
    const baseId = EXACT[base]
    if (baseId !== undefined) return baseId
    if (WOOD_IDS[base]) return WOOD_IDS[base][1]
    const wood = /^(?:stripped_)?(oak|spruce|birch|jungle|acacia|dark_oak|cherry|mangrove|pale_oak|crimson|warped)_/.exec(base)
    if (wood) return (WOOD_IDS[wood[1]] ?? WOOD_IDS.oak)[1]
    if (/brick/.test(base)) return /nether/.test(base) ? 66 : /mud/.test(base) ? 51 : /stone/.test(base) ? 26 : 34
    if (/deepslate/.test(base)) return 16
    if (/tuff/.test(base)) return 17
    if (/blackstone/.test(base)) return 44
    if (/purpur/.test(base)) return 56
    if (/prismarine/.test(base)) return 57
    if (/quartz/.test(base)) return 61
    if (/sandstone/.test(base)) return /red/.test(base) ? 48 : 23
    if (/cobblestone/.test(base)) return 10
    if (/granite/.test(base)) return 20
    if (/diorite/.test(base)) return 18
    if (/andesite/.test(base)) return 19
    if (/copper|cut_copper|exposed_copper|weathered_copper|oxidized_copper/.test(base)) return 21
    if (/stone/.test(base)) return 1
    return 8
  }

  // 5) 通配兜底（按材质族归类，顺序从具体到宽泛）
  if (/water/.test(name)) return BLOCKS.WATER
  if (/lava/.test(name)) return BLOCKS.LAVA
  if (/ice/.test(name)) return 27
  if (/glass/.test(name)) return 9
  if (/sand$/.test(name)) return 4
  if (/sandstone/.test(name)) return 23
  if (/wool|carpet|bed$/.test(name)) return 46
  if (/copper/.test(name)) return 21
  if (/deepslate/.test(name)) return 16
  if (/tuff/.test(name)) return 17
  if (/diorite/.test(name)) return 18
  if (/andesite/.test(name)) return 19
  if (/granite/.test(name)) return 20
  if (/blackstone/.test(name)) return 44
  if (/bricks?$/.test(name)) return 34
  if (/quartz/.test(name)) return 61
  if (/prismarine/.test(name)) return 57
  if (/stone$/.test(name)) return 1
  // 未覆盖方块：不透明方块统一按石头渲染，避免出现「空气墙」影响碰撞判断
  return BLOCKS.STONE
}

export interface BlockRegistryLike {
  blocksByStateId: Record<number, { name: string } | undefined>
  biomes?: Record<number, { name?: string } | undefined>
}

let cachedRegistry: BlockRegistryLike | null = null
let cachedVersion = ''
/** 按版本缓存 stateId → 前端调色板 id，供 block_change 实时更新复用 */
const statePaletteCache = new Map<string, Map<number, number>>()
const nodeRequire = createRequire(import.meta.url)

function getRegistry(version: string): BlockRegistryLike {
  if (cachedRegistry && cachedVersion === version) return cachedRegistry
  // 延迟加载，避免网关启动即加载几十 MB 的 registry
  const registry = nodeRequire('prismarine-registry')(version) as BlockRegistryLike
  cachedRegistry = registry
  cachedVersion = version
  return registry
}

/** 把上游 block_change 的协议 stateId 映射到前端 0..142 调色板 id */
export function stateIdToPalette(stateId: number, version = '1.20.4'): number {
  let cache = statePaletteCache.get(version)
  if (!cache) {
    cache = new Map<number, number>()
    statePaletteCache.set(version, cache)
  }
  const hit = cache.get(stateId)
  if (hit !== undefined) return hit
  const name = getRegistry(version).blocksByStateId[stateId]?.name
  const id = name === undefined ? BLOCKS.STONE : blockNameToPalette(name)
  cache.set(stateId, id)
  return id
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
