// 前端 <-> 网关 应用层消息协议（JSON 文本帧）。字段与 gateway/src/protocol/messages.ts 对齐。

export interface PlayerState {
  id: string
  name: string
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  /** 是否为非玩家实体（怪物/动物等），用于前端区分渲染，不伪造为真人玩家 */
  entity?: boolean
  /** 原版实体类型名（如 pig / cow / zombie），用于选择对应的生物模型 */
  entityType?: string
  /** 正版玩家皮肤 URL（网关从 player_info 的 textures 属性解码），缺失时回退默认 Steve 皮肤 */
  skinUrl?: string
}

export interface RemotePlayer extends PlayerState {
  bot?: boolean
}

/** 网关模式：offline=内置演示世界，live=VPS 网关连真实 MC 服务器，paper=Paper 插件中继 */
export type GatewayMode = 'offline' | 'live' | 'paper'

export type ClientMessage =
  | { type: 'hello'; username: string; version?: string; viewDistance?: number }
  | { type: 'move'; x: number; y: number; z: number; yaw: number; pitch: number; onGround?: boolean }
  | { type: 'chat'; text: string }
  | { type: 'block_set'; x: number; y: number; z: number; id: number; face?: number }
  /** 按住挖掘时序：start 起手 / abort 取消（收尾仍发 block_set id=0） */
  | { type: 'dig'; x: number; y: number; z: number; id?: number; action: 'start' | 'abort' }
  | { type: 'viewport'; radius: number }
  | { type: 'chunk_request'; cx: number; cz: number }
  | { type: 'select_slot'; index: number }
  /** 背包界面点击：容器槽号（-999=窗口外）、按键（0 左/1 右，mode=2 时为快捷栏 0-8）、模式（0 普通/1 Shift/2 换槽/4 丢弃/6 收集） */
  | { type: 'click_slot'; slot: number; button: number; mode: number }
  | { type: 'ping'; t: number }

/** 快捷栏槽：完全来自服务器背包数据（window_items / set_slot）；null = 空槽 */
export interface ItemStackInfo {
  id: number
  name: string
  label: string
  count: number
  /** 可放置方块的前端调色板 id；非方块物品没有该字段 */
  blockId?: number
}

export type ServerMessage =
  | {
      type: 'welcome'
      mode: GatewayMode
      version: string
      protocolVersion: number
      seed: number
      chunkSize: number
      worldHeight: number
      minY: number
      seaLevel: number
      renderRadius: number
      /** Paper 插件模式才会带：区块窗口基座与世界总高度 */
      baseY?: number
      fullHeight?: boolean
      player: PlayerState
      motd: string
      notice: string
    }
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
  /** 服务器真实世界时间（tick，0..24000）；离线演示模式由前端本地推进 */
  | { type: 'time'; dayTime: number }
  | { type: 'experience'; bar: number; level: number; total: number }
  | {
      type: 'inventory'
      source: 'live' | 'demo'
      selected: number
      /** 快捷栏 9 格（容器槽 36-44） */
      slots: (ItemStackInfo | null)[]
      /** 主背包 27 格（容器槽 9-35） */
      main?: (ItemStackInfo | null)[]
      /** 盔甲 4 格（容器槽 5-8） */
      armor?: (ItemStackInfo | null)[]
      /** 副手（容器槽 45） */
      offhand?: ItemStackInfo | null
      /** 光标手持物品 */
      cursor?: ItemStackInfo | null
    }
  | { type: 'error'; code: string; message: string }
  | { type: 'pong'; t: number }

export function parseServerMessage(raw: string): ServerMessage | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const m = data as { type?: unknown }
  if (typeof m.type !== 'string') return null
  return data as ServerMessage
}
