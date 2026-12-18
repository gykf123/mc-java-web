// 离线演示模式的本地机器人：在共享演示世界里缓慢游走、偶尔聊天，
// 让单人演示也能看到「其他实体」与聊天。纯服务端逻辑，不依赖任何网络。
import type { World } from '../world/world.js'
import { spawnPoint } from '../world/generator.js'
import type { RemotePlayer } from '../protocol/messages.js'

const BOT_NAMES = ['AlexBot', 'SteveBot', 'MinerBot']
const BOT_LINES = ['你好，这是离线演示世界。', '试着用左键挖方块、右键放方块。', '按 T 打开聊天。', '按 F3 看调试信息。']

export interface BotPatch {
  player: RemotePlayer
  chat?: { from: string; text: string }
}

export class DemoBot {
  readonly id: string
  readonly name: string
  private x: number
  private y: number
  private z: number
  private yaw = 0
  private t = 0
  private lineIdx: number
  private readonly speed: number
  private readonly orbit: number

  constructor(index: number, world: World) {
    this.id = `bot-${index}`
    this.name = BOT_NAMES[index % BOT_NAMES.length]
    const sp = spawnPoint(world.gen)
    this.orbit = 6 + index * 2.5
    this.x = sp.x + Math.cos(index * 2.1) * this.orbit
    this.z = sp.z + Math.sin(index * 2.1) * this.orbit
    this.y = world.gen.columnHeight(Math.floor(this.x), Math.floor(this.z)) + 1.62
    this.speed = 0.6 + index * 0.15
    this.lineIdx = index % BOT_LINES.length
  }

  /** 推进 dt 秒，返回位置变化与可选的聊天消息 */
  tick(dt: number, world: World): BotPatch | null {
    this.t += dt
    const angle = this.t * this.speed * 0.15 + this.orbit
    const nx = this.x + Math.sin(angle) * dt * this.speed
    const nz = this.z + Math.cos(angle) * dt * this.speed
    const gy = world.gen.columnHeight(Math.floor(nx), Math.floor(nz)) + 1.62
    const moved = Math.abs(nx - this.x) > 1e-4 || Math.abs(nz - this.z) > 1e-4 || Math.abs(gy - this.y) > 1e-3
    if (!moved) return null
    this.yaw = (Math.atan2(nx - this.x, nz - this.z) * 180) / Math.PI
    this.x = nx
    this.z = nz
    this.y = this.y + (gy - this.y) * Math.min(1, dt * 8)
    const chat = Math.floor(this.t / 45) !== Math.floor((this.t - dt) / 45) ? { from: this.name, text: BOT_LINES[this.lineIdx++ % BOT_LINES.length] } : undefined
    return { player: this.state(), chat }
  }

  state(): RemotePlayer {
    return { id: this.id, name: this.name, x: +this.x.toFixed(3), y: +this.y.toFixed(3), z: +this.z.toFixed(3), yaw: +this.yaw.toFixed(1), pitch: 0, bot: true }
  }
}
