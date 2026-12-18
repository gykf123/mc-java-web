// 真实服务器模式（live）：每个浏览器会话对应一条独立的 MC TCP 连接。
// 安全约束：目标 host/port 只来自网关环境变量（MC_HOST/MC_PORT），前端无法指定，
// 避免网关被当成任意 TCP 跳板（SSRF）。前端只发输入，网关转发协议事件。
import { createRequire } from 'node:module'
import type { Client } from 'minecraft-protocol'
import { SEA_LEVEL, CHUNK_SIZE, WORLD_HEIGHT, BLOCK_NAMES } from '../world/blocks.js'
import { rleEncode, u8ToBase64 } from '../world/world.js'
import { blocksToVoxels, type ChunkLike } from '../world/liveChunk.js'
import type { ClientMessage, PlayerState, RemotePlayer, ServerMessage } from '../protocol/messages.js'
import type { SessionSink } from './offlineMode.js'

const require = createRequire(import.meta.url)
// minecraft-protocol 为 CJS 包，用 require 拿到工厂函数，避免 ESM 默认导入差异
const mcProtocol = require('minecraft-protocol') as typeof import('minecraft-protocol')
const prismarineChunk = require('prismarine-chunk') as (v: string) => new (o: { minY: number; worldHeight: number }) => ChunkLike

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
  closed: boolean
}

export interface LiveModeOptions {
  host: string
  port: number
  version: string
  renderRadius: number
}

/** 1.20+ 世界高度与 minY（真实服务器固定为 -64..320） */
const LIVE_MIN_Y = -64
const LIVE_WORLD_HEIGHT = 384

export class LiveMode {
  private sessions = new Map<string, LiveSession>()
  private readonly opts: LiveModeOptions
  private readonly Chunk: new (o: { minY: number; worldHeight: number }) => ChunkLike

