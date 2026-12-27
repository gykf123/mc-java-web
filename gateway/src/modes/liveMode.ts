// 真实服务器模式（live）：每个浏览器会话对应一条独立的 MC TCP 连接。
// 安全约束：目标 host/port 只来自网关环境变量（MC_HOST/MC_PORT），前端无法指定，
// 避免网关被当成任意 TCP 跳板（SSRF）。前端只发输入，网关转发协议事件。
import { createRequire } from 'node:module'
import type { Client } from 'minecraft-protocol'
import { SEA_LEVEL, CHUNK_SIZE, WORLD_HEIGHT, BLOCK_NAMES } from '../world/blocks.js'
import { rleEncode, u8ToBase64 } from '../world/world.js'
import { blocksToVoxels, chunkBiomes, stateIdToPalette, type ChunkLike } from '../world/liveChunk.js'
import { createItemCodec, type ItemCodec } from '../world/items.js'
import { normalizeSelectedSlot } from '../world/hotbar.js'
import {
  applyClick,
  EMPTY_SLOT,
  normalizeSlots,
  OUTSIDE,
  playerInventoryIndexToContainerSlot,
  slotCount,
  WINDOW_SLOTS,
  wireSlot,
  type RawSlot,
} from '../world/inventory.js'
import type { ClientMessage, PlayerState, RemotePlayer, ServerMessage, InventorySlot } from '../protocol/messages.js'
import { parseSkinUrl, type GameProfileProperty } from '../protocol/skin.js'
import type { SessionSink } from './offlineMode.js'

const require = createRequire(import.meta.url)
// minecraft-protocol 为 CJS 包，用 require 拿到工厂函数，避免 ESM 默认导入差异
const mcProtocol = require('minecraft-protocol') as typeof import('minecraft-protocol')
const prismarineChunk = require('prismarine-chunk') as (v: string) => new (o: { minY: number; worldHeight: number }) => ChunkLike
const prismarineNbt = require('prismarine-nbt') as { simplify: (n: unknown) => unknown }
const prismarineChat = require('prismarine-chat') as (v: string) => new (m: unknown) => { toString(): string }
const mcData = require('minecraft-data') as (v: string) => {
  entities?: Record<number, { name: string; displayName?: string }>
  blocksByName?: Record<string, { hardness?: number; material?: string }>
  itemsByName?: Record<string, { id: number }>
  materials?: Record<string, Record<number, number> | undefined>
}

export const LIVE_NOTICE = '已连接真实 Minecraft 服务器（离线登录 offline 模式）'

/** 1.21.2+ 才有 player_loaded（客户端地形加载完成回执）；旧版本发送会因未知包名抛错 */
export function supportsPlayerLoaded(version: string): boolean {
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(version)
  if (!m) return false
  const major = Number(m[1])
  const minor = Number(m[2])
  const patch = Number(m[3] ?? 0)
  if (major !== 1) return major > 1
  if (minor !== 21) return minor > 21
  return patch >= 2
}

/** 递增的方块操作序列号（1.21.2+ 服务端用它确认方块变更预测，0 会被当作未确认） */
function nextDigSeq(s: { digSeq: number }): number {
  s.digSeq = (s.digSeq + 1) % 2147483647
  return s.digSeq
}

/**
 * 估算原版生存服务器破坏方块所需毫秒数（≈ prismarine-block 的 digTime）。
 * 前端进度条仅为手感预览，真正的 block_dig status=2 必须等够服务器累计的破坏进度，
 * 否则服务端会忽略这次收尾（表现就是「挖了很久不掉方块」）。
 */
export function vanillaDigMs(version: string, paletteId: number | undefined, heldItemName: string | undefined, onGround = true): number {
  const data = mcData(version)
  const name = paletteId === undefined ? undefined : BLOCK_NAMES[paletteId]
  const block = name ? data.blocksByName?.[name] : undefined
  if (!block || typeof block.hardness !== 'number') return 1600
  if (block.hardness < 0) return Infinity
  const item = heldItemName ? data.itemsByName?.[heldItemName] : undefined
  const multipliers = block.material ? data.materials?.[block.material] : undefined
  const speed = item && multipliers ? (multipliers[item.id] ?? 1) : 1
  const canHarvest = Boolean(item && multipliers && multipliers[item.id] !== undefined)
  // 原版：离地挖掘有 5 倍减速惩罚
  const effectiveSpeed = onGround ? speed : speed / 5
  const delta = effectiveSpeed / block.hardness / (canHarvest ? 30 : 100)
  if (delta >= 1) return 50
  return Math.ceil(1 / delta) * 50
}

