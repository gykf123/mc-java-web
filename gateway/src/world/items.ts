// 物品栈解码：把 MC 协议里的 Slot（1.21.x 为 { itemCount, itemId, components }）
// 转成前端能直接渲染的 ItemStack。
// 关键原则：只有服务器真实下发过的物品才会出现在这里，网关不做任何「新手礼包」填充。
import { createRequire } from 'node:module'
import { blockNameToPalette } from './liveChunk.js'

const nodeRequire = createRequire(import.meta.url)

/** 前端展示用的物品栈（字段刻意保持精简，减少 WS 文本帧体积） */
export interface ItemStack {
  /** MC 物品数字 id */
  id: number
  /** 注册名（去掉 minecraft: 前缀），如 stone / oak_log */
  name: string
  /** 可读名称 */
  label: string
  count: number
  /** 若该物品是方块，给出前端调色板 id；非方块物品无此字段 */
  blockId?: number
}

interface SlotLike {
  itemCount?: number
  itemId?: number
}

interface ItemEntry {
  name: string
  displayName?: string
}

interface ItemRegistry {
  items?: Record<number, ItemEntry | undefined>
  itemsByName?: Record<string, { id: number; displayName?: string } | undefined>
  blocksByName?: Record<string, { minStateId: number } | undefined>
}

/** 常见方块/物品的中文名；未收录的退回注册表显示名（英文），不臆造 */
const LABELS: Record<string, string> = {
  air: '空气',
  stone: '石头',
  granite: '花岗岩',
  diorite: '闪长岩',
  andesite: '安山岩',
  deepslate: '深板岩',
  cobblestone: '圆石',
  dirt: '泥土',
  coarse_dirt: '粗泥',
  grass_block: '草方块',
  sand: '沙子',
  red_sand: '红沙',
  gravel: '沙砾',
  sandstone: '砂岩',
  bedrock: '基岩',
  snow: '雪',
  snow_block: '雪块',
  ice: '冰',
  packed_ice: '浮冰',
  clay: '黏土',
  water: '水',
  lava: '熔岩',
  glass: '玻璃',
  glass_pane: '玻璃板',
  oak_log: '橡木原木',
  birch_log: '白桦原木',
  spruce_log: '云杉原木',
  jungle_log: '丛林原木',
  acacia_log: '金合欢原木',
  dark_oak_log: '深色橡木原木',
  oak_leaves: '橡树树叶',
  oak_planks: '橡木木板',
  birch_planks: '白桦木板',
  spruce_planks: '云杉木板',
  crafting_table: '工作台',
  furnace: '熔炉',
  chest: '箱子',
  torch: '火把',
  coal_ore: '煤矿石',
  iron_ore: '铁矿石',
  copper_ore: '铜矿石',
  gold_ore: '金矿石',
  redstone_ore: '红石矿石',
  lapis_ore: '青金石矿石',
  emerald_ore: '绿宝石矿石',
  diamond_ore: '钻石矿石',
  deepslate_coal_ore: '深层煤矿石',
  deepslate_iron_ore: '深层铁矿石',
  bricks: '红砖块',
  bookshelf: '书架',
  smooth_stone: '平滑石头',
  cracked_stone_bricks: '裂纹石砖',
  chiseled_stone_bricks: '雕纹石砖',
  glowstone: '萤石',
  netherrack: '下界岩',
  blackstone: '黑石',
  calcite: '方解石',
  white_wool: '白色羊毛',
  lapis_lazuli: '青金石',
  emerald: '绿宝石',
  redstone: '红石粉',
  coal: '煤炭',
  charcoal: '木炭',
  iron_ingot: '铁锭',
  gold_ingot: '金锭',
  copper_ingot: '铜锭',
  diamond: '钻石',
  stick: '木棍',
  apple: '苹果',
  bread: '面包',
  wheat: '小麦',
  wheat_seeds: '小麦种子',
  carrot: '胡萝卜',
  potato: '马铃薯',
  wooden_pickaxe: '木镐',
  stone_pickaxe: '石镐',
  iron_pickaxe: '铁镐',
  diamond_pickaxe: '钻石镐',
  wooden_sword: '木剑',
  stone_sword: '石剑',
  iron_sword: '铁剑',
  wooden_axe: '木斧',
  stone_axe: '石斧',
  iron_axe: '铁斧',
  wooden_shovel: '木锹',
  stone_shovel: '石锹',
  iron_shovel: '铁锹',
  bucket: '桶',
  water_bucket: '水桶',
  lava_bucket: '熔岩桶',
  shield: '盾牌',
  leather_helmet: '皮革头盔',
  iron_helmet: '铁头盔',
  leather_chestplate: '皮革外套',
  iron_chestplate: '铁胸甲',
  leather_leggings: '皮革裤子',
  iron_leggings: '铁护腿',
  leather_boots: '皮革靴子',
  iron_boots: '铁靴子',
  ender_pearl: '末影珍珠',
  rotten_flesh: '腐肉',
  bone: '骨头',
  string: '线',
  feather: '羽毛',
  gunpowder: '火药',
  flint: '燧石',
  paper: '纸',
  book: '书',
}

export interface ItemCodec {
  /** 协议 Slot → ItemStack；空槽返回 null */
  decode(slot: SlotLike | null | undefined): ItemStack | null
  /** 该物品对应的前端方块调色板 id（非方块返回 undefined） */
  blockIdOf(name: string): number | undefined
  /** 是否为可放置方块 */
  isBlock(name: string): boolean
  /** 该物品的最大堆叠数（工具/盔甲等为 1，普通物品 64） */
  maxStack(itemId: number): number
}

export function createItemCodec(version: string): ItemCodec {
  const registry = nodeRequire('prismarine-registry')(version) as ItemRegistry
  const cache = new Map<number, ItemStack | null>()

  const nameOf = (itemId: number): string => {
    const direct = registry.items?.[itemId]?.name
    if (direct) return direct.replace(/^minecraft:/, '')
    // 少数版本 items 表按 name 索引，兜底扫一遍
    for (const [key, entry] of Object.entries(registry.items ?? {})) {
      if (entry?.name && registry.itemsByName?.[entry.name]?.id === itemId) return entry.name.replace(/^minecraft:/, '')
      void key
    }
    return `item_${itemId}`
  }

  const blockIdOf = (name: string): number | undefined => {
    if (!registry.blocksByName?.[name]) return undefined
    return blockNameToPalette(name)
  }

  return {
    decode(slot) {
      if (!slot) return null
      const count = slot.itemCount ?? 0
      const id = slot.itemId ?? 0
      if (count <= 0 || id <= 0) return null
      const cached = cache.get(id)
      if (cached) return cached.count === count ? cached : { ...cached, count }
      const name = nameOf(id)
      const displayName = registry.items?.[id]?.displayName || registry.itemsByName?.[name]?.displayName || ''
      const item: ItemStack = {
        id,
        name,
        label: LABELS[name] ?? (displayName || name),
        count,
        blockId: blockIdOf(name),
      }
      cache.set(id, item)
      return item
    },
    blockIdOf,
    isBlock: (name) => Boolean(registry.blocksByName?.[name]),
    maxStack(itemId) {
      const size = (registry.items?.[itemId] as { stackSize?: number } | undefined)?.stackSize
      return typeof size === 'number' && size > 0 ? size : 64
    },
  }
}
