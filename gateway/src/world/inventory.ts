// 玩家背包（容器 windowId=0）的纯逻辑模型：槽位映射 + 客户端点击预测。
//
// 为什么需要「预测」：1.17+ 的 window_click 包里，客户端要带上「点击后哪些槽变了」以及
// 「点击后光标上拿着什么」。服务端会拿它和真实结果对账，不一致就整窗重发。
// 所以网关在转发点击前，按原版规则在本地先算一遍（pickup / quick-move / swap / throw / pickup-all），
// 把预测结果一起发上去，再把预测后的状态先推给前端，最后以服务端回包为准。
//
// 槽号布局（容器槽，windowId=0）：
//   0 合成输出 | 1-4 合成格 | 5-8 盔甲 | 9-35 主背包 | 36-44 快捷栏 | 45 副手
// 空槽在 1.21.4 协议里必须是 { itemCount: 0 }（传 null 会序列化失败）。
export type RawSlot = { itemCount?: number; itemId?: number; [k: string]: unknown } | null | undefined

export const WINDOW_SLOTS = 46
export const CRAFT_OUTPUT = 0
export const ARMOR_START = 5
export const ARMOR_END = 8
export const MAIN_START = 9
export const MAIN_END = 35
export const HOTBAR_START = 36
export const HOTBAR_END = 44
export const OFFHAND = 45
/** 点击「窗口外」：丢弃光标上的物品 */
export const OUTSIDE = -999

/** 空槽占位（发给服务端的空 Slot 必须是对象，不能是 null） */
export const EMPTY_SLOT: RawSlot = { itemCount: 0 }

export function slotCount(slot: RawSlot): number {
  const c = slot?.itemCount
  return typeof c === 'number' && c > 0 ? c : 0
}

export function slotItemId(slot: RawSlot): number {
  const id = slot?.itemId
  return typeof id === 'number' ? id : 0
}

export function isEmpty(slot: RawSlot): boolean {
  return slotCount(slot) <= 0
}

/** 归一化：把 itemCount<=0 的槽视为 null，数组补足到 46 槽 */
export function normalizeSlots(items: unknown): RawSlot[] {
  const list = Array.isArray(items) ? items : []
  const out: RawSlot[] = new Array(WINDOW_SLOTS).fill(null)
  for (let i = 0; i < WINDOW_SLOTS; i++) {
    const s = list[i] as RawSlot
    out[i] = slotCount(s) > 0 ? s : null
  }
  return out
}

/** 物品身份（忽略数量）：itemId + 组件（附魔/改名等），用于判断能否堆叠 */
function itemKey(slot: RawSlot): string {
  if (isEmpty(slot)) return ''
  const { itemCount: _c, ...rest } = slot as Record<string, unknown>
  return JSON.stringify(rest)
}

export function sameItem(a: RawSlot, b: RawSlot): boolean {
  if (isEmpty(a) || isEmpty(b)) return false
  return slotItemId(a) === slotItemId(b) && itemKey(a) === itemKey(b)
}

/** 克隆并改数量；数量归零返回 null（空槽） */
export function withCount(slot: RawSlot, count: number): RawSlot {
  if (isEmpty(slot) || count <= 0) return null
  return { ...(slot as Record<string, unknown>), itemCount: count } as RawSlot
}

/** 把槽转换成发给服务端的空槽安全的形状 */
export function wireSlot(slot: RawSlot): RawSlot {
  return isEmpty(slot) ? { itemCount: 0 } : (slot as RawSlot)
}

export interface ClickRequest {
  /** 容器槽号；-999 表示窗口外 */
  slot: number
  /** 0 左键 / 1 右键；mode=2 时为快捷栏下标 0-8 */
  button: number
  /** 0 普通点击 / 1 快速移动(Shift) / 2 与快捷栏交换(数字键) / 4 丢弃(Q) / 6 收集(PICKUP_ALL) */
  mode: number
}