interface LiveSession {
  id: string
  name: string
  sink: SessionSink
  client: Client
  state: PlayerState
  viewRadius: number
  known: Set<string>
  /** 待发送区块队列：避免一次性把 49 个区块同步转换卡住事件循环 */
  queue: Array<{ cx: number; cz: number; data: Buffer }>
  draining: boolean
  lastMoveAt: number
  lastChatAt: number
  /** 已收到 login 事件（握手完成，可向服务器发包） */
  ready: boolean
  /** 剩余重试次数（休眠服务器：首次连接可能被立即断开，需重试唤醒） */
  retriesLeft: number
  /** 会话已彻底关闭，不再重连 */
  closed: boolean
  timer: NodeJS.Timeout | null
  /** 玩家背包 windowId=0 的原始槽位（46 槽，保持上游原始 Slot 结构，供 window_click 预测与回写） */
  rawSlots: RawSlot[]
  /** 光标手持物品（原始 Slot） */
  rawCursor: RawSlot
  /** 容器状态号（window_items / set_slot 下发），window_click 需原样带回 */
  stateId: number
  /** 服务器当前选中的快捷栏槽 0-8 */
  selectedSlot: number
  /** 1.21.2+ 的 block_dig/block_place 递增序列号（服务端据此确认方块变更预测） */
  digSeq: number
  /** 当前按住挖掘的方块（dig start 记录；block_set(id=0) 或 dig abort 结束） */
  digTarget: { x: number; y: number; z: number } | null
  /** 兜底挖掘计时器：未收到 dig start 时直接 block_set(id=0) 的自动化路径 */
  digTimer: NodeJS.Timeout | null
  /** position_look 心跳：Paper 1.21.4 只在持续收到位置包时推进挖掘/游泳等玩家 tick */
  moveHeartbeat: NodeJS.Timeout | null
  /** tick_end 心跳：1.21.2+ 客户端每 tick 的结束回执；缺失会让服务端回滚 block_place（挖掘不受影响） */
  tickEndHeartbeat: NodeJS.Timeout | null
  /** 原版心跳组合：position（位置 tick）/ look（视角 tick），与 tick_end 一起驱动服务端方块放置预测 */
  poseHeartbeat: NodeJS.Timeout | null
}

export interface LiveModeOptions {
  host: string
  port: number
  version: string
  renderRadius: number
  /** 上游握手超时（毫秒）；休眠服务器唤醒需 ≥60000 */
  connectTimeoutMs?: number
  /** 握手阶段被断开/超时后的最大重试次数（不含首次） */
  maxRetries?: number
  /** 打开 minecraft-protocol 的原始错误输出（排障用，MC_DEBUG_UPSTREAM=1） */
  debugUpstream?: boolean
}

/** 上游 1.20+ 世界高度与 minY（真实服务器固定为 -64..320），用于构造 prismarine-chunk */
const LIVE_MIN_Y = -64
const LIVE_WORLD_HEIGHT = 384
/**
 * 发给前端的区块窗口：0..127（与前端 WORLD_HEIGHT=128 / 起点 0 对齐，见 docs/ARCHITECTURE.md 9.3/9.4）。
 * 前端体素缓存是定长 16*128*16，直接推 384 高负载会被丢弃 → 地形全空、玩家穿地。
 */
export const LIVE_WINDOW = { baseY: 0, height: WORLD_HEIGHT, minY: 0 }

export class LiveMode {
  private sessions = new Map<string, LiveSession>()
  private readonly opts: LiveModeOptions
  private readonly Chunk: new (o: { minY: number; worldHeight: number }) => ChunkLike
  private readonly ChatMessage: new (m: unknown) => { toString(): string }
  private readonly items: ItemCodec
  private readonly entityNames: Map<number, string>

  constructor(opts: LiveModeOptions) {
    this.opts = opts
    this.Chunk = prismarineChunk(opts.version)
    this.ChatMessage = prismarineChat(opts.version)
    this.items = createItemCodec(opts.version)
    const ents = mcData(opts.version).entities ?? {}
    this.entityNames = new Map(Object.entries(ents).map(([id, e]) => [Number(id), e.name]))
  }

  get size(): number {
    return this.sessions.size
  }

  sessionCount(): number {
    return this.sessions.size
  }

  join(id: string, name: string, sink: SessionSink, viewDistance?: number): void {
    if (!this.opts.host) {
      sink.send({ type: 'error', code: 'no_target', message: '网关未配置 MC_HOST，无法连接真实服务器' })
      sink.close(1011, 'no_target')
      return
    }
    const viewRadius = Math.min(this.opts.renderRadius, Math.max(1, viewDistance ?? this.opts.renderRadius))
    const state: PlayerState = { id, name, x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true }
    const s: LiveSession = {
      id, name, sink, client: null as unknown as Client, state, viewRadius,
      known: new Set(), queue: [], draining: false,
      lastMoveAt: 0, lastChatAt: 0,
      ready: false, retriesLeft: this.opts.maxRetries ?? 4, closed: false, timer: null,
      rawSlots: new Array<RawSlot>(WINDOW_SLOTS).fill(null), rawCursor: null, stateId: 0, selectedSlot: 0,
      digSeq: 0, digTarget: null, digTimer: null, moveHeartbeat: null, tickEndHeartbeat: null, poseHeartbeat: null,
    }
    this.sessions.set(id, s)
    this.connect(s)
  }

