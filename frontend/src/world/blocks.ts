// 方块定义与图集纹理索引。ID 与网关共享（0..46）。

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
  'lapis_ore',
  'redstone_ore',
  'emerald_ore',
  'bricks',
  'bookshelf',
  'crafting_table_top',
  'crafting_table_side',
  'furnace_top',
  'furnace_side',
  'smooth_stone',
  'cracked_stone_bricks',
  'chiseled_stone_bricks',
  'coarse_dirt',
  'glowstone',
  'netherrack',
  'blackstone',
  'calcite',
  'white_wool',
  'spruce_log_side',
  'spruce_log_top',
  'spruce_planks',
  'spruce_leaves',
  'birch_log_side',
  'birch_log_top',
  'birch_planks',
  'birch_leaves',
  'jungle_log_side',
  'jungle_log_top',
  'jungle_planks',
  'jungle_leaves',
  'acacia_log_side',
  'acacia_log_top',
  'acacia_planks',
  'acacia_leaves',
  'dark_oak_log_side',
  'dark_oak_log_top',
  'dark_oak_planks',
  'dark_oak_leaves',
  'cherry_log_side',
  'cherry_log_top',
  'cherry_planks',
  'cherry_leaves',
  'red_sand',
  'red_sandstone',
  'smooth_sandstone',
  'mud',
  'packed_mud',
  'basalt_side',
  'basalt_top',
  'soul_sand',
  'soul_soil',
  'end_stone',
  'purpur_block',
  'prismarine',
  'sea_lantern',
  'moss_block',
  'dripstone_block',
  'quartz_block',
  'amethyst_block',
  'terracotta',
  'packed_ice',
  'blue_ice',
  'nether_bricks',
  'red_nether_bricks',
  'nether_wart_block',
  'hay_block_side',
  'hay_block_top',
  'pumpkin_side',
  'pumpkin_top',
  'melon_side',
  'melon_top',
  'bone_block_side',
  'bone_block_top',
  'barrel_side',
  'barrel_top',
  'smoker_front',
  'smoker_side',
  'smoker_top',
  'blast_furnace_front',
  'blast_furnace_side',
  'blast_furnace_top',
  'crying_obsidian',
  'black_wool',
  'blue_wool',
  'brown_wool',
  'cyan_wool',
  'gray_wool',
  'green_wool',
  'light_blue_wool',
  'light_gray_wool',
  'lime_wool',
  'magenta_wool',
  'orange_wool',
  'pink_wool',
  'purple_wool',
  'red_wool',
  'yellow_wool',
  'short_grass',
  'tall_grass',
  'fern',
  'dead_bush',
  'dandelion',
  'poppy',
  'blue_orchid',
  'allium',
  'azure_bluet',
  'red_tulip',
  'orange_tulip',
  'white_tulip',
  'pink_tulip',
  'oxeye_daisy',
  'cornflower',
  'lily_of_the_valley',
  'wither_rose',
  'torchflower',
  'sunflower',
  'lilac',
  'rose_bush',
  'peony',
  'vine',
  'cactus_side',
  'cactus_top',
  'bamboo',
  'sugar_cane',
  'brown_mushroom',
  'red_mushroom',
  'torch',
  'crimson_fungus',
  'warped_fungus',
  'seagrass',
  'pink_petals',
] as const
export type TileName = (typeof TILE_NAMES)[number]

