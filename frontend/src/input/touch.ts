// 触屏输入层：左侧虚拟摇杆移动、右侧滑动转视角、点按=挖掘 / 长按=放置、
// 跳跃 / 潜行 / 聊天按钮。仅在 pointer: coarse 设备或 ?touch=1 时启用。
// 所有输入最终都走 Controls 的同一套物理与射线拾取路径，不复制游戏逻辑。
import type { Controls } from './controls'

export const STICK_RADIUS = 56
export const STICK_DEAD_ZONE = 0.15
export const TAP_MAX_MS = 260
export const TAP_MAX_MOVE_PX = 12
export const LONG_PRESS_MS = 320
export const LOOK_SENSITIVITY = 0.25

export interface StickVector {
  /** 前进为正 */
  fwd: number
  /** 右移为正 */
  strafe: number
  /** 归一化幅度 0..1 */
  mag: number
}

/**
 * 摇杆位移 → 移动向量（纯函数，可单测）。
 * 屏幕坐标 y 向下，因此 dy<0（向上推）为前进；dx>0（向右推）为右移。
 * 死区外重新映射到 0..1，避免刚出死区就跳变到满速。
 */
export function stickVector(dx: number, dy: number, radius = STICK_RADIUS, deadZone = STICK_DEAD_ZONE): StickVector {
  const len = Math.hypot(dx, dy)
  if (len < 1e-6) return { fwd: 0, strafe: 0, mag: 0 }
  const norm = Math.min(1, len / radius)
  if (norm < deadZone) return { fwd: 0, strafe: 0, mag: 0 }
  const mag = (norm - deadZone) / (1 - deadZone)
  return { fwd: (-dy / len) * mag, strafe: (dx / len) * mag, mag }
}

export type Gesture = 'tap' | 'long' | 'drag' | 'none'

/**
 * 手势判定（纯函数，可单测）：
 * - 位移超过阈值 → drag（转视角，不触发方块操作）
 * - 按住达到 LONG_PRESS_MS → long（放置）
 * - 短按且位移小 → tap（挖掘）
 * - 介于 TAP_MAX_MS 与 LONG_PRESS_MS 之间且未移动 → none（不触发，避免误操作）
 */
export function classifyGesture(durationMs: number, movePx: number): Gesture {
  if (movePx > TAP_MAX_MOVE_PX) return 'drag'
  if (durationMs >= LONG_PRESS_MS) return 'long'
  if (durationMs <= TAP_MAX_MS) return 'tap'
  return 'none'
}

/** 是否应启用触屏界面：?touch=1 强制开、?touch=0 强制关，否则看 pointer: coarse */
export function isTouchDevice(): boolean {
  const q = new URLSearchParams(window.location.search).get('touch')
  if (q === '1') return true
  if (q === '0') return false
  return window.matchMedia?.('(pointer: coarse)').matches ?? false
}

export interface TouchOptions {
  /** 挂载容器（通常是 #hud 或 body） */
  container: HTMLElement
  controls: Controls
  /** 当前是否可操作（已进入世界且聊天框/暂停菜单未打开） */
  isActive: () => boolean
  onOpenChat: () => void
  /** 右上角暂停按钮（打开暂停菜单） */
  onPause: () => void
}

export class TouchControls {
  readonly root: HTMLDivElement
  private readonly stick: HTMLDivElement
  private readonly knob: HTMLDivElement
  private readonly look: HTMLDivElement
  private readonly jumpBtn: HTMLButtonElement
  private readonly sneakBtn: HTMLButtonElement
  private readonly chatBtn: HTMLButtonElement
  private readonly pauseBtn: HTMLButtonElement

  private stickPointer: number | null = null
  private stickCenter = { x: 0, y: 0 }
  private lookPointer: number | null = null
  private lookStartAt = 0
  private lookLast = { x: 0, y: 0 }
  private lookMoved = 0
  private longTimer: number | null = null
  private longFired = false
  private sneaking = false
  private disposed = false

  constructor(private readonly opts: TouchOptions) {
    this.root = document.createElement('div')
    this.root.className = 'touch-layer'

    this.look = document.createElement('div')
    this.look.className = 'touch-look'

    this.stick = document.createElement('div')
    this.stick.className = 'touch-stick'
    this.knob = document.createElement('div')
    this.knob.className = 'touch-knob'
    this.stick.append(this.knob)

    this.jumpBtn = this.makeButton('touch-btn touch-jump', '跳')
    this.sneakBtn = this.makeButton('touch-btn touch-sneak', '潜')
    this.chatBtn = this.makeButton('touch-btn touch-chat', '聊')
    this.pauseBtn = this.makeButton('touch-btn touch-pause', '暂停')

    this.root.append(this.look, this.stick, this.jumpBtn, this.sneakBtn, this.chatBtn, this.pauseBtn)
    this.opts.container.append(this.root)
    this.bind()
  }

  private makeButton(cls: string, label: string): HTMLButtonElement {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = cls
    b.textContent = label
    return b
  }

