// 离线演示模式：共享世界 + 本地机器人 + 多会话同步。前端看到的就是这个模式。
import { World } from '../world/world.js'
import { spawnPoint } from '../world/generator.js'
import { DemoBot } from './demoBot.js'
import { SEA_LEVEL, WORLD_HEIGHT, CHUNK_SIZE, BLOCK_NAMES } from '../world/blocks.js'
import type { ClientMessage, PlayerState, RemotePlayer, ServerMessage, InventorySlot } from '../protocol/messages.js'
import { applyClick, slotCount, WINDOW_SLOTS, type RawSlot } from '../world/inventory.js'

export interface SessionSink {
  send(msg: ServerMessage): void
  close(code: number, reason: string): void
}

interface Session {
  id: string
  name: string
  sink: SessionSink
  state: PlayerState
  viewRadius: number
  known: Set<string>
  lastMoveAt: number
  lastChatAt: number
  /** 当前选中的快捷栏槽（0-8），演示模式没有上游背包，只影响前端与放置取用 */
  selectedSlot: number
  /** 演示背包原始槽位（46 槽，与真实服务器同构，供背包界面点击预测使用） */
  demoSlots: RawSlot[]
  /** 演示背包光标物品 */
  demoCursor: RawSlot
}

export const OFFLINE_NOTICE = '非真实服务器连接 · 离线演示模式（内置世界 + 本地机器人）'

/**
 * 演示模式的「演示物品栏」：真实服务器不会自动发新手物品，这里只用于离线演示世界，
 * 通过 source='demo' 显式标记，前端会打上「演示物品」标签，不与 live 模式混淆。
 */
export const DEMO_HOTBAR: InventorySlot[] = [
  { id: 3, name: 'grass_block', label: '草方块', count: 1, blockId: 3 },
  { id: 2, name: 'dirt', label: '泥土', count: 1, blockId: 2 },
  { id: 1, name: 'stone', label: '石头', count: 1, blockId: 1 },
  { id: 10, name: 'cobblestone', label: '圆石', count: 1, blockId: 10 },
  { id: 8, name: 'oak_planks', label: '木板', count: 1, blockId: 8 },
  { id: 6, name: 'oak_log', label: '原木', count: 1, blockId: 6 },
  { id: 9, name: 'glass', label: '玻璃', count: 1, blockId: 9 },
  { id: 4, name: 'sand', label: '沙子', count: 1, blockId: 4 },
  { id: 7, name: 'oak_leaves', label: '树叶', count: 1, blockId: 7 },
]
/**
 * 演示模式的主背包（27 格）：让离线演示也能完整走通「打开背包 → 点击移动物品」，
 * 与快捷栏一样通过 source='demo' 显式标注，绝不混入 live 模式。
 */
export const DEMO_MAIN: (InventorySlot)[] = [
  { id: 101, name: 'oak_stairs', label: '橡木楼梯', count: 16, blockId: 8 },
  { id: 102, name: 'stone_bricks', label: '石砖', count: 32, blockId: 26 },
  { id: 103, name: 'sandstone', label: '砂岩', count: 12, blockId: 23 },
  { id: 104, name: 'bricks', label: '红砖块', count: 8, blockId: 34 },
  { id: 105, name: 'white_wool', label: '白色羊毛', count: 24, blockId: 46 },
  { id: 106, name: 'glowstone', label: '萤石', count: 6, blockId: 42 },
  { id: 107, name: 'diamond', label: '钻石', count: 5 },
  { id: 108, name: 'apple', label: '苹果', count: 9 },
  { id: 109, name: 'iron_pickaxe', label: '铁镐', count: 1 },
]
export const OFFLINE_MOTD = '离线演示世界 · Offline Demo World'

/** 演示物品（InventorySlot）→ 与真实服务器同构的原始槽位，供点击预测复用 */
function demoRaw(slot: InventorySlot | undefined): RawSlot {
  if (!slot) return null
  return {
    itemCount: slot.count,
    itemId: slot.id,
    name: slot.name,
    label: slot.label,
    ...(slot.blockId !== undefined ? { blockId: slot.blockId } : {}),
  }
}

function decodeDemo(raw: RawSlot): InventorySlot {
  if (slotCount(raw) <= 0) return null
  const r = raw as Record<string, unknown>
  return {
    id: Number(r.itemId ?? 0),
    name: String(r.name ?? 'unknown'),
    label: String(r.label ?? r.name ?? '未知物品'),
    count: Number(r.itemCount ?? 0),
    ...(typeof r.blockId === 'number' ? { blockId: r.blockId } : {}),
  }
}