export interface ChangedSlot {
  location: number
  item: RawSlot
}

export interface ClickResult {
  slots: RawSlot[]
  cursor: RawSlot
  changedSlots: ChangedSlot[]
  /** 是否真的产生了变化（无变化时不必发给上游） */
  changed: boolean
}

const cloneSlots = (slots: RawSlot[]): RawSlot[] => slots.slice()

/**
 * 按原版规则预测一次窗口点击。
 * 返回新的槽位数组、新的光标物品、以及发生变化的槽（供 window_click.changedSlots 使用）。
 */
export function applyClick(
  slotsIn: RawSlot[],
  cursorIn: RawSlot,
  click: ClickRequest,
  maxStack: (itemId: number) => number,
): ClickResult {
  const slots = cloneSlots(slotsIn)
  let cursor: RawSlot = cursorIn ?? null
  const { slot, button, mode } = click
  const validSlot = slot === OUTSIDE || (Number.isInteger(slot) && slot >= 0 && slot < WINDOW_SLOTS)

  if (!validSlot) return { slots: slotsIn.slice(), cursor: cursorIn ?? null, changedSlots: [], changed: false }

  const stackLimit = (s: RawSlot): number => {
    const n = maxStack(slotItemId(s))
    return Number.isFinite(n) && n > 0 ? n : 64
  }

  switch (mode) {
    // ---------- 普通点击（左/右键） ----------
    case 0: {
      if (slot === OUTSIDE) {
        if (isEmpty(cursor)) break
        const c = slotCount(cursor)
        cursor = withCount(cursor, button === 1 ? c - 1 : 0)
        break
      }
      const cur = slots[slot]
      if (isEmpty(cursor)) {
        if (isEmpty(cur)) break
        const n = slotCount(cur)
        if (button === 1) {
          const take = Math.ceil(n / 2)
          cursor = withCount(cur, take)
          slots[slot] = withCount(cur, n - take)
        } else {
          cursor = cur
          slots[slot] = null
        }
        break
      }
      // 光标上有东西
      if (isEmpty(cur)) {
        if (button === 1) {
          slots[slot] = withCount(cursor, 1)
          cursor = withCount(cursor, slotCount(cursor) - 1)
        } else {
          slots[slot] = cursor
          cursor = null
        }
        break
      }
      if (sameItem(cursor, cur) && slotCount(cur) < stackLimit(cur)) {
        const room = stackLimit(cur) - slotCount(cur)
        const move = button === 1 ? Math.min(1, room) : Math.min(slotCount(cursor), room)
        slots[slot] = withCount(cur, slotCount(cur) + move)
        cursor = withCount(cursor, slotCount(cursor) - move)
        break
      }
      // 不同物品（或已满）：左键交换，右键无操作
      if (button !== 1) {
        slots[slot] = cursor
        cursor = cur
      }
      break
    }

    // ---------- Shift 快速移动 ----------
    case 1: {
      if (slot === OUTSIDE) break
      const src = slots[slot]
      if (isEmpty(src)) break
      const [from, to] = quickMoveRange(slot)
      let left = slotCount(src)
      let item: RawSlot = src
      // 先并入同物品的未满堆
      for (let i = from; i <= to && left > 0; i++) {
        const t = slots[i]
        if (isEmpty(t) || !sameItem(t, item)) continue
        const room = stackLimit(t) - slotCount(t)
        if (room <= 0) continue
        const move = Math.min(room, left)
        slots[i] = withCount(t, slotCount(t) + move)
        left -= move
      }
      // 再放进空槽
      for (let i = from; i <= to && left > 0; i++) {
        if (!isEmpty(slots[i])) continue
        const move = Math.min(stackLimit(item), left)
        slots[i] = withCount(item, move)
        left -= move
      }
      slots[slot] = left > 0 ? withCount(src, left) : null
      break
    }

    // ---------- 数字键：与快捷栏交换 ----------
    case 2: {
      if (slot === OUTSIDE || !isEmpty(cursor)) break
      if (button < 0 || button > 8) break
      const hb = HOTBAR_START + button
      if (slot === hb) break
      const a = slots[slot]
      slots[slot] = slots[hb]
      slots[hb] = a
      break
    }

    // ---------- 丢弃 ----------
    case 4: {
      if (slot === OUTSIDE) {
        if (isEmpty(cursor)) break
        cursor = withCount(cursor, button === 1 ? 0 : slotCount(cursor) - 1)
        break
      }
      const cur = slots[slot]
      if (isEmpty(cur)) break
      slots[slot] = button === 1 ? null : withCount(cur, slotCount(cur) - 1)
      break
    }

    // ---------- 双击收集（把背包里同物品收进光标） ----------
    case 6: {
      if (slot === OUTSIDE) break
      let cur: RawSlot = cursor
      if (isEmpty(cur)) {
        const s = slots[slot]
        if (isEmpty(s)) break
        cur = s
        slots[slot] = null
      } else if (!sameItem(cur, slots[slot]) && !isEmpty(slots[slot])) {
        break
      }
      let total = slotCount(cur)
      const limit = stackLimit(cur)
      for (let i = MAIN_START; i <= HOTBAR_END && total < limit; i++) {
        if (i === slot) continue
        const t = slots[i]
        if (isEmpty(t) || !sameItem(t, cur)) continue
        const move = Math.min(limit - total, slotCount(t))
        total += move
        slots[i] = withCount(t, slotCount(t) - move)
      }
      cursor = withCount(cur, total)
      break
    }

    default:
      break
  }

  // 计算变化槽
  const changedSlots: ChangedSlot[] = []
  for (let i = 0; i < WINDOW_SLOTS; i++) {
    if (!slotEqual(slotsIn[i], slots[i])) changedSlots.push({ location: i, item: wireSlot(slots[i]) })
  }
  const cursorChanged = !slotEqual(cursorIn, cursor)
  return { slots, cursor, changedSlots, changed: changedSlots.length > 0 || cursorChanged }
}