  /** 建立（或重建）到上游 MC 服务器的 TCP 会话 */
  private connect(s: LiveSession): void {
    const timeoutMs = this.opts.connectTimeoutMs ?? 60000
    const client = mcProtocol.createClient({
      host: this.opts.host,
      port: this.opts.port,
      username: s.name,
      auth: 'offline',
      version: this.opts.version,
      hideErrors: !this.opts.debugUpstream,
      keepAlive: true,
      // closeTimeout 控制断线后等待上游关闭的最长时间；整体握手超时由下方 timer 兜底
      closeTimeout: timeoutMs,
      checkTimeoutInterval: 30000,
    })
    s.client = client
    // 1.21.4 服务器（含反挂机插件）会高频下发 play ping，原版客户端收到必须回 pong；
    // 不回包时服务端约 60 秒后以 disconnect.timeout 踢出（keep_alive 自动应答无效）
    client.on('ping', (packet: { id: number }) => {
      if (s.closed || s.client !== client) return
      try { client.write('pong', { id: packet.id }) } catch { /* 连接正在关闭 */ }
    })
    let settled = false
    // 超时守护：connectTimeout 只覆盖 TCP 建连，休眠服务器在握手阶段可能长久无响应，这里兜底
    s.timer = setTimeout(() => {
      if (settled || s.closed) return
      this.failHandshake(s, client, 'connect_timeout')
    }, timeoutMs + 5000)

    client.on('login', (packet: { entityId: number; worldName?: string; viewDistance?: number }) => {
      if (s.closed || s.client !== client) return
      settled = true
      s.ready = true
      if (s.timer) { clearTimeout(s.timer); s.timer = null }
      s.state.id = String(packet.entityId)
      s.sink.send({
        type: 'welcome',
        mode: 'live',
        version: this.opts.version,
        protocolVersion: 0,
        seed: 0,
        chunkSize: CHUNK_SIZE,
        worldHeight: LIVE_WINDOW.height,
        minY: LIVE_WINDOW.minY,
        seaLevel: SEA_LEVEL,
        renderRadius: s.viewRadius,
        player: s.state,
        motd: `${this.opts.host}:${this.opts.port}`,
        notice: LIVE_NOTICE,
      })
      s.sink.send({ type: 'players', players: [] })
      // 登录成功后先声明「背包尚未同步」：全空，前端据此显示空手，绝不使用任何本地默认物品
      this.sendInventory(s)
      s.retriesLeft = 0
      // 1.21.2+：回执「地形已加载」。不发这个包时服务端会一直把玩家当加载中，
      // 移动与挖掘/放置都被按「不在该位置」丢弃（Paper 1.21.4 实测：只能聊天，挖不动方块）
      if (supportsPlayerLoaded(this.opts.version)) {
        try {
          client.write('player_loaded', {})
        } catch {
          /* 协议不支持时忽略 */
        }
      }
    })

    // 整个背包同步（window_items）：windowId=0 是玩家背包，容器槽 0..45（含盔甲/主背包/快捷栏/副手）
    client.on('window_items', (p: { windowId?: number; stateId?: number; items?: unknown[]; carriedItem?: unknown }) => {
      if (s.client !== client || s.closed) return
      if ((p.windowId ?? 0) !== 0) return
      if (typeof p.stateId === 'number') s.stateId = p.stateId
      s.rawSlots = normalizeSlots(p.items)
      s.rawCursor = slotCount(p.carriedItem as RawSlot) > 0 ? (p.carriedItem as RawSlot) : null
      this.sendInventory(s)
    })

    // 单槽更新（set_slot）：任意容器槽；windowId=-1 / slot=-1 表示光标手持（1.20.2~1.21.1 的约定）
    client.on('set_slot', (p: { windowId?: number; stateId?: number; slot?: number; item?: unknown }) => {
      if (s.client !== client || s.closed) return
      if (typeof p.stateId === 'number') s.stateId = p.stateId
      if ((p.windowId ?? 0) !== 0) {
        if (p.windowId === -1 || p.slot === -1) {
          s.rawCursor = slotCount(p.item as RawSlot) > 0 ? (p.item as RawSlot) : null
          this.sendInventory(s)
        }
        return
      }
      const slot = p.slot ?? -1
      if (!Number.isInteger(slot) || slot < 0 || slot >= WINDOW_SLOTS) return
      s.rawSlots[slot] = slotCount(p.item as RawSlot) > 0 ? (p.item as RawSlot) : null
      this.sendInventory(s)
    })

    // 光标更新（set_cursor_item，1.21.2+ 单槽同步用）
    client.on('set_cursor_item', (p: { contents?: unknown }) => {
      if (s.client !== client || s.closed) return
      s.rawCursor = slotCount(p.contents as RawSlot) > 0 ? (p.contents as RawSlot) : null
      this.sendInventory(s)
    })

    // 玩家背包索引更新（set_player_inventory，1.21.2+ 单槽同步用）：映射回容器槽 0..45
    client.on('set_player_inventory', (p: { slotId?: number; contents?: unknown }) => {
      if (s.client !== client || s.closed) return
      const containerSlot = playerInventoryIndexToContainerSlot(p.slotId ?? -1)
      if (containerSlot === null) return
      s.rawSlots[containerSlot] = slotCount(p.contents as RawSlot) > 0 ? (p.contents as RawSlot) : null
      this.sendInventory(s)
    })

    // 服务器切换玩家手持槽（例如被其它系统改写），同步给前端
    client.on('held_item_slot', (p: { slot?: number }) => {
      if (s.client !== client || s.closed) return
      const slot = normalizeSelectedSlot(p.slot)
      if (slot === null) return
      s.selectedSlot = slot
      this.sendInventory(s)
    })

    client.on('map_chunk', (packet: { x: number; z: number; chunkData: Buffer }) => {
      if (s.client !== client) return
      this.enqueueChunk(s, packet.x, packet.z, packet.chunkData)
    })

    // 1.20.1–1.21.4 单方块变更（挖掘、放置、他人改动均走此包）；
    // 不转发时前端画面会停留在旧方块，出现「挖掉了却还挡路」。
    const onBlockChange = (p: { location: { x: number; y: number; z: number }; type?: number; blockState?: number }) => {
      const stateId = p.type ?? p.blockState
      if (typeof stateId !== 'number' || !p.location) return
      const d = s.digTarget
      if (stateId === 0 && d && d.x === p.location.x && d.y === p.location.y && d.z === p.location.z) {
        // 服务器确认方块已破坏：清掉待发的 status 2，避免影响下一次挖掘序列号
        if (s.digTimer) { clearTimeout(s.digTimer); s.digTimer = null }
        s.digTarget = null
      }
      s.sink.send({
        type: 'block_set',
        x: p.location.x, y: p.location.y, z: p.location.z,
        id: stateIdToPalette(stateId, this.opts.version),
      })
    }
    client.on('block_change', onBlockChange)
    client.on('block_update', onBlockChange as never)

    client.on('position', (p: { x: number; y: number; z: number; yaw: number; pitch: number; flags?: number | { _value?: number }; teleportId?: number }) => {
      // flags 的 0x08/0x10 表示 yaw/pitch 是相对增量，此时不能把 0 当成绝对视角覆盖输入框
      const flagBits = typeof p.flags === 'number' ? p.flags : (p.flags?._value ?? 0)
      const yawAbsolute = (flagBits & 0x08) === 0
      const pitchAbsolute = (flagBits & 0x10) === 0
      const prev = { ...s.state }
      const yaw = yawAbsolute ? p.yaw : prev.yaw
      const pitch = pitchAbsolute ? p.pitch : prev.pitch
      // 只有明显跨位置（传送/重生）才硬同步给前端；Paper 会高频发小幅位置纠偏，
      // 若每次都下发 teleport，会把玩家视角重置为 0° 并打断瞄准与挖掘。
      const majorTeleport = Math.hypot(p.x - prev.x, p.z - prev.z) > 2 || Math.abs(p.y - prev.y) > 4
      if (majorTeleport) {
        Object.assign(s.state, { x: p.x, y: p.y, z: p.z, yaw, pitch })
        s.sink.send({ type: 'teleport', x: p.x, y: p.y, z: p.z, yaw, pitch })
        this.abortDig(s)
      } else {
        s.state.x = p.x
        s.state.y = p.y
        s.state.z = p.z
      }
      // 确认传送：不回 teleport_confirm 时服务端会一直挂起等待，并丢弃后续移动包
      if (typeof p.teleportId === 'number') {
        try {
          client.write('teleport_confirm', { teleportId: p.teleportId })
        } catch {
          /* 协议差异时忽略 */
        }
      }
      // 收到服务器权威出生坐标后才启动 position_look 心跳：
      // 提前发 (0,0,0) 会被 Paper 判为瞬间移动并踢出（Flying is not enabled）。
      // 站定挖掘时前端不产生 move 消息，但没有持续 position_look 时 Paper 1.21.4 不会累计破坏进度。
      if (!s.moveHeartbeat) {
        s.moveHeartbeat = setInterval(() => {
          if (s.closed || s.client !== client) return
          try {
            client.write('position_look', {
              x: s.state.x, y: s.state.y, z: s.state.z,
              yaw: s.state.yaw, pitch: s.state.pitch,
              // MovementFlags 是位域对象；传数字 1 会被序列化成 0（始终视为空中，挖掘降速 5 倍）
              flags: { onGround: s.state.onGround === true },
            })
          } catch {
            /* 上游已断开：由 end/error 事件清理 */
          }
        }, 100)
      }
      // 1.21.2+ 服务端靠客户端每 tick 的 tick_end + look/position 推进方块放置预测；
      // 缺失时 block_place 会被确认 sequence 后静默回滚（背包不扣、无 block_change）。
      if (supportsPlayerLoaded(this.opts.version) && !s.tickEndHeartbeat) {
        s.tickEndHeartbeat = setInterval(() => {
          if (s.closed || s.client !== client) return
          try {
            client.write('tick_end', {})
            client.write('look', {
              yaw: s.state.yaw, pitch: s.state.pitch,
              flags: { onGround: s.state.onGround === true },
            })
          } catch {
            /* 上游已断开：由 end/error 事件清理 */
          }
        }, 50)
        s.poseHeartbeat = setInterval(() => {
          if (s.closed || s.client !== client) return
          try {
            client.write('position', {
              x: s.state.x, y: s.state.y, z: s.state.z,
              flags: { onGround: s.state.onGround === true },
            })
          } catch {
            /* 上游已断开：由 end/error 事件清理 */
          }
        }, 1000)
      }
    })

    client.on('player_info', (packet: { action: number; data: Array<{ uuid: string; player?: { name: string; properties?: GameProfileProperty[] }; gamemode?: number }> }) => {
      const players: RemotePlayer[] = packet.data
        .filter((d) => d.player?.name && d.uuid !== s.state.id)
        .map((d) => {
          // 正版玩家带 textures 属性（base64 JSON），解出皮肤 URL 供前端加载；离线玩家没有则留空
          const skinUrl = parseSkinUrl(d.player!.properties)
          return {
            id: d.uuid,
            name: d.player!.name,
            x: 0, y: 0, z: 0, yaw: 0, pitch: 0,
            ...(skinUrl ? { skinUrl } : {}),
          }
        })
      if (players.length) s.sink.send({ type: 'players', players })
    })

    // 1.20.4+ / 1.21.4：非玩家生物走 spawn_entity（type 为实体类型 varint），
    // 玩家走 player_info；1.20.3 之前才有 named_entity_spawn。两者都兼容。
    client.on('spawn_entity', (p: { entityId: number; type: number; x: number; y: number; z: number; yaw?: number; pitch?: number }) => {
      const entityType = this.entityNames.get(p.type) ?? `entity_${p.type}`
      s.sink.send({
        type: 'player_move',
        player: {
          id: String(p.entityId), name: entityType, x: p.x, y: p.y, z: p.z,
          yaw: ((p.yaw ?? 0) * 360) / 256, pitch: ((p.pitch ?? 0) * 360) / 256,
          entity: true, entityType,
        },
      })
    })

    client.on('named_entity_spawn', (p: { entityId: number; playerUUID?: string; type?: number; x: number; y: number; z: number; yaw: number; pitch: number }) => {
      const isEntity = !p.playerUUID
      const entityType = p.type !== undefined ? (this.entityNames.get(p.type) ?? `entity_${p.type}`) : undefined
      s.sink.send({
        type: 'player_move',
        player: {
          id: p.playerUUID || String(p.entityId), name: p.playerUUID?.slice(0, 8) ?? entityType ?? 'player',
          x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, entity: isEntity, entityType,
        },
      })
    })

    client.on('entity_teleport', (p: { entityId: number; x: number; y: number; z: number; yaw: number; pitch: number }) => {
      s.sink.send({
        type: 'player_move',
        player: { id: String(p.entityId), name: '', x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch },
      })
    })

    // 1.21.4 的 rel_entity_move / entity_move_look 位移单位是 1/4096 格（i16），须换算成格
    const REL_UNIT = 1 / 4096
    client.on('rel_entity_move', (p: { entityId: number; dX: number; dY: number; dZ: number }) => {
      s.sink.send({
        type: 'entity_delta',
        id: String(p.entityId),
        dx: p.dX * REL_UNIT, dy: p.dY * REL_UNIT, dz: p.dZ * REL_UNIT,
      })
    })
    client.on('entity_move_look', (p: { entityId: number; dX: number; dY: number; dZ: number; yaw?: number }) => {
      s.sink.send({
        type: 'entity_delta',
        id: String(p.entityId),
        dx: p.dX * REL_UNIT, dy: p.dY * REL_UNIT, dz: p.dZ * REL_UNIT,
      })
    })

    client.on('entity_destroy', (p: { entityIds: number[] }) => {
      for (const eid of p.entityIds) s.sink.send({ type: 'player_leave', id: String(eid) })
    })

    client.on('system_chat', (p: { content: unknown; isActionBar?: boolean }) => {
      // 1.20.3+ 的聊天内容是 anonymousNbt（{type:'compound',value:{...}}），需先 simplify 再交给 prismarine-chat
      const text = this.toPlainText(p.content)
      if (!text.trim()) return
      s.sink.send({ type: 'chat', from: '服务器', text, ts: Date.now() })
    })

    client.on('player_chat', (p: { plainMessage?: string; senderUuid?: string; networkName?: unknown }) => {
      const from = this.toPlainText(p.networkName).trim() || p.senderUuid?.slice(0, 8) || '玩家'
      s.sink.send({ type: 'chat', from, text: p.plainMessage ?? '', ts: Date.now() })
    })

    client.on('update_health', (p: { health: number; food: number; foodSaturation: number }) => {
      s.sink.send({ type: 'health', health: p.health, food: p.food, saturation: p.foodSaturation })
    })

    client.on('game_state_change', (p: { reason: number; gameMode: number }) => {
      // reason 3 = 切换游戏模式
      if (p.reason === 3) s.sink.send({ type: 'gamemode', mode: p.gameMode })
    })

    client.on('experience', (p: { experienceBar: number; level: number; totalExperience: number }) => {
      // 1.21.4 经验包：experienceBar 为 0..1 的当前等级进度，level 为等级，totalExperience 为累计经验
      s.sink.send({ type: 'experience', bar: p.experienceBar, level: p.level, total: p.totalExperience })
    })

    client.on('update_time', (p: { age?: number | bigint; time?: number | bigint; tickDayTime?: boolean }) => {
      // 1.21.4 的 update_time：tickDayTime=true 时 time 是 0..24000 的世界 tick；
      // tickDayTime=false 时 time 是 0..1 的一天比例（需乘 24000），age 始终是累计 tick。
      // 前端按 20 tick/s 本地插值推进，无需服务器高频下发。
      let ticks: number
      if (p.tickDayTime === false && p.time !== undefined) {
        ticks = Number(p.time) * 24000
      } else {
        const raw = p.time ?? p.age ?? 0
        ticks = typeof raw === 'bigint' ? Number(raw % 24000n) : Number(raw)
      }
      if (!Number.isFinite(ticks)) return
      const dayTime = ((ticks % 24000) + 24000) % 24000
      s.sink.send({ type: 'time', dayTime })
    })

    client.on('kick_disconnect', (p: { reason: unknown }) => {
      if (s.client !== client || s.closed) return
      const reason = this.toPlainText(p.reason).trim() || '（服务器未提供原因）'
      if (!settled && s.retriesLeft > 0) {
        // 握手阶段被踢（休眠中的服务器会直接断开并提示唤醒），走重试
        this.failHandshake(s, client, `kicked: ${reason}`)
        return
      }
      s.sink.send({ type: 'error', code: 'kicked', message: reason })
      this.close(s, 1000, 'kicked')
    })

    client.on('end', (reason?: string) => {
      if (s.client !== client || s.closed) return
      if (!settled) {
        this.failHandshake(s, client, `closed_before_login(${reason ?? 'no_reason'})`)
        return
      }
      this.close(s, 1000, 'server_closed')
    })
    client.on('error', (err: Error) => {
      if (s.client !== client || s.closed) return
      if (!settled) {
        this.failHandshake(s, client, err.message)
        return
      }
      s.sink.send({ type: 'error', code: 'upstream_error', message: err.message })
      this.close(s, 1011, 'upstream_error')
    })
  }