  private bind(): void {
    // ---- 虚拟摇杆 ----
    this.stick.addEventListener('pointerdown', (ev: PointerEvent) => {
      if (!this.opts.isActive() || this.stickPointer !== null) return
      ev.preventDefault()
      this.stickPointer = ev.pointerId
      this.stick.setPointerCapture(ev.pointerId)
      const r = this.stick.getBoundingClientRect()
      this.stickCenter = { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      this.updateStick(ev.clientX, ev.clientY)
    })
    this.stick.addEventListener('pointermove', (ev: PointerEvent) => {
      if (ev.pointerId !== this.stickPointer) return
      ev.preventDefault()
      this.updateStick(ev.clientX, ev.clientY)
    })
    const endStick = (ev: PointerEvent): void => {
      if (ev.pointerId !== this.stickPointer) return
      this.stickPointer = null
      this.opts.controls.setTouchMove(0, 0)
      this.knob.style.transform = 'translate(0px, 0px)'
    }
    this.stick.addEventListener('pointerup', endStick)
    this.stick.addEventListener('pointercancel', endStick)

    // ---- 右侧滑动视角 + 点按/长按 ----
    this.look.addEventListener('pointerdown', (ev: PointerEvent) => {
      if (!this.opts.isActive() || this.lookPointer !== null) return
      ev.preventDefault()
      this.lookPointer = ev.pointerId
      this.look.setPointerCapture(ev.pointerId)
      this.lookStartAt = performance.now()
      this.lookLast = { x: ev.clientX, y: ev.clientY }
      this.lookMoved = 0
      this.longFired = false
      this.longTimer = window.setTimeout(() => {
        this.longTimer = null
        if (this.lookMoved <= TAP_MAX_MOVE_PX) {
          this.longFired = true
          this.opts.controls.placeBlock()
        }
      }, LONG_PRESS_MS)
    })
    this.look.addEventListener('pointermove', (ev: PointerEvent) => {
      if (ev.pointerId !== this.lookPointer) return
      ev.preventDefault()
      const dx = ev.clientX - this.lookLast.x
      const dy = ev.clientY - this.lookLast.y
      this.lookLast = { x: ev.clientX, y: ev.clientY }
      this.lookMoved += Math.hypot(dx, dy)
      if (this.lookMoved > TAP_MAX_MOVE_PX && this.longTimer !== null) {
        clearTimeout(this.longTimer)
        this.longTimer = null
      }
      this.opts.controls.addLook(dx, dy, LOOK_SENSITIVITY)
    })
    const endLook = (ev: PointerEvent): void => {
      if (ev.pointerId !== this.lookPointer) return
      this.lookPointer = null
      if (this.longTimer !== null) {
        clearTimeout(this.longTimer)
        this.longTimer = null
      }
      const dur = performance.now() - this.lookStartAt
      if (!this.longFired && classifyGesture(dur, this.lookMoved) === 'tap') {
        this.opts.controls.breakBlock()
      }
    }
    this.look.addEventListener('pointerup', endLook)
    this.look.addEventListener('pointercancel', endLook)

    // ---- 跳跃（按住持续生效） ----
    this.jumpBtn.addEventListener('pointerdown', (ev: PointerEvent) => {
      ev.preventDefault()
      if (!this.opts.isActive()) return
      this.jumpBtn.classList.add('active')
      this.opts.controls.setVirtualKey('Space', true)
    })
    const endJump = (): void => {
      this.jumpBtn.classList.remove('active')
      this.opts.controls.setVirtualKey('Space', false)
    }
    this.jumpBtn.addEventListener('pointerup', endJump)
    this.jumpBtn.addEventListener('pointercancel', endJump)
    this.jumpBtn.addEventListener('pointerleave', endJump)

    // ---- 潜行（点按切换） ----
    this.sneakBtn.addEventListener('pointerdown', (ev: PointerEvent) => {
      ev.preventDefault()
      if (!this.opts.isActive()) return
      this.sneaking = !this.sneaking
      this.sneakBtn.classList.toggle('active', this.sneaking)
      this.opts.controls.setVirtualKey('ShiftLeft', this.sneaking)
    })

    // ---- 聊天 ----
    this.chatBtn.addEventListener('pointerdown', (ev: PointerEvent) => {
      ev.preventDefault()
      if (!this.opts.isActive()) return
      this.opts.onOpenChat()
    })

    // ---- 暂停菜单（右上角） ----
    this.pauseBtn.addEventListener('pointerdown', (ev: PointerEvent) => {
      ev.preventDefault()
      if (!this.opts.isActive()) return
      this.opts.onPause()
    })
  }

  private updateStick(x: number, y: number): void {
    const dx = x - this.stickCenter.x
    const dy = y - this.stickCenter.y
    const v = stickVector(dx, dy, STICK_RADIUS)
    this.opts.controls.setTouchMove(v.fwd, v.strafe)
    const len = Math.hypot(dx, dy)
    const k = len > STICK_RADIUS ? STICK_RADIUS / len : 1
    this.knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`
  }

  /** 聊天框打开时隐藏摇杆，避免与聊天输入框重叠（输入期间触屏输入已被 isActive 屏蔽） */
  setChatOpen(open: boolean): void {
    this.root.classList.toggle('chat-open', open)
  }

  /** 聊天框打开等场景下强制松开所有触屏输入，避免「卡住一直走」 */
  reset(): void {
    this.stickPointer = null
    this.lookPointer = null
    if (this.longTimer !== null) {
      clearTimeout(this.longTimer)
      this.longTimer = null
    }
    this.knob.style.transform = 'translate(0px, 0px)'
    this.jumpBtn.classList.remove('active')
    this.opts.controls.setTouchMove(0, 0)
    this.opts.controls.setVirtualKey('Space', false)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.reset()
    this.root.remove()
  }
}
