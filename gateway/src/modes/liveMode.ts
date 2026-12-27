// 真实服务器模式（live）：每个浏览器会话对应一条独立的 MC TCP 连接。
// 安全约束：目标 host/port 只来自网关环境变量（MC_HOST/MC_PORT），前端无法指定，
// 避免网关被当成任意 TCP 跳板（SSRF）。前端只发输入，网关转发协议事件。
import { createRequire } from 'node:module'
import type { Client } from 'minecraft-protocol'
import { SEA_LEVEL, CHUNK_SIZE, WORLD_HEIGHT, BLOCK_NAMES } from '../world/blocks.js'
import { rleEncode, u8ToBase64 } from '../world/world.js'
import { blocksToVoxels, chunkBiomes, type ChunkLike } from '../world/liveChunk.js'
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
const mcData = require('minecraft-data') as (v: string) => { entities?: Record<number, { name: string; displayName?: string }> }

export const LIVE_NOTICE = '已连接真实 Minecraft 服务器（离线登录 offline 模式）'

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
    const state: PlayerState = { id, name, x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0 }
    const s: LiveSession = {
      id, name, sink, client: null as unknown as Client, state, viewRadius,
      known: new Set(), queue: [], draining: false,
      lastMoveAt: 0, lastChatAt: 0,
      ready: false, retriesLeft: this.opts.maxRetries ?? 4, closed: false, timer: null,
      rawSlots: new Array<RawSlot>(WINDOW_SLOTS).fill(null), rawCursor: null, stateId: 0, selectedSlot: 0,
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

    client.on('position', (p: { x: number; y: number; z: number; yaw: number; pitch: number; flags?: number }) => {
      Object.assign(s.state, { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch })
      // 服务器权威位置（传送/重生/纠正），前端需要硬同步
      s.sink.send({ type: 'teleport', x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch })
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
        if (now - s.lastMoveAt < 50) return
        s.lastMoveAt = now
        Object.assign(s.state, { x: msg.x, y: msg.y, z: msg.z, yaw: msg.yaw, pitch: msg.pitch })
        // 1.19+ 的 position_look 用 flags(MovementFlags) 位掩码表示 onGround，1.21.4 无 onGround 字段
        s.client.write('position_look', {
          x: msg.x, y: msg.y, z: msg.z, yaw: msg.yaw, pitch: msg.pitch,
          flags: msg.onGround === true ? 1 : 0,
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
      case 'block_set': {
        // 真实服务器：id === 0 视为挖掘，其他视为在目标方块相邻面放置
        if (msg.id === 0) {
          s.client.write('block_dig', { status: 0, location: { x: msg.x, y: msg.y, z: msg.z }, face: 1, sequence: 0 })
          s.client.write('block_dig', { status: 2, location: { x: msg.x, y: msg.y, z: msg.z }, face: 1, sequence: 0 })
        } else {
          s.client.write('block_place', {
            hand: 0,
            location: { x: msg.x, y: msg.y, z: msg.z },
            direction: 1,
            cursorX: 0.5, cursorY: 0.5, cursorZ: 0.5,
            insideBlock: false,
            // 1.21.4 新增字段；缺省会触发序列化错误
            worldBorderHit: false,
            sequence: 0,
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