  /** 握手未完成就断开：有重试次数则退避重连，否则报错并关闭会话 */
  private failHandshake(s: LiveSession, client: Client, reason: string): void {
    if (s.closed || s.client !== client) return
    if (s.timer) { clearTimeout(s.timer); s.timer = null }
    try { client.end('handshake_failed') } catch { /* 已断开 */ }
    if (s.retriesLeft > 0) {
      s.retriesLeft -= 1
      const delay = 3000
      s.sink.send({ type: 'error', code: 'upstream_retry', message: `上游握手未完成（${reason}），${delay / 1000}s 后重试（剩余 ${s.retriesLeft} 次）；休眠服务器首次连接可能需要唤醒` })
      s.timer = setTimeout(() => {
        s.timer = null
        if (!s.closed) this.connect(s)
      }, delay)
      return
    }
    s.sink.send({ type: 'error', code: 'upstream_handshake_failed', message: `无法完成到 ${this.opts.host}:${this.opts.port} 的登录：${reason}` })
    this.close(s, 1011, 'upstream_handshake_failed')
  }

  handle(id: string, msg: ClientMessage): void {
    const s = this.sessions.get(id)
    if (!s || s.closed) return
    // 握手未完成（登录前/重试中）不向上游写游戏包，否则会因客户端处于 login 状态而报错
    if (!s.ready) {
      if (msg.type !== 'ping' && msg.type !== 'viewport') {
        s.sink.send({ type: 'error', code: 'not_ready', message: '正在连接上游服务器（休眠服务器可能需要唤醒），请稍候再操作' })
      }
      return
    }
    switch (msg.type) {
      case 'move': {
        const now = Date.now()
        const lookChanged = Math.abs(msg.yaw - s.state.yaw) > 0.01 || Math.abs(msg.pitch - s.state.pitch) > 0.01
        const groundChanged = (msg.onGround === true) !== (s.state.onGround === true)
        if (!lookChanged && !groundChanged && now - s.lastMoveAt < 50) return
        s.lastMoveAt = now
        Object.assign(s.state, { x: msg.x, y: msg.y, z: msg.z, yaw: msg.yaw, pitch: msg.pitch, onGround: msg.onGround === true })
        // 1.19+ 的 position_look 用 flags(MovementFlags) 位掩码表示 onGround，1.21.4 无 onGround 字段
        s.client.write('position_look', {
          x: msg.x, y: msg.y, z: msg.z, yaw: msg.yaw, pitch: msg.pitch,
          flags: { onGround: msg.onGround === true },
        })
        break
      }
      case 'chat': {
        const now = Date.now()
        if (now - s.lastChatAt < 500) return
        s.lastChatAt = now
        // 以 / 开头走 chat_command（服务端命令如 /login、/register 只需 command 字段，且不受聊天签名限制）
        if (msg.text.startsWith('/')) {
          s.client.write('chat_command', { command: msg.text.slice(1) })
        } else {
          s.client.write('chat_message', {
            message: msg.text,
            timestamp: BigInt(Date.now()),
            salt: 0n,
            signature: null,
            offset: 0,
            acknowledged: Buffer.alloc(3),
          })
        }
        break
      }
      case 'dig': {
        // 按住挖掘的原版时序：start（status 0）→ 等够服务器破坏时间 → status 2 收尾；abort 发 status 1
        if (msg.action === 'start') {
          this.abortDig(s)
          const target = { x: msg.x, y: msg.y, z: msg.z }
          s.digTarget = target
          const held = this.decodeSlot(s.rawSlots[36 + s.selectedSlot])
          const holdMs = vanillaDigMs(this.opts.version, msg.id, held?.name, s.state.onGround !== false)
          s.client.write('block_dig', { status: 0, location: target, face: 1, sequence: nextDigSeq(s) })
          if (isFinite(holdMs)) {
            s.digTimer = setTimeout(() => {
              s.digTimer = null
              if (s.closed || !s.digTarget || s.digTarget.x !== target.x || s.digTarget.y !== target.y || s.digTarget.z !== target.z) return
              s.digTarget = null
              try {
                s.client.write('block_dig', { status: 2, location: target, face: 1, sequence: nextDigSeq(s) })
              } catch {
                /* 上游已断开：忽略 */
              }
            }, Math.max(120, holdMs + 200))
          }
        } else if (s.digTarget && s.digTarget.x === msg.x && s.digTarget.y === msg.y && s.digTarget.z === msg.z) {
          this.abortDig(s)
        }
        break
      }
      case 'block_set': {
        // 真实服务器：id === 0 视为挖掘收尾，其他视为在目标方块相邻面放置
        if (msg.id === 0) {
          if (s.digTarget && s.digTarget.x === msg.x && s.digTarget.y === msg.y && s.digTarget.z === msg.z) {
            // 正常 dig start 流程由定时器按服务端真实耗时收尾；前端预测提前结束时不重复发 status 2
            break
          }
          // 兜底：自动化/E2E 直接发 block_set(id=0) 时，起手后保持一段时间再收尾
          s.client.write('block_dig', { status: 0, location: { x: msg.x, y: msg.y, z: msg.z }, face: 1, sequence: nextDigSeq(s) })
          if (s.digTimer) clearTimeout(s.digTimer)
          s.digTimer = setTimeout(() => {
            s.digTimer = null
            if (s.closed) return
            try {
              s.client.write('block_dig', { status: 2, location: { x: msg.x, y: msg.y, z: msg.z }, face: 1, sequence: nextDigSeq(s) })
            } catch {
              /* 上游已断开：忽略 */
            }
          }, 1600)
        } else {
          // 原版 block_place 的 location 是「被点击的方块」，direction 是命中面；
          // 前端传来的是相邻放置坐标 + 面号，这里按法线回退一格还原被点击方块。
          const normals: Record<number, [number, number, number]> = {
            0: [0, -1, 0], 1: [0, 1, 0], 2: [0, 0, -1], 3: [0, 0, 1], 4: [-1, 0, 0], 5: [1, 0, 0],
          }
          const face = msg.face ?? 1
          const [nx, ny, nz] = normals[face] ?? normals[1]
          s.client.write('block_place', {
            hand: 0,
            location: { x: msg.x - nx, y: msg.y - ny, z: msg.z - nz },
            direction: face,
            cursorX: 0.5, cursorY: 0.5, cursorZ: 0.5,
            insideBlock: false,
            // 1.21.4 新增字段；缺省会触发序列化错误
            worldBorderHit: false,
            sequence: nextDigSeq(s),
          })
        }
        break
      }
      case 'viewport': {
        s.viewRadius = msg.radius
        break
      }
      case 'select_slot': {
        s.selectedSlot = msg.index
        // 让服务器知道玩家手持哪个槽（否则放置方块/交互会与视觉不一致）
        try {
          s.client.write('held_item_slot', { slotId: msg.index })
        } catch {
          /* 上游已断开：忽略，重连后会重新同步 */
        }
        this.sendInventory(s)
        break
      }
      case 'click_slot': {
        // 背包点击：先在本地按原版规则预测结果（changedSlots + 光标），随 window_click 一起发上游；
        // 先推给前端保证手感，上游回包（set_slot / window_items）会以服务端为准覆盖。
        const res = applyClick(s.rawSlots, s.rawCursor, { slot: msg.slot, button: msg.button, mode: msg.mode }, (id) => this.items.maxStack(id))
        if (!res.changed) break
        s.rawSlots = res.slots
        s.rawCursor = res.cursor
        try {
          s.client.write('window_click', {
            windowId: 0,
            stateId: s.stateId,
            slot: msg.slot === OUTSIDE ? OUTSIDE : msg.slot,
            mouseButton: msg.button,
            mode: msg.mode,
            changedSlots: res.changedSlots.map((c) => ({ location: c.location, item: wireSlot(c.item) ?? EMPTY_SLOT })),
            cursorItem: wireSlot(res.cursor) ?? EMPTY_SLOT,
          })
        } catch (err) {
          s.sink.send({ type: 'error', code: 'click_failed', message: `背包操作未发送：${(err as Error).message}` })
          break
        }
        this.sendInventory(s)
        break
      }
      case 'chunk_request': {
        // 真实服务器模式的区块由上游推送，网关只做转换转发；
        // 无法向 MC 服务端按需索要单个区块，因此只提示而不伪造数据。
        if (!s.known.has(`${msg.cx},${msg.cz}`)) {
          s.sink.send({ type: 'error', code: 'chunk_unavailable', message: '真实服务器模式下区块由服务端推送，暂不支持按需请求' })
        }
        break
      }
      default:
        break
    }
  }

