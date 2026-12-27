// 前端 <-> 网关 的应用层消息协议（JSON 文本帧）。与服务端 MC 协议解耦，
// 这样离线演示模式与 live 模式对前端暴露同一套消息。

export type ClientMessage =
  | { type: 'hello'; username: string; version?: string; viewDistance?: number }
  | { type: 'move'; x: number; y: number; z: number; yaw: number; pitch: number; onGround?: boolean }
  | { type: 'chat'; text: string }
  | { type: 'block_set'; x: number; y: number; z: number; id: number; face?: number }
  /** 按住挖掘时序：start 起手（服务端开始累计进度），abort 取消；收尾仍用 block_set(id=0) */
  | { type: 'dig'; x: number; y: number; z: number; id?: number; action: 'start' | 'abort' }
  | { type: 'viewport'; radius: number }
  | { type: 'chunk_request'; cx: number; cz: number }
  /** 切换快捷栏选中槽（0-8），网关转成 held_item_slot 发给上游 */
  | { type: 'select_slot'; index: number }
  /** 背包界面点击：容器槽号（-999=窗口外）、按键（0 左/1 右，mode=2 时为快捷栏 0-8）、模式（0 普通/1 Shift/2 换槽/4 丢弃/6 收集） */
  | { type: 'click_slot'; slot: number; button: number; mode: number }
  | { type: 'ping'; t: number }

export type ParsedMessage = { ok: true; msg: ClientMessage } | { ok: false; error: string }

// 用户名规则贴近官方：3-16 位字母数字下划线
const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

export const MAX_CHAT_LEN = 256

export function parseClientMessage(raw: unknown): ParsedMessage {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 8192) return { ok: false, error: 'bad_frame' }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return { ok: false, error: 'bad_json' }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, error: 'bad_message' }
  const m = data as Record<string, unknown>
  switch (m.type) {
    case 'hello': {
      if (typeof m.username !== 'string' || !USERNAME_RE.test(m.username)) return { ok: false, error: 'bad_username' }
      const version = typeof m.version === 'string' && m.version.length <= 32 ? m.version : undefined
      const viewDistance = int(m.viewDistance) ? Math.min(4, Math.max(1, m.viewDistance)) : undefined
      return { ok: true, msg: { type: 'hello', username: m.username, version, viewDistance } }
    }
    case 'move': {
      if (!num(m.x) || !num(m.y) || !num(m.z) || !num(m.yaw) || !num(m.pitch)) return { ok: false, error: 'bad_move' }
      // 离线演示世界有限范围，超出直接拒绝，防异常坐标
      if (Math.abs(m.x) > 32000 || Math.abs(m.z) > 32000 || m.y < -64 || m.y > 320) return { ok: false, error: 'move_out_of_range' }
      return {
        ok: true,
        msg: { type: 'move', x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: m.pitch, onGround: m.onGround === true },
      }
    }
    case 'chat': {
      if (typeof m.text !== 'string') return { ok: false, error: 'bad_chat' }
      const text = m.text.replace(/[\u0000-\u001f\u007f]/g, '').trim()
      if (!text) return { ok: false, error: 'empty_chat' }
      if (text.length > MAX_CHAT_LEN) return { ok: false, error: 'chat_too_long' }
      return { ok: true, msg: { type: 'chat', text } }
    }
    case 'block_set': {
      if (!int(m.x) || !int(m.y) || !int(m.z) || !int(m.id)) return { ok: false, error: 'bad_block_set' }
      // y 范围：1.18+ 主世界 [-64, 320)；离线演示世界是 [0, 128)，由各模式自行再校验
      // 这里放宽到真实服务器范围，否则 live 模式的负 Y 方块无法挖掘/放置
      if (Math.abs(m.x) > 30000000 || Math.abs(m.z) > 30000000 || m.y < -64 || m.y > 320) return { ok: false, error: 'block_out_of_range' }
      if (m.id < 0 || m.id > 255) return { ok: false, error: 'bad_block_id' }
      const face = int(m.face) && m.face >= 0 && m.face <= 5 ? m.face : undefined
      return { ok: true, msg: { type: 'block_set', x: m.x, y: m.y, z: m.z, id: m.id, face } }
    }
    case 'dig': {
      if (!int(m.x) || !int(m.y) || !int(m.z)) return { ok: false, error: 'bad_dig' }
      if (Math.abs(m.x) > 30000000 || Math.abs(m.z) > 30000000 || m.y < -64 || m.y > 320) return { ok: false, error: 'dig_out_of_range' }
      if (m.action !== 'start' && m.action !== 'abort') return { ok: false, error: 'bad_dig_action' }
      const id = int(m.id) && m.id >= 0 && m.id <= 255 ? m.id : undefined
      return { ok: true, msg: { type: 'dig', x: m.x, y: m.y, z: m.z, id, action: m.action } }
    }
    case 'viewport': {
      if (!int(m.radius)) return { ok: false, error: 'bad_viewport' }
      return { ok: true, msg: { type: 'viewport', radius: Math.min(4, Math.max(1, m.radius)) } }
    }
    case 'chunk_request': {
      if (!int(m.cx) || !int(m.cz)) return { ok: false, error: 'bad_chunk_request' }
      // 与 move 的范围一致，防止越界请求放大内存
      if (Math.abs(m.cx) > 2000 || Math.abs(m.cz) > 2000) return { ok: false, error: 'chunk_out_of_range' }
      return { ok: true, msg: { type: 'chunk_request', cx: m.cx, cz: m.cz } }
    }
    case 'select_slot': {
      if (!int(m.index) || m.index < 0 || m.index > 8) return { ok: false, error: 'bad_slot' }
      return { ok: true, msg: { type: 'select_slot', index: m.index } }
    }
    case 'click_slot': {
      // 槽号：容器槽 0..45，或 -999（窗口外丢弃）
      if (!int(m.slot) || (m.slot !== -999 && (m.slot < 0 || m.slot > 45))) return { ok: false, error: 'bad_click_slot' }
      if (!int(m.button) || m.button < 0 || m.button > 8) return { ok: false, error: 'bad_click_button' }
      if (!int(m.mode) || m.mode < 0 || m.mode > 6) return { ok: false, error: 'bad_click_mode' }
      return { ok: true, msg: { type: 'click_slot', slot: m.slot, button: m.button, mode: m.mode } }
    }
    case 'ping': {
      if (!num(m.t)) return { ok: false, error: 'bad_ping' }
      return { ok: true, msg: { type: 'ping', t: m.t } }
    }
    default:
      return { ok: false, error: 'unknown_type' }
  }
}