export const atlasLayout = { cols: 16, rows: 11, tilePx: 16 } as const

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
  /** 十字交叉模型（植物/花/火把等，非完整方块） */
  cross?: boolean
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
  { id: 31, name: 'lapis_ore', label: '青金石矿石', solid: true, opaque: true, top: 'lapis_ore', side: 'lapis_ore', bottom: 'lapis_ore' },
  { id: 32, name: 'redstone_ore', label: '红石矿石', solid: true, opaque: true, top: 'redstone_ore', side: 'redstone_ore', bottom: 'redstone_ore' },
  { id: 33, name: 'emerald_ore', label: '绿宝石矿石', solid: true, opaque: true, top: 'emerald_ore', side: 'emerald_ore', bottom: 'emerald_ore' },
  { id: 34, name: 'bricks', label: '红砖块', solid: true, opaque: true, top: 'bricks', side: 'bricks', bottom: 'bricks' },
  { id: 35, name: 'bookshelf', label: '书架', solid: true, opaque: true, top: 'planks', side: 'bookshelf', bottom: 'planks' },
  { id: 36, name: 'crafting_table', label: '工作台', solid: true, opaque: true, top: 'crafting_table_top', side: 'crafting_table_side', bottom: 'planks' },
  { id: 37, name: 'furnace', label: '熔炉', solid: true, opaque: true, top: 'furnace_top', side: 'furnace_side', bottom: 'smooth_stone' },
  { id: 38, name: 'smooth_stone', label: '平滑石头', solid: true, opaque: true, top: 'smooth_stone', side: 'smooth_stone', bottom: 'smooth_stone' },
  { id: 39, name: 'cracked_stone_bricks', label: '裂纹石砖', solid: true, opaque: true, top: 'cracked_stone_bricks', side: 'cracked_stone_bricks', bottom: 'cracked_stone_bricks' },
  { id: 40, name: 'chiseled_stone_bricks', label: '雕纹石砖', solid: true, opaque: true, top: 'chiseled_stone_bricks', side: 'chiseled_stone_bricks', bottom: 'chiseled_stone_bricks' },
  { id: 41, name: 'coarse_dirt', label: '粗泥', solid: true, opaque: true, top: 'coarse_dirt', side: 'coarse_dirt', bottom: 'coarse_dirt' },
  { id: 42, name: 'glowstone', label: '萤石', solid: true, opaque: true, top: 'glowstone', side: 'glowstone', bottom: 'glowstone' },
  { id: 43, name: 'netherrack', label: '下界岩', solid: true, opaque: true, top: 'netherrack', side: 'netherrack', bottom: 'netherrack' },
  { id: 44, name: 'blackstone', label: '黑石', solid: true, opaque: true, top: 'blackstone', side: 'blackstone', bottom: 'blackstone' },
  { id: 45, name: 'calcite', label: '方解石', solid: true, opaque: true, top: 'calcite', side: 'calcite', bottom: 'calcite' },
  { id: 46, name: 'white_wool', label: '白色羊毛', solid: true, opaque: true, top: 'white_wool', side: 'white_wool', bottom: 'white_wool' },
  { id: 47, name: 'red_sand', label: '红沙', solid: true, opaque: true, top: 'red_sand', side: 'red_sand', bottom: 'red_sand' },
  { id: 48, name: 'red_sandstone', label: '红砂岩', solid: true, opaque: true, top: 'red_sandstone', side: 'red_sandstone', bottom: 'red_sandstone' },
  { id: 49, name: 'smooth_sandstone', label: '平滑砂岩', solid: true, opaque: true, top: 'smooth_sandstone', side: 'smooth_sandstone', bottom: 'smooth_sandstone' },
  { id: 50, name: 'mud', label: '泥巴', solid: true, opaque: true, top: 'mud', side: 'mud', bottom: 'mud' },
  { id: 51, name: 'packed_mud', label: '泥砖', solid: true, opaque: true, top: 'packed_mud', side: 'packed_mud', bottom: 'packed_mud' },
  { id: 52, name: 'basalt', label: '玄武岩', solid: true, opaque: true, top: 'basalt_top', side: 'basalt_side', bottom: 'basalt_top' },
  { id: 53, name: 'soul_sand', label: '灵魂沙', solid: true, opaque: true, top: 'soul_sand', side: 'soul_sand', bottom: 'soul_sand' },
  { id: 54, name: 'soul_soil', label: '灵魂土', solid: true, opaque: true, top: 'soul_soil', side: 'soul_soil', bottom: 'soul_soil' },
  { id: 55, name: 'end_stone', label: '末地石', solid: true, opaque: true, top: 'end_stone', side: 'end_stone', bottom: 'end_stone' },
  { id: 56, name: 'purpur_block', label: '紫珀块', solid: true, opaque: true, top: 'purpur_block', side: 'purpur_block', bottom: 'purpur_block' },
  { id: 57, name: 'prismarine', label: '海晶石', solid: true, opaque: true, top: 'prismarine', side: 'prismarine', bottom: 'prismarine' },
  { id: 58, name: 'sea_lantern', label: '海晶灯', solid: true, opaque: true, top: 'sea_lantern', side: 'sea_lantern', bottom: 'sea_lantern' },
  { id: 59, name: 'moss_block', label: '苔藓块', solid: true, opaque: true, top: 'moss_block', side: 'moss_block', bottom: 'moss_block' },
  { id: 60, name: 'dripstone_block', label: '滴水石块', solid: true, opaque: true, top: 'dripstone_block', side: 'dripstone_block', bottom: 'dripstone_block' },
  { id: 61, name: 'quartz_block', label: '石英块', solid: true, opaque: true, top: 'quartz_block', side: 'quartz_block', bottom: 'quartz_block' },
  { id: 62, name: 'amethyst_block', label: '紫水晶块', solid: true, opaque: true, top: 'amethyst_block', side: 'amethyst_block', bottom: 'amethyst_block' },
  { id: 63, name: 'terracotta', label: '陶瓦', solid: true, opaque: true, top: 'terracotta', side: 'terracotta', bottom: 'terracotta' },
  { id: 64, name: 'packed_ice', label: '浮冰', solid: true, opaque: true, top: 'packed_ice', side: 'packed_ice', bottom: 'packed_ice' },
  { id: 65, name: 'blue_ice', label: '蓝冰', solid: true, opaque: true, top: 'blue_ice', side: 'blue_ice', bottom: 'blue_ice' },
  { id: 66, name: 'nether_bricks', label: '下界砖块', solid: true, opaque: true, top: 'nether_bricks', side: 'nether_bricks', bottom: 'nether_bricks' },
  { id: 67, name: 'red_nether_bricks', label: '红色下界砖块', solid: true, opaque: true, top: 'red_nether_bricks', side: 'red_nether_bricks', bottom: 'red_nether_bricks' },
  { id: 68, name: 'nether_wart_block', label: '下界疣块', solid: true, opaque: true, top: 'nether_wart_block', side: 'nether_wart_block', bottom: 'nether_wart_block' },
  { id: 69, name: 'hay_block', label: '干草块', solid: true, opaque: true, top: 'hay_block_top', side: 'hay_block_side', bottom: 'hay_block_top' },
  { id: 70, name: 'pumpkin', label: '南瓜', solid: true, opaque: true, top: 'pumpkin_top', side: 'pumpkin_side', bottom: 'pumpkin_top' },
  { id: 71, name: 'melon', label: '西瓜', solid: true, opaque: true, top: 'melon_top', side: 'melon_side', bottom: 'melon_top' },
  { id: 72, name: 'bone_block', label: '骨块', solid: true, opaque: true, top: 'bone_block_top', side: 'bone_block_side', bottom: 'bone_block_top' },
  { id: 73, name: 'barrel', label: '木桶', solid: true, opaque: true, top: 'barrel_top', side: 'barrel_side', bottom: 'barrel_top' },
  { id: 74, name: 'smoker', label: '烟熏炉', solid: true, opaque: true, top: 'smoker_top', side: 'smoker_side', bottom: 'smoker_top' },
  { id: 75, name: 'blast_furnace', label: '高炉', solid: true, opaque: true, top: 'blast_furnace_top', side: 'blast_furnace_side', bottom: 'blast_furnace_top' },
  { id: 76, name: 'crying_obsidian', label: '哭泣的黑曜石', solid: true, opaque: true, top: 'crying_obsidian', side: 'crying_obsidian', bottom: 'crying_obsidian' },
  { id: 77, name: 'spruce_log', label: '云杉原木', solid: true, opaque: true, top: 'spruce_log_top', side: 'spruce_log_side', bottom: 'spruce_log_top' },
  { id: 78, name: 'spruce_planks', label: '云杉木板', solid: true, opaque: true, top: 'spruce_planks', side: 'spruce_planks', bottom: 'spruce_planks' },
  { id: 79, name: 'spruce_leaves', label: '云杉树叶', solid: true, opaque: false, cutout: true, top: 'spruce_leaves', side: 'spruce_leaves', bottom: 'spruce_leaves' },
  { id: 80, name: 'birch_log', label: '白桦原木', solid: true, opaque: true, top: 'birch_log_top', side: 'birch_log_side', bottom: 'birch_log_top' },
  { id: 81, name: 'birch_planks', label: '白桦木板', solid: true, opaque: true, top: 'birch_planks', side: 'birch_planks', bottom: 'birch_planks' },
  { id: 82, name: 'birch_leaves', label: '白桦树叶', solid: true, opaque: false, cutout: true, top: 'birch_leaves', side: 'birch_leaves', bottom: 'birch_leaves' },
  { id: 83, name: 'jungle_log', label: '丛林原木', solid: true, opaque: true, top: 'jungle_log_top', side: 'jungle_log_side', bottom: 'jungle_log_top' },
  { id: 84, name: 'jungle_planks', label: '丛林木板', solid: true, opaque: true, top: 'jungle_planks', side: 'jungle_planks', bottom: 'jungle_planks' },
  { id: 85, name: 'jungle_leaves', label: '丛林树叶', solid: true, opaque: false, cutout: true, top: 'jungle_leaves', side: 'jungle_leaves', bottom: 'jungle_leaves' },
  { id: 86, name: 'acacia_log', label: '金合欢原木', solid: true, opaque: true, top: 'acacia_log_top', side: 'acacia_log_side', bottom: 'acacia_log_top' },
  { id: 87, name: 'acacia_planks', label: '金合欢木板', solid: true, opaque: true, top: 'acacia_planks', side: 'acacia_planks', bottom: 'acacia_planks' },
  { id: 88, name: 'acacia_leaves', label: '金合欢树叶', solid: true, opaque: false, cutout: true, top: 'acacia_leaves', side: 'acacia_leaves', bottom: 'acacia_leaves' },
  { id: 89, name: 'dark_oak_log', label: '深色橡木原木', solid: true, opaque: true, top: 'dark_oak_log_top', side: 'dark_oak_log_side', bottom: 'dark_oak_log_top' },
  { id: 90, name: 'dark_oak_planks', label: '深色橡木木板', solid: true, opaque: true, top: 'dark_oak_planks', side: 'dark_oak_planks', bottom: 'dark_oak_planks' },
  { id: 91, name: 'dark_oak_leaves', label: '深色橡木树叶', solid: true, opaque: false, cutout: true, top: 'dark_oak_leaves', side: 'dark_oak_leaves', bottom: 'dark_oak_leaves' },
  { id: 92, name: 'cherry_log', label: '樱花原木', solid: true, opaque: true, top: 'cherry_log_top', side: 'cherry_log_side', bottom: 'cherry_log_top' },
  { id: 93, name: 'cherry_planks', label: '樱花木板', solid: true, opaque: true, top: 'cherry_planks', side: 'cherry_planks', bottom: 'cherry_planks' },
  { id: 94, name: 'cherry_leaves', label: '樱花树叶', solid: true, opaque: false, cutout: true, top: 'cherry_leaves', side: 'cherry_leaves', bottom: 'cherry_leaves' },
  { id: 95, name: 'black_wool', label: '黑色羊毛', solid: true, opaque: true, top: 'black_wool', side: 'black_wool', bottom: 'black_wool' },
  { id: 96, name: 'blue_wool', label: '蓝色羊毛', solid: true, opaque: true, top: 'blue_wool', side: 'blue_wool', bottom: 'blue_wool' },
  { id: 97, name: 'brown_wool', label: '棕色羊毛', solid: true, opaque: true, top: 'brown_wool', side: 'brown_wool', bottom: 'brown_wool' },
  { id: 98, name: 'cyan_wool', label: '青色羊毛', solid: true, opaque: true, top: 'cyan_wool', side: 'cyan_wool', bottom: 'cyan_wool' },
  { id: 99, name: 'gray_wool', label: '灰色羊毛', solid: true, opaque: true, top: 'gray_wool', side: 'gray_wool', bottom: 'gray_wool' },
  { id: 100, name: 'green_wool', label: '绿色羊毛', solid: true, opaque: true, top: 'green_wool', side: 'green_wool', bottom: 'green_wool' },
  { id: 101, name: 'light_blue_wool', label: '淡蓝色羊毛', solid: true, opaque: true, top: 'light_blue_wool', side: 'light_blue_wool', bottom: 'light_blue_wool' },
  { id: 102, name: 'light_gray_wool', label: '淡灰色羊毛', solid: true, opaque: true, top: 'light_gray_wool', side: 'light_gray_wool', bottom: 'light_gray_wool' },
  { id: 103, name: 'lime_wool', label: '黄绿色羊毛', solid: true, opaque: true, top: 'lime_wool', side: 'lime_wool', bottom: 'lime_wool' },
  { id: 104, name: 'magenta_wool', label: '品红色羊毛', solid: true, opaque: true, top: 'magenta_wool', side: 'magenta_wool', bottom: 'magenta_wool' },
  { id: 105, name: 'orange_wool', label: '橙色羊毛', solid: true, opaque: true, top: 'orange_wool', side: 'orange_wool', bottom: 'orange_wool' },
  { id: 106, name: 'pink_wool', label: '粉红色羊毛', solid: true, opaque: true, top: 'pink_wool', side: 'pink_wool', bottom: 'pink_wool' },
  { id: 107, name: 'purple_wool', label: '紫色羊毛', solid: true, opaque: true, top: 'purple_wool', side: 'purple_wool', bottom: 'purple_wool' },
  { id: 108, name: 'red_wool', label: '红色羊毛', solid: true, opaque: true, top: 'red_wool', side: 'red_wool', bottom: 'red_wool' },
  { id: 109, name: 'yellow_wool', label: '黄色羊毛', solid: true, opaque: true, top: 'yellow_wool', side: 'yellow_wool', bottom: 'yellow_wool' },
  { id: 110, name: 'short_grass', label: '矮草', solid: false, opaque: false, cutout: true, cross: true, top: 'short_grass', side: 'short_grass', bottom: 'short_grass' },
  { id: 111, name: 'tall_grass', label: '高草', solid: false, opaque: false, cutout: true, cross: true, top: 'tall_grass', side: 'tall_grass', bottom: 'tall_grass' },
  { id: 112, name: 'fern', label: '蕨', solid: false, opaque: false, cutout: true, cross: true, top: 'fern', side: 'fern', bottom: 'fern' },
  { id: 113, name: 'dead_bush', label: '枯死的灌木', solid: false, opaque: false, cutout: true, cross: true, top: 'dead_bush', side: 'dead_bush', bottom: 'dead_bush' },
  { id: 114, name: 'dandelion', label: '蒲公英', solid: false, opaque: false, cutout: true, cross: true, top: 'dandelion', side: 'dandelion', bottom: 'dandelion' },
  { id: 115, name: 'poppy', label: '虞美人', solid: false, opaque: false, cutout: true, cross: true, top: 'poppy', side: 'poppy', bottom: 'poppy' },
  { id: 116, name: 'blue_orchid', label: '兰花', solid: false, opaque: false, cutout: true, cross: true, top: 'blue_orchid', side: 'blue_orchid', bottom: 'blue_orchid' },
  { id: 117, name: 'allium', label: '绒球葱', solid: false, opaque: false, cutout: true, cross: true, top: 'allium', side: 'allium', bottom: 'allium' },
  { id: 118, name: 'azure_bluet', label: '蓝花美耳草', solid: false, opaque: false, cutout: true, cross: true, top: 'azure_bluet', side: 'azure_bluet', bottom: 'azure_bluet' },
  { id: 119, name: 'red_tulip', label: '红色郁金香', solid: false, opaque: false, cutout: true, cross: true, top: 'red_tulip', side: 'red_tulip', bottom: 'red_tulip' },
  { id: 120, name: 'orange_tulip', label: '橙色郁金香', solid: false, opaque: false, cutout: true, cross: true, top: 'orange_tulip', side: 'orange_tulip', bottom: 'orange_tulip' },
  { id: 121, name: 'white_tulip', label: '白色郁金香', solid: false, opaque: false, cutout: true, cross: true, top: 'white_tulip', side: 'white_tulip', bottom: 'white_tulip' },
  { id: 122, name: 'pink_tulip', label: '粉红色郁金香', solid: false, opaque: false, cutout: true, cross: true, top: 'pink_tulip', side: 'pink_tulip', bottom: 'pink_tulip' },
  { id: 123, name: 'oxeye_daisy', label: '滨菊', solid: false, opaque: false, cutout: true, cross: true, top: 'oxeye_daisy', side: 'oxeye_daisy', bottom: 'oxeye_daisy' },
  { id: 124, name: 'cornflower', label: '矢车菊', solid: false, opaque: false, cutout: true, cross: true, top: 'cornflower', side: 'cornflower', bottom: 'cornflower' },
  { id: 125, name: 'lily_of_the_valley', label: '铃兰', solid: false, opaque: false, cutout: true, cross: true, top: 'lily_of_the_valley', side: 'lily_of_the_valley', bottom: 'lily_of_the_valley' },
  { id: 126, name: 'wither_rose', label: '凋零玫瑰', solid: false, opaque: false, cutout: true, cross: true, top: 'wither_rose', side: 'wither_rose', bottom: 'wither_rose' },
  { id: 127, name: 'torchflower', label: '火把花', solid: false, opaque: false, cutout: true, cross: true, top: 'torchflower', side: 'torchflower', bottom: 'torchflower' },
  { id: 128, name: 'sunflower', label: '向日葵', solid: false, opaque: false, cutout: true, cross: true, top: 'sunflower', side: 'sunflower', bottom: 'sunflower' },
  { id: 129, name: 'lilac', label: '丁香', solid: false, opaque: false, cutout: true, cross: true, top: 'lilac', side: 'lilac', bottom: 'lilac' },
  { id: 130, name: 'rose_bush', label: '玫瑰丛', solid: false, opaque: false, cutout: true, cross: true, top: 'rose_bush', side: 'rose_bush', bottom: 'rose_bush' },
  { id: 131, name: 'peony', label: '牡丹', solid: false, opaque: false, cutout: true, cross: true, top: 'peony', side: 'peony', bottom: 'peony' },
  { id: 132, name: 'vine', label: '藤蔓', solid: false, opaque: false, cutout: true, cross: true, top: 'vine', side: 'vine', bottom: 'vine' },
  { id: 133, name: 'bamboo', label: '竹子', solid: false, opaque: false, cutout: true, cross: true, top: 'bamboo', side: 'bamboo', bottom: 'bamboo' },
  { id: 134, name: 'sugar_cane', label: '甘蔗', solid: false, opaque: false, cutout: true, cross: true, top: 'sugar_cane', side: 'sugar_cane', bottom: 'sugar_cane' },
  { id: 135, name: 'brown_mushroom', label: '棕色蘑菇', solid: false, opaque: false, cutout: true, cross: true, top: 'brown_mushroom', side: 'brown_mushroom', bottom: 'brown_mushroom' },
  { id: 136, name: 'red_mushroom', label: '红色蘑菇', solid: false, opaque: false, cutout: true, cross: true, top: 'red_mushroom', side: 'red_mushroom', bottom: 'red_mushroom' },
  { id: 137, name: 'torch', label: '火把', solid: false, opaque: false, cutout: true, cross: true, top: 'torch', side: 'torch', bottom: 'torch' },
  { id: 138, name: 'crimson_fungus', label: '绯红菌', solid: false, opaque: false, cutout: true, cross: true, top: 'crimson_fungus', side: 'crimson_fungus', bottom: 'crimson_fungus' },
  { id: 139, name: 'warped_fungus', label: '诡异菌', solid: false, opaque: false, cutout: true, cross: true, top: 'warped_fungus', side: 'warped_fungus', bottom: 'warped_fungus' },
  { id: 140, name: 'seagrass', label: '海草', solid: false, opaque: false, cutout: true, cross: true, top: 'seagrass', side: 'seagrass', bottom: 'seagrass' },
  { id: 141, name: 'pink_petals', label: '粉红色花簇', solid: false, opaque: false, cutout: true, cross: true, top: 'pink_petals', side: 'pink_petals', bottom: 'pink_petals' },
  { id: 142, name: 'cactus', label: '仙人掌', solid: true, opaque: false, cutout: true, top: 'cactus_top', side: 'cactus_side', bottom: 'cactus_top' },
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
  31: 3.0, // lapis_ore
  32: 3.0, // redstone_ore
  33: 3.0, // emerald_ore
  34: 2.0, // bricks
  35: 1.5, // bookshelf
  36: 2.5, // crafting_table
  37: 3.5, // furnace
  38: 2.0, // smooth_stone
  39: 1.5, // cracked_stone_bricks
  40: 1.5, // chiseled_stone_bricks
  41: 0.75, // coarse_dirt
  42: 0.3, // glowstone
  43: 0.4, // netherrack
  44: 1.5, // blackstone
  45: 0.75, // calcite
  46: 0.8, // white_wool
  47: 0.5,
  48: 0.8,
  49: 0.8,
  50: 0.5,
  51: 1.0,
  52: 1.25,
  53: 0.5,
  54: 0.5,
  55: 3.0,
  56: 1.5,
  57: 1.5,
  58: 0.3,
  59: 0.1,
  60: 1.5,
  61: 0.8,
  62: 1.5,
  63: 1.25,
  64: 0.5,
  65: 2.8,
  66: 2.0,
  67: 2.0,
  68: 0.1,
  69: 0.5,
  70: 1.0,
  71: 1.0,
  72: 2.0,
  73: 2.5,
  74: 3.5,
  75: 3.5,
  76: 50,
  77: 2.0,
  78: 2.0,
  79: 0.35,
  80: 2.0,
  81: 2.0,
  82: 0.35,
  83: 2.0,
  84: 2.0,
  85: 0.35,
  86: 2.0,
  87: 2.0,
  88: 0.35,
  89: 2.0,
  90: 2.0,
  91: 0.35,
  92: 2.0,
  93: 2.0,
  94: 0.35,
  95: 0.8,
  96: 0.8,
  97: 0.8,
  98: 0.8,
  99: 0.8,
  100: 0.8,
  101: 0.8,
  102: 0.8,
  103: 0.8,
  104: 0.8,
  105: 0.8,
  106: 0.8,
  107: 0.8,
  108: 0.8,
  109: 0.8,
  110: 0.05,
  111: 0.05,
  112: 0.05,
  113: 0.05,
  114: 0.05,
  115: 0.05,
  116: 0.05,
  117: 0.05,
  118: 0.05,
  119: 0.05,
  120: 0.05,
  121: 0.05,
  122: 0.05,
  123: 0.05,
  124: 0.05,
  125: 0.05,
  126: 0.05,
  127: 0.05,
  128: 0.05,
  129: 0.05,
  130: 0.05,
  131: 0.05,
  132: 0.05,
  133: 0.05,
  134: 0.05,
  135: 0.05,
  136: 0.05,
  137: 0.05,
  138: 0.05,
  139: 0.05,
  140: 0.05,
  141: 0.05,
  142: 0.05,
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
