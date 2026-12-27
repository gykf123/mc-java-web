// 背包模型与点击预测单测（不依赖网络与注册表）。
import { describe, expect, it } from 'vitest'
import {
  applyClick,
  containerSlotToPlayerInventoryIndex,
  EMPTY_SLOT,
  HOTBAR_START,
  MAIN_START,
  normalizeSlots,
  OUTSIDE,
  playerInventoryIndexToContainerSlot,
  quickMoveRange,
  slotCount,
  wireSlot,
  withCount,
  type RawSlot,
} from '../src/world/inventory.js'
import { parseClientMessage } from '../src/protocol/messages.js'

const item = (itemId: number, itemCount: number, extra: Record<string, unknown> = {}): RawSlot => ({
  itemCount, itemId, addedComponentCount: 0, removedComponentCount: 0, components: [], removeComponents: [], ...extra,
})
const maxStack = (id: number) => (id === 999 ? 1 : 64)
const blank = (): RawSlot[] => new Array(46).fill(null)
const click = (slot: number, button: number, mode: number) => ({ slot, button, mode })

describe('槽位映射', () => {
  it('玩家背包索引 → 容器槽（1.21.2+ set_player_inventory）', () => {
    expect(playerInventoryIndexToContainerSlot(0)).toBe(36)
    expect(playerInventoryIndexToContainerSlot(8)).toBe(44)
    expect(playerInventoryIndexToContainerSlot(9)).toBe(9)
    expect(playerInventoryIndexToContainerSlot(35)).toBe(35)
    expect(playerInventoryIndexToContainerSlot(36)).toBe(5)
    expect(playerInventoryIndexToContainerSlot(39)).toBe(8)
    expect(playerInventoryIndexToContainerSlot(40)).toBe(45)
    expect(playerInventoryIndexToContainerSlot(41)).toBeNull()
    expect(playerInventoryIndexToContainerSlot(-1)).toBeNull()
  })

  it('容器槽 → 玩家背包索引（互逆）', () => {
    for (let i = 0; i <= 40; i++) {
      const c = playerInventoryIndexToContainerSlot(i)!
      expect(containerSlotToPlayerInventoryIndex(c)).toBe(i)
    }
    expect(containerSlotToPlayerInventoryIndex(0)).toBeNull()
    expect(containerSlotToPlayerInventoryIndex(46)).toBeNull()
  })

  it('Shift 快速移动区间：快捷栏↔主背包，其余→主背包+快捷栏', () => {
    expect(quickMoveRange(36)).toEqual([9, 35])
    expect(quickMoveRange(44)).toEqual([9, 35])
    expect(quickMoveRange(9)).toEqual([36, 44])
    expect(quickMoveRange(35)).toEqual([36, 44])
    expect(quickMoveRange(5)).toEqual([9, 44])
    expect(quickMoveRange(45)).toEqual([9, 44])
  })

  it('normalizeSlots 补足 46 槽并把 itemCount=0 视为空', () => {
    const out = normalizeSlots([{ itemCount: 0 }, item(1, 3)])
    expect(out).toHaveLength(46)
    expect(out[0]).toBeNull()
    expect(slotCount(out[1])).toBe(3)
    expect(normalizeSlots(undefined).every((s) => s === null)).toBe(true)
  })

  it('wireSlot：空槽发 {itemCount:0}（不能是 null，否则协议序列化失败）', () => {
    expect(wireSlot(null)).toEqual(EMPTY_SLOT)
    expect(wireSlot(withCount(item(1, 2), 0))).toEqual(EMPTY_SLOT)
    expect(wireSlot(item(1, 2))).toMatchObject({ itemCount: 2, itemId: 1 })
  })
})

describe('普通点击（mode 0）', () => {
  it('左键空手：整堆拿起', () => {
    const slots = blank(); slots[36] = item(1, 10)
    const r = applyClick(slots, null, click(36, 0, 0), maxStack)
    expect(r.changed).toBe(true)
    expect(r.slots[36]).toBeNull()
    expect(r.cursor).toMatchObject({ itemId: 1, itemCount: 10 })
    expect(r.changedSlots.map((c) => c.location)).toEqual([36])
  })

  it('右键空手：拿起一半（向上取整）', () => {
    const slots = blank(); slots[36] = item(1, 9)
    const r = applyClick(slots, null, click(36, 1, 0), maxStack)
    expect(r.cursor).toMatchObject({ itemCount: 5 })
    expect(r.slots[36]).toMatchObject({ itemCount: 4 })
  })

  it('左键放下：光标物品放进空槽', () => {
    const slots = blank()
    const r = applyClick(slots, item(2, 7), click(9, 0, 0), maxStack)
    expect(r.slots[9]).toMatchObject({ itemId: 2, itemCount: 7 })
    expect(r.cursor).toBeNull()
    expect(r.changedSlots).toEqual([{ location: 9, item: expect.objectContaining({ itemId: 2, itemCount: 7 }) }])
  })

  it('右键放下：只放 1 个', () => {
    const slots = blank()
    const r = applyClick(slots, item(2, 7), click(9, 1, 0), maxStack)
    expect(r.slots[9]).toMatchObject({ itemCount: 1 })
    expect(r.cursor).toMatchObject({ itemCount: 6 })
  })

  it('同物品左键：合并到上限，剩余留在光标', () => {
    const slots = blank(); slots[9] = item(1, 60)
    const r = applyClick(slots, item(1, 10), click(9, 0, 0), maxStack)
    expect(r.slots[9]).toMatchObject({ itemCount: 64 })
    expect(r.cursor).toMatchObject({ itemCount: 6 })
  })

  it('不同物品左键：交换；右键：无操作', () => {
    const slots = blank(); slots[9] = item(1, 5)
    const swapped = applyClick(slots, item(2, 3), click(9, 0, 0), maxStack)
    expect(swapped.slots[9]).toMatchObject({ itemId: 2, itemCount: 3 })
    expect(swapped.cursor).toMatchObject({ itemId: 1, itemCount: 5 })
    const noop = applyClick(slots, item(2, 3), click(9, 1, 0), maxStack)
    expect(noop.changed).toBe(false)
  })

  it('不可堆叠物品（堆叠上限 1）不合并', () => {
    const slots = blank(); slots[9] = item(999, 1)
    const r = applyClick(slots, item(999, 1), click(9, 0, 0), maxStack)
    expect(r.slots[9]).toMatchObject({ itemId: 999 })
    expect(r.cursor).toMatchObject({ itemId: 999 })
  })

  it('窗口外（-999）：左键丢整组，右键丢 1 个', () => {
    const all = applyClick(blank(), item(1, 10), click(OUTSIDE, 0, 0), maxStack)
    expect(all.cursor).toBeNull()
    const one = applyClick(blank(), item(1, 10), click(OUTSIDE, 1, 0), maxStack)
    expect(one.cursor).toMatchObject({ itemCount: 9 })
    expect(one.changedSlots).toEqual([])
  })
})

