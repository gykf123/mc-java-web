// 方块定义与图集纹理索引。ID 与网关离线世界一致（0-15）。

export const CHUNK_SIZE = 16
export const WORLD_HEIGHT = 128

/** 图集瓦片名（顺序即索引） */
export const TILE_NAMES = [
  'stone',
  'dirt',
  'grass_top',
  'grass_side',
  'sand',
  'water',
  'log_side',
  'log_top',
  'leaves',
  'planks',
  'glass',
  'cobblestone',
  'bedrock',
  'gravel',
  'coal_ore',
  'iron_ore',
  'snow',
  'deepslate',
  'tuff',
  'diorite',
  'andesite',
  'granite',
  'copper_ore',
  'lava',
  'sandstone',
  'clay',
  'mossy_cobblestone',
  'stone_bricks',
  'ice',
  'obsidian',
  'gold_ore',
  'diamond_ore',
] as const
export type TileName = (typeof TILE_NAMES)[number]

export const atlasLayout = { cols: 16, rows: 2, tilePx: 16 } as const

export interface BlockDef {
  id: number
  name: string
  label: string
  /** 是否阻挡移动 */
  solid: boolean
  /** 是否完全不透明（用于面剔除与光照遮挡） */
  opaque: boolean
  /** 透明渲染层（水） */
  liquid?: boolean
  /** 透明但属于不透明网格（树叶/玻璃，alphaTest） */
  cutout?: boolean
  top: TileName
  side: TileName
  bottom: TileName
}

const defs: BlockDef[] = [
  { id: 0, name: 'air', label: '空气', solid: false, opaque: false, top: 'stone', side: 'stone', bottom: 'stone' },
  { id: 1, name: 'stone', label: '石头', solid: true, opaque: true, top: 'stone', side: 'stone', bottom: 'stone' },
  { id: 2, name: 'dirt', label: '泥土', solid: true, opaque: true, top: 'dirt', side: 'dirt', bottom: 'dirt' },
  { id: 3, name: 'grass', label: '草方块', solid: true, opaque: true, top: 'grass_top', side: 'grass_side', bottom: 'dirt' },
  { id: 4, name: 'sand', label: '沙子', solid: true, opaque: true, top: 'sand', side: 'sand', bottom: 'sand' },
  { id: 5, name: 'water', label: '水', solid: false, opaque: false, liquid: true, top: 'water', side: 'water', bottom: 'water' },
  { id: 6, name: 'log', label: '原木', solid: true, opaque: true, top: 'log_top', side: 'log_side', bottom: 'log_top' },
  { id: 7, name: 'leaves', label: '树叶', solid: true, opaque: false, cutout: true, top: 'leaves', side: 'leaves', bottom: 'leaves' },
  { id: 8, name: 'planks', label: '木板', solid: true, opaque: true, top: 'planks', side: 'planks', bottom: 'planks' },
  { id: 9, name: 'glass', label: '玻璃', solid: true, opaque: false, cutout: true, top: 'glass', side: 'glass', bottom: 'glass' },
  { id: 10, name: 'cobblestone', label: '圆石', solid: true, opaque: true, top: 'cobblestone', side: 'cobblestone', bottom: 'cobblestone' },
  { id: 11, name: 'bedrock', label: '基岩', solid: true, opaque: true, top: 'bedrock', side: 'bedrock', bottom: 'bedrock' },
  { id: 12, name: 'gravel', label: '沙砾', solid: true, opaque: true, top: 'gravel', side: 'gravel', bottom: 'gravel' },
  { id: 13, name: 'coal_ore', label: '煤矿石', solid: true, opaque: true, top: 'coal_ore', side: 'coal_ore', bottom: 'coal_ore' },
  { id: 14, name: 'iron_ore', label: '铁矿石', solid: true, opaque: true, top: 'iron_ore', side: 'iron_ore', bottom: 'iron_ore' },
  { id: 15, name: 'snow', label: '雪块', solid: true, opaque: true, top: 'snow', side: 'snow', bottom: 'snow' },
  { id: 16, name: 'deepslate', label: '深板岩', solid: true, opaque: true, top: 'deepslate', side: 'deepslate', bottom: 'deepslate' },
  { id: 17, name: 'tuff', label: '凝灰岩', solid: true, opaque: true, top: 'tuff', side: 'tuff', bottom: 'tuff' },
  { id: 18, name: 'diorite', label: '闪长岩', solid: true, opaque: true, top: 'diorite', side: 'diorite', bottom: 'diorite' },
  { id: 19, name: 'andesite', label: '安山岩', solid: true, opaque: true, top: 'andesite', side: 'andesite', bottom: 'andesite' },
  { id: 20, name: 'granite', label: '花岗岩', solid: true, opaque: true, top: 'granite', side: 'granite', bottom: 'granite' },
  { id: 21, name: 'copper_ore', label: '铜矿石', solid: true, opaque: true, top: 'copper_ore', side: 'copper_ore', bottom: 'copper_ore' },
  { id: 22, name: 'lava', label: '熔岩', solid: false, opaque: false, liquid: true, top: 'lava', side: 'lava', bottom: 'lava' },
  { id: 23, name: 'sandstone', label: '砂岩', solid: true, opaque: true, top: 'sandstone', side: 'sandstone', bottom: 'sandstone' },
  { id: 24, name: 'clay', label: '粘土', solid: true, opaque: true, top: 'clay', side: 'clay', bottom: 'clay' },
  { id: 25, name: 'mossy_cobblestone', label: '苔石', solid: true, opaque: true, top: 'mossy_cobblestone', side: 'mossy_cobblestone', bottom: 'mossy_cobblestone' },
  { id: 26, name: 'stone_bricks', label: '石砖', solid: true, opaque: true, top: 'stone_bricks', side: 'stone_bricks', bottom: 'stone_bricks' },
  { id: 27, name: 'ice', label: '冰', solid: true, opaque: false, cutout: true, top: 'ice', side: 'ice', bottom: 'ice' },
  { id: 28, name: 'obsidian', label: '黑曜石', solid: true, opaque: true, top: 'obsidian', side: 'obsidian', bottom: 'obsidian' },
  { id: 29, name: 'gold_ore', label: '金矿石', solid: true, opaque: true, top: 'gold_ore', side: 'gold_ore', bottom: 'gold_ore' },
  { id: 30, name: 'diamond_ore', label: '钻石矿石', solid: true, opaque: true, top: 'diamond_ore', side: 'diamond_ore', bottom: 'diamond_ore' },
]

