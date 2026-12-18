// 方块调色板：离线演示模式与前端共享的稳定 ID（前后端都按这张表渲染）。
export const BLOCKS = {
  AIR: 0,
  STONE: 1,
  DIRT: 2,
  GRASS: 3,
  SAND: 4,
  WATER: 5,
  LOG: 6,
  LEAVES: 7,
  PLANKS: 8,
  GLASS: 9,
  COBBLESTONE: 10,
  BEDROCK: 11,
  GRAVEL: 12,
  COAL_ORE: 13,
  IRON_ORE: 14,
  SNOW: 15,
} as const

export type BlockId = number

export const BLOCK_NAMES: Record<number, string> = {
  0: 'air', 1: 'stone', 2: 'dirt', 3: 'grass_block', 4: 'sand', 5: 'water',
  6: 'oak_log', 7: 'oak_leaves', 8: 'oak_planks', 9: 'glass', 10: 'cobblestone',
  11: 'bedrock', 12: 'gravel', 13: 'coal_ore', 14: 'iron_ore', 15: 'snow',
}

export const SOLID_BLOCKS = new Set<number>([
  BLOCKS.STONE, BLOCKS.DIRT, BLOCKS.GRASS, BLOCKS.SAND, BLOCKS.LOG, BLOCKS.LEAVES,
  BLOCKS.PLANKS, BLOCKS.GLASS, BLOCKS.COBBLESTONE, BLOCKS.BEDROCK, BLOCKS.GRAVEL,
  BLOCKS.COAL_ORE, BLOCKS.IRON_ORE, BLOCKS.SNOW,
])

export const CHUNK_SIZE = 16
export const WORLD_HEIGHT = 128
export const SEA_LEVEL = 62