/** Shift 快速移动的目标区间：快捷栏↔主背包；盔甲/副手/合成格→主背包 */
export function quickMoveRange(slot: number): [number, number] {
  if (slot >= HOTBAR_START && slot <= HOTBAR_END) return [MAIN_START, MAIN_END]
  if (slot >= MAIN_START && slot <= MAIN_END) return [HOTBAR_START, HOTBAR_END]
  return [MAIN_START, HOTBAR_END]
}

function slotEqual(a: RawSlot, b: RawSlot): boolean {
  if (isEmpty(a) && isEmpty(b)) return true
  if (isEmpty(a) || isEmpty(b)) return false
  return itemKey(a) === itemKey(b) && slotCount(a) === slotCount(b)
}

/**
 * 玩家背包索引（1.21.2+ 的 set_player_inventory 用）→ 容器槽号：
 * 0-8 快捷栏 → 36-44；9-35 主背包 → 9-35；36-39 盔甲 → 5-8；40 副手 → 45。
 */
export function playerInventoryIndexToContainerSlot(index: number): number | null {
  if (!Number.isInteger(index) || index < 0 || index > 40) return null
  if (index <= 8) return HOTBAR_START + index
  if (index <= 35) return index
  if (index <= 39) return ARMOR_START + (index - 36)
  return OFFHAND
}

/** 容器槽号 → 玩家背包索引（与上面互逆）；不在玩家背包范围内返回 null */
export function containerSlotToPlayerInventoryIndex(slot: number): number | null {
  if (!Number.isInteger(slot)) return null
  if (slot >= HOTBAR_START && slot <= HOTBAR_END) return slot - HOTBAR_START
  if (slot >= MAIN_START && slot <= MAIN_END) return slot
  if (slot >= ARMOR_START && slot <= ARMOR_END) return 36 + (slot - ARMOR_START)
  if (slot === OFFHAND) return 40
  return null
}