/** 组装演示背包的 46 个原始槽位：快捷栏 36-44、主背包 9-35 */
export function demoInventorySlots(): RawSlot[] {
  const slots: RawSlot[] = new Array(WINDOW_SLOTS).fill(null)
  DEMO_HOTBAR.forEach((item, i) => { slots[36 + i] = demoRaw(item) })
  DEMO_MAIN.forEach((item, i) => { if (i < 27) slots[9 + i] = demoRaw(item) })
  return slots
}

export class OfflineMode {
  readonly world: World
  readonly bots: DemoBot[]
  private sessions = new Map<string, Session>()
  private tickTimer: NodeJS.Timeout | null = null
  private lastTick = Date.now()
  private nextId = 1
  private readonly version: string
  private readonly renderRadius: number
  private onEmpty?: () => void

  constructor(opts: { seed: number; version: string; renderRadius: number; botCount?: number }) {
    this.world = new World(opts.seed)
    this.version = opts.version
    this.renderRadius = opts.renderRadius
    this.bots = Array.from({ length: opts.botCount ?? 2 }, (_, i) => new DemoBot(i, this.world))
  }

  setEmptyCallback(cb: () => void): void {
    this.onEmpty = cb
  }

  sessionCount(): number {
    return this.sessions.size
  }

  join(id: string, name: string, sink: SessionSink, viewDistance?: number): void {
    const sp = spawnPoint(this.world.gen)
    const state: PlayerState = { id, name, x: sp.x, y: sp.y, z: sp.z, yaw: 0, pitch: 0 }
    const s: Session = {
      id, name, sink, state,
      viewRadius: Math.min(this.renderRadius, Math.max(1, viewDistance ?? this.renderRadius)),
      known: new Set(),
      lastMoveAt: 0,
      lastChatAt: 0,
      selectedSlot: 0,
      demoSlots: demoInventorySlots(),
      demoCursor: null,
    }
    this.sessions.set(id, s)
    sink.send({
      type: 'welcome',
      mode: 'offline',
      version: this.version,
      protocolVersion: 0,
      seed: this.world.gen.seed,
      chunkSize: CHUNK_SIZE,
      worldHeight: WORLD_HEIGHT,
      minY: 0,
      seaLevel: SEA_LEVEL,
      renderRadius: s.viewRadius,
      player: state,
      motd: OFFLINE_MOTD,
      notice: OFFLINE_NOTICE,
    })
    this.sendAround(s)
    // 演示模式没有真实服务器背包，这里显式下发 source='demo' 的演示物品，前端必须标注「演示物品」
    this.sendInventory(s)
    this.streamChunks(s, true)
    this.broadcast({ type: 'chat', from: '系统', text: `${name} 加入了演示世界`, ts: Date.now() }, id)
    this.ensureTicking()
  }

  leave(id: string): void {
    const s = this.sessions.get(id)
    if (!s) return
    this.sessions.delete(id)
    this.broadcast({ type: 'player_leave', id }, id)
    this.broadcast({ type: 'chat', from: '系统', text: `${s.name} 离开了演示世界`, ts: Date.now() })
    if (!this.sessions.size) {
      this.stopTicking()
      this.onEmpty?.()
    }
  }

  handle(id: string, msg: ClientMessage): void {
    const s = this.sessions.get(id)
    if (!s) return
    switch (msg.type) {
      case 'move': {
        const now = Date.now()
        // 反作弊式限速：位置更新最多 30 次/秒，防止刷包放大广播
        if (now - s.lastMoveAt < 33) return
        s.lastMoveAt = now
        // 简易落地：贴地吸附到地表高度，避免穿地/悬空（演示模式不做完整物理）
        const ground = this.world.gen.columnHeight(Math.floor(msg.x), Math.floor(msg.z)) + 1
        const y = Math.max(ground + 0.62, Math.min(msg.y, WORLD_HEIGHT - 2))
        Object.assign(s.state, { x: msg.x, y, z: msg.z, yaw: msg.yaw, pitch: msg.pitch })
        this.broadcast({ type: 'player_move', player: s.state }, id)
        this.streamChunks(s, false)
        break
      }
      case 'chat': {
        const now = Date.now()
        if (now - s.lastChatAt < 300) return
        s.lastChatAt = now
        this.broadcast({ type: 'chat', from: s.name, text: msg.text, ts: now })
        break
      }
      case 'block_set': {
        const changed = this.world.setBlock(msg.x, msg.y, msg.z, msg.id)
        if (!changed) return
        this.broadcast({
          type: 'block_set', x: msg.x, y: msg.y, z: msg.z, id: msg.id, by: s.name,
        })
        // 改动区块需要推给所有视距内客户端（含改动者），保持多端一致
        for (const other of this.sessions.values()) {
          if (this.inRange(other, msg.x >> 4, msg.z >> 4)) this.pushChunk(other, msg.x >> 4, msg.z >> 4)
        }
        break
      }
      case 'select_slot': {
        s.selectedSlot = msg.index
        // 演示模式广播给本人即可（其它玩家不需要知道别人的手持槽）
        this.sendInventory(s)
        break
      }
      case 'click_slot': {
        // 演示背包与真实服务器同构：复用同一套点击预测逻辑（离线立即生效）
        const res = applyClick(s.demoSlots, s.demoCursor, { slot: msg.slot, button: msg.button, mode: msg.mode }, () => 64)
        if (!res.changed) break
        s.demoSlots = res.slots
        s.demoCursor = res.cursor
        this.sendInventory(s)
        break
      }
      case 'viewport': {
        s.viewRadius = msg.radius
        this.streamChunks(s, true)
        break
      }
      case 'chunk_request': {
        // 客户端主动请求单个区块（重连补齐或视距边缘）。
        // 只允许当前视距内的请求，避免前端把网关当成任意区块生成器放大内存。
        if (!this.inRange(s, msg.cx, msg.cz)) {
          s.sink.send({ type: 'error', code: 'chunk_out_of_view', message: '请求的区块超出当前视距' })
          break
        }
        this.pushChunk(s, msg.cx, msg.cz)
        break
      }
      default:
        break
    }
  }