  constructor(opts: LiveModeOptions) {
    this.opts = opts
    this.Chunk = prismarineChunk(opts.version)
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
    const client = mcProtocol.createClient({
      host: this.opts.host,
      port: this.opts.port,
      username: name,
      auth: 'offline',
      version: this.opts.version,
      hideErrors: true,
      keepAlive: true,
    })
    const s: LiveSession = {
      id, name, sink, client, state, viewRadius,
      known: new Set(), queue: [], draining: false,
      lastMoveAt: 0, lastChatAt: 0, closed: false,
    }
    this.sessions.set(id, s)

    client.on('login', (packet: { entityId: number; worldName?: string; viewDistance?: number }) => {
      s.state.id = String(packet.entityId)
      s.sink.send({
        type: 'welcome',
        mode: 'live',
        version: this.opts.version,
        protocolVersion: 0,
        seed: 0,
        chunkSize: CHUNK_SIZE,
        worldHeight: LIVE_WORLD_HEIGHT,
        minY: LIVE_MIN_Y,
        seaLevel: SEA_LEVEL,
        renderRadius: s.viewRadius,
        player: s.state,
        motd: `${this.opts.host}:${this.opts.port}`,
        notice: LIVE_NOTICE,
      })
      s.sink.send({ type: 'players', players: [] })
    })

    client.on('map_chunk', (packet: { x: number; z: number; chunkData: Buffer }) => {
      this.enqueueChunk(s, packet.x, packet.z, packet.chunkData)
    })

    client.on('position', (p: { x: number; y: number; z: number; yaw: number; pitch: number; flags?: number }) => {
      Object.assign(s.state, { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch })
      // 服务器权威位置（传送/重生/纠正），前端需要硬同步
      s.sink.send({ type: 'teleport', x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch })
    })

    client.on('player_info', (packet: { action: number; data: Array<{ uuid: string; player?: { name: string }; gamemode?: number }> }) => {
      const players: RemotePlayer[] = packet.data
        .filter((d) => d.player?.name && d.uuid !== s.state.id)
        .map((d) => ({
          id: d.uuid,
          name: d.player!.name,
          x: 0, y: 0, z: 0, yaw: 0, pitch: 0,
        }))
      if (players.length) s.sink.send({ type: 'players', players })
    })

    client.on('named_entity_spawn', (p: { entityId: number; playerUUID: string; x: number; y: number; z: number; yaw: number; pitch: number }) => {
      s.sink.send({
        type: 'player_move',
        player: { id: p.playerUUID || String(p.entityId), name: p.playerUUID?.slice(0, 8) ?? 'player', x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch },
      })
    })

    client.on('entity_teleport', (p: { entityId: number; x: number; y: number; z: number; yaw: number; pitch: number }) => {
      s.sink.send({
        type: 'player_move',
        player: { id: String(p.entityId), name: '', x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch },
      })
    })

    client.on('rel_entity_move', (p: { entityId: number; dX: number; dY: number; dZ: number }) => {
      s.sink.send({
        type: 'entity_delta',
        id: String(p.entityId),
        dx: p.dX, dy: p.dY, dz: p.dZ,
      })
    })

    client.on('entity_destroy', (p: { entityIds: number[] }) => {
      for (const eid of p.entityIds) s.sink.send({ type: 'player_leave', id: String(eid) })
    })

    client.on('system_chat', (p: { content: unknown }) => {
      s.sink.send({ type: 'chat', from: '服务器', text: flattenChat(p.content), ts: Date.now() })
    })

    client.on('player_chat', (p: { plainMessage?: string; senderUuid?: string }) => {
      s.sink.send({ type: 'chat', from: p.senderUuid?.slice(0, 8) ?? '玩家', text: p.plainMessage ?? '', ts: Date.now() })
    })

    client.on('update_health', (p: { health: number; food: number; foodSaturation: number }) => {
      s.sink.send({ type: 'health', health: p.health, food: p.food, saturation: p.foodSaturation })
    })

    client.on('game_state_change', (p: { reason: number; gameMode: number }) => {
      // reason 3 = 切换游戏模式
      if (p.reason === 3) s.sink.send({ type: 'gamemode', mode: p.gameMode })
    })

    client.on('kick_disconnect', (p: { reason: unknown }) => {
      s.sink.send({ type: 'error', code: 'kicked', message: flattenChat(p.reason) })
      this.close(s, 1000, 'kicked')
    })

    client.on('end', () => this.close(s, 1000, 'server_closed'))
    client.on('error', (err: Error) => {
      s.sink.send({ type: 'error', code: 'upstream_error', message: err.message })
      this.close(s, 1011, 'upstream_error')
    })
  }

  handle(id: string, msg: ClientMessage): void {
    const s = this.sessions.get(id)
    if (!s || s.closed) return
    switch (msg.type) {
      case 'move': {
        const now = Date.now()
        if (now - s.lastMoveAt < 50) return
        s.lastMoveAt = now
        Object.assign(s.state, { x: msg.x, y: msg.y, z: msg.z, yaw: msg.yaw, pitch: msg.pitch })
        s.client.write('position_look', {
          x: msg.x, y: msg.y, z: msg.z, yaw: msg.yaw, pitch: msg.pitch, onGround: msg.onGround === true,
        })
        break
      }
      case 'chat': {
        const now = Date.now()
        if (now - s.lastChatAt < 500) return
        s.lastChatAt = now
        s.client.write('chat_message', { message: msg.text, timestamp: BigInt(Date.now()), salt: 0n })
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
            sequence: 0,
          })
        }
        break
      }
      case 'viewport': {
        s.viewRadius = msg.radius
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
        const voxels = blocksToVoxels(chunk, LIVE_MIN_Y, LIVE_WORLD_HEIGHT, this.opts.version)
        s.sink.send({ type: 'chunk', cx: item.cx, cz: item.cz, cols: u8ToBase64(rleEncode(voxels)) })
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
export const LIVE_WORLD = { minY: LIVE_MIN_Y, height: LIVE_WORLD_HEIGHT, chunkSize: CHUNK_SIZE, fallbackHeight: WORLD_HEIGHT }
