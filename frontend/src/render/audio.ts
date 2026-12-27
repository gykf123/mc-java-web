// 官方原版音效播放器：Web Audio API 解码 frontend/public/sounds/*.ogg，
// 按方块材质选择 step/break/place 音效，随机变体与轻微音高扰动避免重复感。
// 纯逻辑部分（材质映射、文件名构造）不依赖浏览器 API，便于单测。

import { blockDef } from '../world/blocks'

export type SoundMaterial = 'grass' | 'stone' | 'gravel' | 'sand' | 'wood' | 'snow' | 'glass'
export type SoundKind = 'step' | 'break' | 'place' | 'splash' | 'hurt' | 'click'

/** 方块 id → 音效材质（对齐原版 sounds.json 的 block.<material>.* 分类） */
export function soundMaterial(id: number): SoundMaterial {
  const name = blockDef(id).name
  if (name === 'dirt' || name === 'grass' || name === 'leaves') return 'grass'
  if (name === 'sand' || name === 'sandstone') return 'sand'
  if (name === 'gravel' || name === 'clay') return 'gravel'
  if (name === 'log' || name === 'planks') return 'wood'
  if (name === 'snow') return 'snow'
  if (name === 'glass' || name === 'ice') return 'glass'
  // 扩充方块按名称归类：植物/苔藓/树叶→草；原木/木板→木；沙类→沙；冰/玻璃→玻璃
  if (/(grass|fern|bush|flower|tulip|poppy|orchid|allium|bluet|daisy|cornflower|lily|rose|peony|sunflower|lilac|vine|bamboo|cane|mushroom|fungus|torch|seagrass|petals|leaves|moss|hay|melon|pumpkin|cactus|nether_wart|wart)/.test(name)) return 'grass'
  if (/(log|planks|barrel)/.test(name)) return 'wood'
  if (/(sand|soul_sand)/.test(name)) return 'sand'
  if (/(ice|glass|amethyst)/.test(name)) return 'glass'
  return 'stone'
}

/** 取某个音效的候选文件名列表（2 个变体；单文件类别返回 1 个） */
export function soundFiles(kind: SoundKind, material: SoundMaterial = 'stone'): string[] {
  if (kind === 'splash' || kind === 'hurt' || kind === 'click') return [`${kind}.ogg`]
  // 原版 place 与 break 共用 dig 音；glass 的 step 用 stone 近似
  const prefix = kind === 'step' && material === 'glass' ? 'step_stone' : `${kind}_${material}`
  return [`${prefix}1.ogg`, `${prefix}2.ogg`]
}

export const SOUND_BASE = './sounds/'
export const DEFAULT_VOLUME = 0.55

/** 从候选文件名里挑一个，附带轻微音高扰动（0.94~1.06） */
export function pickVariant(files: readonly string[], rnd: () => number = Math.random): { file: string; rate: number } {
  const i = Math.min(files.length - 1, Math.floor(rnd() * files.length))
  return { file: files[Math.max(0, i)], rate: 0.94 + rnd() * 0.12 }
}

type AudioContextCtor = new () => AudioContext

/**
 * 浏览器侧音效播放器。
 * 浏览器自动播放策略要求首次用户手势后才能启动 AudioContext，这里在 unlock() 里懒初始化。
 * 解码失败 / 无音频环境时静默降级，绝不影响游戏逻辑。
 */
export class AudioPlayer {
  private ctx: AudioContext | null = null
  private readonly cache = new Map<string, AudioBuffer>()
  private readonly pending = new Map<string, Promise<AudioBuffer | null>>()
  private muted = false
  private volume = DEFAULT_VOLUME
  private lastStepAt = 0
  private loading = false

  constructor(private readonly Ctor?: AudioContextCtor) {}

  /** 首次交互时调用：创建并恢复 AudioContext，同时后台预取音效 */
  unlock(): void {
    const Ctor = this.Ctor ?? (typeof window !== 'undefined' ? window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext : undefined)
    if (!Ctor) return
    if (!this.ctx) {
      try { this.ctx = new Ctor() } catch { return }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {})
    if (!this.loading) {
      this.loading = true
      void this.prewarm()
    }
  }

  setMuted(m: boolean): void {
    this.muted = m
  }

  get isMuted(): boolean {
    return this.muted
  }

  toggleMute(): boolean {
    this.muted = !this.muted
    return this.muted
  }

  private async prewarm(): Promise<void> {
    const kinds: Array<[SoundKind, SoundMaterial]> = [
      ['step', 'grass'], ['step', 'stone'], ['step', 'gravel'], ['step', 'sand'], ['step', 'wood'], ['step', 'snow'],
      ['break', 'grass'], ['break', 'stone'], ['break', 'gravel'], ['break', 'sand'], ['break', 'wood'], ['break', 'glass'],
      ['splash', 'stone'], ['hurt', 'stone'], ['click', 'stone'],
    ]
    await Promise.all(kinds.flatMap(([k, m]) => soundFiles(k, m).map((f) => this.load(f))))
  }

  private load(file: string): Promise<AudioBuffer | null> {
    const hit = this.cache.get(file)
    if (hit) return Promise.resolve(hit)
    const inFlight = this.pending.get(file)
    if (inFlight) return inFlight
    if (!this.ctx) return Promise.resolve(null)
    const p = (async (): Promise<AudioBuffer | null> => {
      try {
        const res = await fetch(SOUND_BASE + file)
        if (!res.ok) return null
        const arr = await res.arrayBuffer()
        const buf = await this.ctx!.decodeAudioData(arr)
        this.cache.set(file, buf)
        return buf
      } catch {
        return null
      } finally {
        this.pending.delete(file)
      }
    })()
    this.pending.set(file, p)
    return p
  }

  /** 播放指定音效；material 对 step/break/place 有效 */
  play(kind: SoundKind, material: SoundMaterial = 'stone', gainScale = 1): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return
    const { file, rate } = pickVariant(soundFiles(kind, material))
    void this.load(file).then((buf) => {
      if (!buf || !this.ctx || this.muted) return
      const src = this.ctx.createBufferSource()
      const gain = this.ctx.createGain()
      src.buffer = buf
      src.playbackRate.value = rate
      gain.gain.value = Math.min(1, this.volume * gainScale)
      src.connect(gain).connect(this.ctx.destination)
      src.start()
    })
  }

  /** 按移动距离触发脚步声（节流，约每 2 格一步） */
  maybeStep(nowMs: number, moved: number, material: SoundMaterial): void {
    if (moved < 1.6 || nowMs - this.lastStepAt < 260) return
    this.lastStepAt = nowMs
    this.play('step', material, 0.65)
  }
}