  blockNameAt(x: number, y: number, z: number): string {
    return BLOCK_NAMES[this.world.getBlock(x, y, z)] ?? 'unknown'
  }

  /** 下发演示背包（快捷栏 + 主背包 + 盔甲 + 副手 + 光标） */
  private sendInventory(s: Session): void {
    const decodeRange = (from: number, count: number): InventorySlot[] =>
      Array.from({ length: count }, (_, i) => decodeDemo(s.demoSlots[from + i]))
    s.sink.send({
      type: 'inventory',
      source: 'demo',
      selected: s.selectedSlot,
      slots: decodeRange(36, 9),
      main: decodeRange(9, 27),
      armor: decodeRange(5, 4),
      offhand: decodeDemo(s.demoSlots[45]),
      cursor: decodeDemo(s.demoCursor),
    })
  }

  private inRange(s: Session, cx: number, cz: number): boolean {
    const pcx = Math.floor(s.state.x / CHUNK_SIZE), pcz = Math.floor(s.state.z / CHUNK_SIZE)
    return Math.max(Math.abs(cx - pcx), Math.abs(cz - pcz)) <= s.viewRadius
  }

  /** 按视距增量下发区块（客户端记录 known，避免重复发送） */
  private streamChunks(s: Session, force: boolean): void {
    const pcx = Math.floor(s.state.x / CHUNK_SIZE), pcz = Math.floor(s.state.z / CHUNK_SIZE)
    for (let dx = -s.viewRadius; dx <= s.viewRadius; dx++) {
      for (let dz = -s.viewRadius; dz <= s.viewRadius; dz++) {
        const cx = pcx + dx, cz = pcz + dz
        const k = `${cx},${cz}`
        if (!force && s.known.has(k)) continue
        this.pushChunk(s, cx, cz)
      }
    }
  }

  private pushChunk(s: Session, cx: number, cz: number): void {
    s.known.add(`${cx},${cz}`)
    s.sink.send({ type: 'chunk', cx, cz, cols: this.world.serializeChunk(cx, cz), biomes: this.world.biomes(cx, cz) })
  }

  private sendAround(s: Session): void {
    const players: RemotePlayer[] = []
    for (const other of this.sessions.values()) if (other.id !== s.id) players.push({ ...other.state })
    for (const bot of this.bots) players.push(bot.state())
    s.sink.send({ type: 'players', players })
    for (const other of this.sessions.values()) {
      if (other.id === s.id) continue
      other.sink.send({ type: 'player_move', player: s.state })
    }
  }

  private broadcast(msg: ServerMessage, exceptId?: string): void {
    for (const s of this.sessions.values()) if (s.id !== exceptId) s.sink.send(msg)
  }

  private ensureTicking(): void {
    if (this.tickTimer) return
    this.lastTick = Date.now()
    this.tickTimer = setInterval(() => this.tick(), 100)
  }

  private stopTicking(): void {
    if (this.tickTimer) clearInterval(this.tickTimer)
    this.tickTimer = null
  }

  private tick(): void {
    const now = Date.now()
    const dt = Math.min(0.5, (now - this.lastTick) / 1000)
    this.lastTick = now
    const patches = this.bots.map((b) => b.tick(dt, this.world)).filter(Boolean) as NonNullable<ReturnType<DemoBot['tick']>>[]
    for (const p of patches) {
      this.broadcast({ type: 'player_move', player: p.player })
      if (p.chat) this.broadcast({ type: 'chat', from: p.chat.from, text: p.chat.text, ts: now })
    }
  }

  dispose(): void {
    this.stopTicking()
    this.sessions.clear()
  }
}