  /** 取消当前挖掘（发 ABORT_DESTROY_BLOCK）并清掉兜底计时器 */
  private abortDig(s: LiveSession): void {
    if (s.digTimer) {
      clearTimeout(s.digTimer)
      s.digTimer = null
    }
    const target = s.digTarget
    s.digTarget = null
    if (!target || s.closed) return
    try {
      // 原版取消挖掘时 face 固定为 0
      s.client.write('block_dig', { status: 1, location: target, face: 0, sequence: nextDigSeq(s) })
    } catch {
      /* 上游已断开：忽略 */
    }
  }

  /** 把会话的背包原始槽位解码成下发给前端的 InventorySlot */
  private decodeSlot(slot: RawSlot): InventorySlot {
    return this.items.decode(slot as never)
  }

  private sendInventory(s: LiveSession): void {
    const slots = (from: number, count: number): InventorySlot[] =>
      Array.from({ length: count }, (_, i) => this.decodeSlot(s.rawSlots[from + i]))
    s.sink.send({
      type: 'inventory',
      source: 'live',
      selected: s.selectedSlot,
      slots: slots(36, 9), // 快捷栏 36-44
      main: slots(9, 27), // 主背包 9-35
      armor: slots(5, 4), // 盔甲 5-8
      offhand: this.decodeSlot(s.rawSlots[45]),
      cursor: this.decodeSlot(s.rawCursor),
    })
  }

