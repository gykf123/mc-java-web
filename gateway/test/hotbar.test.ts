import { describe, expect, it } from 'vitest'
import {
  CONTAINER_HOTBAR_END,
  CONTAINER_HOTBAR_START,
  HOTBAR_SIZE,
  PLAYER_HOTBAR_END,
  PLAYER_HOTBAR_START,
  containerSlotToHotbar,
  emptyHotbar,
  hotbarFromContainerItems,
  normalizeSelectedSlot,
  playerSlotToHotbar,
  setHotbarSlot,
  toInventorySlots,
} from '../src/world/hotbar.js'
import type { ItemStack } from '../src/world/items.js'
import { parseClientMessage } from '../src/protocol/messages.js'

const item = (id: number, name: string, blockId?: number, count = 1): ItemStack => ({ id, name, label: name, count, blockId })

describe('快捷栏槽位换算（两套编号不能混）', () => {
  it('容器槽号：36..44 → 0..8，其余一律 null', () => {
    expect(CONTAINER_HOTBAR_START).toBe(36)
    expect(CONTAINER_HOTBAR_END).toBe(44)
    expect(containerSlotToHotbar(36)).toBe(0)
    expect(containerSlotToHotbar(44)).toBe(8)
    // 主背包末尾 35、副手 45、盔甲 5 都不是快捷栏
    expect(containerSlotToHotbar(35)).toBeNull()
    expect(containerSlotToHotbar(45)).toBeNull()
    expect(containerSlotToHotbar(5)).toBeNull()
    expect(containerSlotToHotbar(-1)).toBeNull()
    expect(containerSlotToHotbar(36.5)).toBeNull()
    expect(containerSlotToHotbar(Number.NaN)).toBeNull()
  })

  it('玩家背包索引：0..8 → 0..8，主背包 9..35 不映射', () => {
    expect(PLAYER_HOTBAR_START).toBe(0)
    expect(PLAYER_HOTBAR_END).toBe(8)
    expect(playerSlotToHotbar(0)).toBe(0)
    expect(playerSlotToHotbar(8)).toBe(8)
    expect(playerSlotToHotbar(9)).toBeNull()
    expect(playerSlotToHotbar(40)).toBeNull()
    expect(playerSlotToHotbar(-1)).toBeNull()
  })
})

describe('window_items → 快捷栏', () => {
  const decode = (slot: unknown) => (slot as ItemStack | null) ?? null

  it('只取容器槽 36..44，忽略主背包/盔甲/副手', () => {
    const items = new Array(46).fill(null)
    items[0] = item(999, 'synthetic_output')
    items[9] = item(100, 'main_bag')
    items[36] = item(1, 'stone', 1)
    items[44] = item(2, 'dirt', 2, 32)
    items[45] = item(101, 'offhand')
    const bar = hotbarFromContainerItems(items, decode)
    expect(bar).toHaveLength(HOTBAR_SIZE)
    expect(bar[0]).toMatchObject({ name: 'stone', blockId: 1 })
    expect(bar[8]).toMatchObject({ name: 'dirt', count: 32 })
    expect(bar.slice(1, 8).every((s) => s === null)).toBe(true)
  })

  it('服务器没发物品（items 为空/缺字段）→ 9 格全空，绝不填充默认物品', () => {
    for (const bad of [undefined, null, [], new Array(36).fill(item(1, 'stone', 1))]) {
      const bar = hotbarFromContainerItems(bad as unknown[], decode)
      expect(bar).toHaveLength(9)
      expect(bar.every((s) => s === null)).toBe(true)
    }
  })
})

describe('单槽更新与下发结构', () => {
  it('setHotbarSlot 越界返回 false 且不改动数组', () => {
    const bar = emptyHotbar()
    expect(setHotbarSlot(bar, 0, item(1, 'stone', 1))).toBe(true)
    expect(setHotbarSlot(bar, 9, item(1, 'stone', 1))).toBe(false)
    expect(setHotbarSlot(bar, -1, item(1, 'stone', 1))).toBe(false)
    expect(bar.filter(Boolean)).toHaveLength(1)
  })

  it('置空即空槽；toInventorySlots 保持 9 格且非方块不带 blockId', () => {
    const bar = emptyHotbar()
    setHotbarSlot(bar, 3, item(1, 'stone', 1, 5))
    setHotbarSlot(bar, 4, item(777, 'ender_pearl'))
    expect(setHotbarSlot(bar, 3, null)).toBe(true)
    const slots = toInventorySlots(bar)
    expect(slots).toHaveLength(9)
    expect(slots[3]).toBeNull()
    expect(slots[4]).toEqual({ id: 777, name: 'ender_pearl', label: 'ender_pearl', count: 1 })
    expect('blockId' in (slots[4] as object)).toBe(false)
  })

  it('normalizeSelectedSlot 只接受 0..8 的整数', () => {
    expect(normalizeSelectedSlot(0)).toBe(0)
    expect(normalizeSelectedSlot(8)).toBe(8)
    expect(normalizeSelectedSlot(9)).toBeNull()
    expect(normalizeSelectedSlot(-1)).toBeNull()
    expect(normalizeSelectedSlot('3')).toBeNull()
    expect(normalizeSelectedSlot(undefined)).toBeNull()
  })
})

describe('select_slot 协议校验', () => {
  const parse = (raw: unknown) => parseClientMessage(JSON.stringify(raw))

  it('接受 0..8', () => {
    const r = parse({ type: 'select_slot', index: 5 })
    expect(r).toEqual({ ok: true, msg: { type: 'select_slot', index: 5 } })
  })

  it('拒绝越界与非整数', () => {
    for (const index of [-1, 9, 1.5, '2', null]) {
      const r = parse({ type: 'select_slot', index })
      expect(r.ok).toBe(false)
    }
  })
})
