// 快捷栏映射的纯逻辑（无网络、无注册表依赖），便于单测。
//
// 两个容易混淆的槽位编号体系：
// 1. 容器槽号（Container slot）：window_items / set_slot 里 items 数组的下标。
//    玩家背包容器 windowId=0 的布局是：
//      0 合成输出 | 1-4 合成格 | 5-8 盔甲 | 9-35 主背包 | 36-44 快捷栏 | 45 副手
//    所以快捷栏是 36..44。
// 2. 玩家背包索引（Player inventory index）：1.21.2+ 的 set_player_inventory 包使用。
//    布局是：0-8 快捷栏 | 9-35 主背包 | 36-39 盔甲 | 40 副手。
//    所以快捷栏是 0..8。
//
// 两者都以「快捷栏 9 格」为落点，这里统一收口，避免在 liveMode 里散落魔法数字。
import type { ItemStack } from './items.js'
import type { InventorySlot } from '../protocol/messages.js'

/** 快捷栏格数 */
export const HOTBAR_SIZE = 9

/** 容器槽号：玩家背包里快捷栏的起止（含） */
export const CONTAINER_HOTBAR_START = 36
export const CONTAINER_HOTBAR_END = 44

/** 玩家背包索引：快捷栏的起止（含） */
export const PLAYER_HOTBAR_START = 0
export const PLAYER_HOTBAR_END = 8

/** 容器槽号 → 快捷栏下标（0-8）；不在快捷栏区间返回 null */
export function containerSlotToHotbar(slot: number): number | null {
  if (!Number.isInteger(slot)) return null
  if (slot < CONTAINER_HOTBAR_START || slot > CONTAINER_HOTBAR_END) return null
  return slot - CONTAINER_HOTBAR_START
}

/** 玩家背包索引 → 快捷栏下标（0-8）；不在快捷栏区间返回 null */
export function playerSlotToHotbar(slot: number): number | null {
  if (!Number.isInteger(slot)) return null
  if (slot < PLAYER_HOTBAR_START || slot > PLAYER_HOTBAR_END) return null
  return slot - PLAYER_HOTBAR_START
}

/** 空快捷栏 */
export function emptyHotbar(): (ItemStack | null)[] {
  return new Array<ItemStack | null>(HOTBAR_SIZE).fill(null)
}

type Decoder = (slot: unknown) => ItemStack | null

/**
 * 用 window_items 的 items 数组整体覆盖快捷栏。
 * 数组长度不足（部分服务端/代理裁剪过）时，缺失的槽一律视为空，绝不复用旧值。
 */
export function hotbarFromContainerItems(items: unknown[] | null | undefined, decode: Decoder): (ItemStack | null)[] {
  const list = Array.isArray(items) ? items : []
  const out = emptyHotbar()
  for (let i = 0; i < HOTBAR_SIZE; i++) {
    out[i] = decode(list[CONTAINER_HOTBAR_START + i]) ?? null
  }
  return out
}

/** 就地写入单个快捷栏槽；slot 不在快捷栏区间时返回 false（调用方据此跳过广播） */
export function setHotbarSlot(hotbar: (ItemStack | null)[], index: number, item: ItemStack | null): boolean {
  if (!Number.isInteger(index) || index < 0 || index >= HOTBAR_SIZE) return false
  hotbar[index] = item
  return true
}

/** 内部 ItemStack → 下发给前端的精简结构（空槽为 null） */
export function toInventorySlots(hotbar: (ItemStack | null)[]): InventorySlot[] {
  return Array.from({ length: HOTBAR_SIZE }, (_, i) => {
    const item = hotbar[i]
    if (!item) return null
    return {
      id: item.id,
      name: item.name,
      label: item.label,
      count: item.count,
      ...(item.blockId !== undefined ? { blockId: item.blockId } : {}),
    }
  })
}

/** 服务器给的选中槽是否合法（0-8） */
export function normalizeSelectedSlot(slot: unknown): number | null {
  if (typeof slot !== 'number' || !Number.isInteger(slot)) return null
  if (slot < 0 || slot >= HOTBAR_SIZE) return null
  return slot
}