  /**
   * 把聊天组件（纯字符串 / JSON 对象 / anonymousNbt）拍平成可读文本。
   * 1.20.3+ 起系统消息与踢出原因都是 NBT，直接 flatten 会拿到空串。
   */
  private toPlainText(node: unknown): string {
    if (!node) return ''
    let json: unknown = node
    if (typeof node === 'object' && (node as { type?: string }).type === 'compound') {
      try {
        json = prismarineNbt.simplify(node)
      } catch {
        return flattenChat(node)
      }
    }
    try {
      return new this.ChatMessage(json).toString()
    } catch {
      return flattenChat(json)
    }
  }

  leave(id: string): void {
    const s = this.sessions.get(id)
    if (s) this.close(s, 1000, 'left')
  }

  dispose(): void {
    for (const s of [...this.sessions.values()]) this.close(s, 1000, 'shutdown')
  }

  /** 把服务器下发的区块转成前端体素（RLE+base64），排队异步处理 */
  private enqueueChunk(s: LiveSession, cx: number, cz: number, data: Buffer): void {
    const key = `${cx},${cz}`
    if (!data || !data.length) return
    s.known.add(key)
    // 队列上限：真实服务器连续下发大量区块时丢弃最旧的，防止单会话内存膨胀
    if (s.queue.length > 256) s.queue.shift()
    s.queue.push({ cx, cz, data })
    this.drain(s)
  }