export const BLOCKS: ReadonlyMap<number, BlockDef> = new Map(defs.map((d) => [d.id, d]))
export const AIR = 0
export const WATER = 5

export function blockDef(id: number): BlockDef {
  return BLOCKS.get(id) ?? BLOCKS.get(0)!
}

export function isSolid(id: number): boolean {
  return blockDef(id).solid
}

export function isOpaque(id: number): boolean {
  return blockDef(id).opaque
}

/**
 * 方块挖掘耗时（秒，空手）。数值参考原版空手挖掘时间，用于客户端挖掘进度与裂纹动画。
 * 注意：真实破坏时机由服务器决定（网关发 block_dig），这里只影响手感表现。
 */
const HARDNESS: Record<number, number> = {
  1: 1.5, // stone
  2: 0.75, // dirt
  3: 0.9, // grass
  4: 0.75, // sand
  6: 2.0, // log
  7: 0.35, // leaves
  8: 2.0, // planks
  9: 0.45, // glass
  10: 2.0, // cobblestone
  11: Infinity, // bedrock
  12: 0.9, // gravel
  13: 3.0, // coal_ore
  14: 3.0, // iron_ore
  15: 0.5, // snow
  16: 3.0, // deepslate
  17: 1.5, // tuff
  18: 1.5, // diorite
  19: 1.5, // andesite
  20: 1.5, // granite
  21: 3.0, // copper_ore
  23: 0.8, // sandstone
  24: 0.6, // clay
  25: 2.0, // mossy_cobblestone
  26: 1.5, // stone_bricks
  27: 0.5, // ice
  28: 50, // obsidian
  29: 3.0, // gold_ore
  30: 3.0, // diamond_ore
}

/** 空手挖掘某方块所需秒数；不可破坏（基岩）返回 Infinity */
export function blockHardness(id: number): number {
  return HARDNESS[id] ?? 1.0
}

/**
 * 挖掘进度 → 裂纹级数（1..9，对应 crack.png 横向 10 格中的第 stage 格；0 表示不显示）。
 * stage0 是全透明格，因此进度为 0 时返回 0。
 */
export function crackStage(progress: number): number {
  if (progress <= 0) return 0
  return Math.min(9, Math.max(1, Math.floor(progress * 10)))
}

/** 透明方块相互之间不剔除面（水-水除外） */
export function shouldCull(selfId: number, neighborId: number): boolean {
  if (selfId === AIR) return true
  const n = blockDef(neighborId)
  if (n.opaque) return true
  if (selfId === neighborId && (selfId === WATER || blockDef(selfId).cutout)) return true
  // 水被其它透明方块（玻璃/树叶）遮住时也剔除
  if (selfId === WATER && neighborId !== WATER && neighborId !== AIR && blockDef(neighborId).cutout) return true
  return false
}