describe('Shift 快速移动（mode 1）', () => {
  it('快捷栏 → 主背包：先并入同类堆，再占空槽', () => {
    const slots = blank()
    slots[36] = item(1, 10)
    slots[12] = item(1, 60)
    const r = applyClick(slots, null, click(36, 0, 1), maxStack)
    expect(r.slots[12]).toMatchObject({ itemCount: 64 })
    expect(r.slots[9]).toMatchObject({ itemCount: 6 })
    expect(r.slots[36]).toBeNull()
  })

  it('主背包 → 快捷栏', () => {
    const slots = blank(); slots[20] = item(3, 8)
    const r = applyClick(slots, null, click(20, 0, 1), maxStack)
    expect(r.slots[20]).toBeNull()
    expect(r.slots[36]).toMatchObject({ itemId: 3, itemCount: 8 })
  })

  it('目标区间满时留在原槽', () => {
    const slots = blank(); slots[36] = item(1, 10)
    for (let i = MAIN_START; i < MAIN_START + 27; i++) slots[i] = item(2, 1)
    const r = applyClick(slots, null, click(36, 0, 1), maxStack)
    expect(r.slots[36]).toMatchObject({ itemId: 1, itemCount: 10 })
    expect(r.changed).toBe(false)
  })
})

describe('数字键换槽（mode 2）与丢弃（mode 4）', () => {
  it('与快捷栏指定槽交换', () => {
    const slots = blank()
    slots[10] = item(1, 4)
    slots[HOTBAR_START + 2] = item(2, 6)
    const r = applyClick(slots, null, click(10, 2, 2), maxStack)
    expect(r.slots[10]).toMatchObject({ itemId: 2, itemCount: 6 })
    expect(r.slots[HOTBAR_START + 2]).toMatchObject({ itemId: 1, itemCount: 4 })
  })

  it('光标有物品时不做换槽', () => {
    const slots = blank(); slots[10] = item(1, 4)
    const r = applyClick(slots, item(5, 1), click(10, 2, 2), maxStack)
    expect(r.changed).toBe(false)
  })

  it('Q 丢弃：按钮 0 丢 1 个，按钮 1 丢整组', () => {
    const slots = blank(); slots[9] = item(1, 5)
    const one = applyClick(slots, null, click(9, 0, 4), maxStack)
    expect(one.slots[9]).toMatchObject({ itemCount: 4 })
    const all = applyClick(slots, null, click(9, 1, 4), maxStack)
    expect(all.slots[9]).toBeNull()
  })

  it('窗口外丢弃光标', () => {
    const r = applyClick(blank(), item(1, 3), click(OUTSIDE, 1, 4), maxStack)
    expect(r.cursor).toBeNull()
  })
})

describe('双击收集（mode 6）', () => {
  it('把背包内同物品收进光标，不超过堆叠上限', () => {
    const slots = blank()
    slots[9] = item(1, 20)
    slots[10] = item(1, 30)
    slots[40] = item(1, 25)
    const r = applyClick(slots, null, click(9, 0, 6), maxStack)
    expect(r.cursor).toMatchObject({ itemId: 1, itemCount: 64 })
    expect(r.slots[9]).toBeNull()
    expect(r.slots[10]).toBeNull()
    expect(r.slots[40]).toMatchObject({ itemCount: 11 })
  })
})

describe('协议解析 click_slot', () => {
  it('接受合法槽号/按键/模式', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'click_slot', slot: 36, button: 0, mode: 0 })).ok).toBe(true)
    expect(parseClientMessage(JSON.stringify({ type: 'click_slot', slot: -999, button: 1, mode: 4 })).ok).toBe(true)
  })

  it('拒绝越界槽号/按键/模式', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'click_slot', slot: 46, button: 0, mode: 0 })).ok).toBe(false)
    expect(parseClientMessage(JSON.stringify({ type: 'click_slot', slot: -1, button: 0, mode: 0 })).ok).toBe(false)
    expect(parseClientMessage(JSON.stringify({ type: 'click_slot', slot: 36, button: 9, mode: 0 })).ok).toBe(false)
    expect(parseClientMessage(JSON.stringify({ type: 'click_slot', slot: 36, button: 0, mode: 7 })).ok).toBe(false)
  })
})