  private drain(s: LiveSession): void {
    if (s.draining) return
    s.draining = true
    const step = () => {
      const item = s.queue.shift()
      if (!item || s.closed) {
        s.draining = false
        return
      }
      try {
        const chunk = new this.Chunk({ minY: LIVE_MIN_Y, worldHeight: LIVE_WORLD_HEIGHT })
        chunk.load(item.data)
        const voxels = blocksToVoxels(chunk, LIVE_WINDOW.minY, LIVE_WINDOW.height, this.opts.version)
        const biomes = chunkBiomes(chunk, LIVE_WINDOW.minY, LIVE_WINDOW.height, this.opts.version)
        s.sink.send({ type: 'chunk', cx: item.cx, cz: item.cz, cols: u8ToBase64(rleEncode(voxels)), biomes })
      } catch (err) {
        s.sink.send({ type: 'error', code: 'chunk_decode', message: (err as Error).message })
      }
      setImmediate(step)
    }
    setImmediate(step)
  }

  private close(s: LiveSession, code: number, reason: string): void {
    if (s.closed) return
    s.closed = true
    if (s.timer) { clearTimeout(s.timer); s.timer = null }
    if (s.digTimer) { clearTimeout(s.digTimer); s.digTimer = null }
    if (s.moveHeartbeat) { clearInterval(s.moveHeartbeat); s.moveHeartbeat = null }
    if (s.tickEndHeartbeat) { clearInterval(s.tickEndHeartbeat); s.tickEndHeartbeat = null }
    if (s.poseHeartbeat) { clearInterval(s.poseHeartbeat); s.poseHeartbeat = null }
    this.sessions.delete(s.id)
    try {
      s.client.end(reason)
    } catch {
      /* 已断开 */
    }
    s.sink.close(code, reason)
  }
}

/** 把 chat component（字符串 / {text,extra} 树）拍平成纯文本 */
export function flattenChat(node: unknown, depth = 0): string {
  if (node == null || depth > 8) return ''
  if (typeof node === 'string') return node
  if (typeof node === 'number' || typeof node === 'boolean') return String(node)
  if (Array.isArray(node)) return node.map((n) => flattenChat(n, depth + 1)).join('')
  const o = node as Record<string, unknown>
  let out = ''
  if (typeof o.text === 'string') out += o.text
  if (typeof o.translate === 'string') out += o.translate
  if (Array.isArray(o.extra)) out += o.extra.map((n) => flattenChat(n, depth + 1)).join('')
  return out
}

export const LIVE_BLOCK_NAMES = BLOCK_NAMES
export const LIVE_WORLD = {
  /** 上游真实世界窗口 */
  upstreamMinY: LIVE_MIN_Y,
  upstreamHeight: LIVE_WORLD_HEIGHT,
  /** 转发给前端的窗口 */
  minY: LIVE_WINDOW.minY,
  height: LIVE_WINDOW.height,
  baseY: LIVE_WINDOW.baseY,
  chunkSize: CHUNK_SIZE,
  seaLevel: SEA_LEVEL,
}