export type ServerMessage =
  | { type: 'welcome'; mode: 'offline' | 'live'; version: string; protocolVersion: number; seed: number; chunkSize: number; worldHeight: number; minY: number; seaLevel: number; renderRadius: number; player: PlayerState; motd: string; notice: string }
  | { type: 'chunk'; cx: number; cz: number; cols: string; biomes?: string[] }
  | { type: 'players'; players: RemotePlayer[] }
  | { type: 'player_move'; player: RemotePlayer }
  | { type: 'player_leave'; id: string }
  | { type: 'entity_delta'; id: string; dx: number; dy: number; dz: number }
  | { type: 'chat'; from: string; text: string; ts: number }
  | { type: 'block_set'; x: number; y: number; z: number; id: number; by?: string }
  | { type: 'teleport'; x: number; y: number; z: number; yaw: number; pitch: number }
  | { type: 'health'; health: number; food: number; saturation: number }
  | { type: 'gamemode'; mode: number }
  /** 服务器真实世界时间（tick，0..24000），驱动昼夜循环；离线演示模式由前端本地推进 */
  | { type: 'time'; dayTime: number }
  | { type: 'experience'; bar: number; level: number; total: number }
  /** 背包（windowId=0）：slots=快捷栏 36-44；main=主背包 9-35；armor=盔甲 5-8；offhand=副手 45；cursor=光标手持。
   *  live: 完全来自服务器下发；demo: 演示物品，前端必须显式标注 */
  | {
      type: 'inventory'
      source: 'live' | 'demo'
      selected: number
      slots: InventorySlot[]
      main?: InventorySlot[]
      armor?: InventorySlot[]
      offhand?: InventorySlot
      cursor?: InventorySlot
    }
  | { type: 'error'; code: string; message: string }
  | { type: 'pong'; t: number }

/** 单个快捷栏槽；null 表示该槽为空（服务器没给物品就是空手，网关绝不填充） */
export type InventorySlot = {
  id: number
  name: string
  label: string
  count: number
  /** 可放置方块对应的前端调色板 id；非方块无此字段 */
  blockId?: number
} | null

export interface PlayerState { id: string; name: string; x: number; y: number; z: number; yaw: number; pitch: number; onGround?: boolean; entity?: boolean; entityType?: string; skinUrl?: string }
export interface RemotePlayer extends PlayerState { bot?: boolean }
