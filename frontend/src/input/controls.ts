// 第一人称控制：指针锁定、键鼠输入、AABB 碰撞物理、DDA 体素射线拾取。
// 手感参数尽量贴近原版：行走 4.317 m/s、疾跑 5.612 m/s、潜行 1.295 m/s、
// 跳跃初速 9 m/s（≈1.27 格跳跃高度）、重力 32 m/s²、眼睛高度 1.62 格。
import { isSolid, blockHardness } from '../world/blocks'

export interface Pose {
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  onGround: boolean
}

export interface RayHit {
  /** 命中的方块坐标 */
  x: number
  y: number
  z: number
  /** 命中面的法线（指向空气侧） */
  nx: number
  ny: number
  nz: number
  /** 方块 id */
  id: number
}

export interface ControlsOptions {
  canvas: HTMLCanvasElement
  getBlock: (x: number, y: number, z: number) => number
  onMove: (pose: Pose) => void
  onBreak: (x: number, y: number, z: number) => void
  onPlace: (hit: RayHit) => void
  onHotbarSelect: (index: number) => void
  onToggleDebug: () => void
  onTogglePlayerList: () => void
  onOpenChat: () => void
  onLockChange: (locked: boolean) => void
  onTargetChange: (hit: RayHit | null) => void
  onSprintChange?: (sprinting: boolean) => void
  /** 挖掘进度回调（0..1）；hit 为 null 表示无目标/已取消 */
  onBreakProgress?: (hit: RayHit | null, progress: number) => void
  /** 按住挖掘开始（真实服务器需要提前告知起手，服务端才好按时间累计进度） */
  onDigStart?: (hit: RayHit) => void
  /** 挖掘中断（松开左键 / 目标切换），通知服务端取消 */
  onDigAbort?: (hit: RayHit) => void
  /** 挥动手臂（挖掘/放置时触发，用于第一人称动画） */
  onSwing?: () => void
  /** 是否允许此刻锁定指针（例如聊天输入框打开时禁止） */
  canLock?: () => boolean
}

const PLAYER_HALF_WIDTH = 0.3
const PLAYER_HEIGHT = 1.8
export const EYE_HEIGHT = 1.62

const WALK_SPEED = 4.317
const SPRINT_SPEED = 5.612
const SNEAK_SPEED = 1.295
const JUMP_VELOCITY = 9
const GRAVITY = 32
const TERMINAL_VELOCITY = 60
const MAX_STEP = 0.2
const REACH = 5
const BREAK_COOLDOWN_MS = 220
const PLACE_COOLDOWN_MS = 200
const MOUSE_SENSITIVITY = 0.15

export class Controls {
  pose: Pose = { x: 0.5, y: 70, z: 0.5, yaw: 0, pitch: 0, onGround: false }
  target: RayHit | null = null

  private readonly keys = new Set<string>()
  private vx = 0
  private vy = 0
  private vz = 0
  private locked = false
  private sprinting = false
  private sneaking = false
  /** 触屏模式：不依赖指针锁定，输入来自虚拟摇杆/滑动/按钮 */
  private touchMode = false
  /** 暂停菜单打开：屏蔽键盘/鼠标/触屏输入并冻结本地物理 */
  private paused = false
  private touchFwd = 0
  private touchStrafe = 0
  private lastBreakAt = 0
  private lastPlaceAt = 0
  private lastTargetKey = ''
  /** 按住左键持续挖掘状态机 */
  private breaking = false
  private breakProgress = 0
  private breakTargetKey = ''
  /** 正在挖掘的目标（用于起手/取消通知服务端） */
  private breakTargetHit: RayHit | null = null
  private readonly handlers: Array<[EventTarget, string, EventListener]> = []
  private disposed = false

  constructor(private readonly opts: ControlsOptions) {
    this.bind()
  }

  // ---------- 生命周期 ----------

  private on<K extends keyof WindowEventMap>(target: EventTarget, type: K | string, fn: EventListener, options?: AddEventListenerOptions): void {
    target.addEventListener(type, fn, options)
    this.handlers.push([target, type, fn])
  }

  private bind(): void {
    const { canvas } = this.opts
    this.on(document, 'pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas
      if (!this.locked) {
        this.keys.clear()
        this.sprinting = false
        this.opts.onSprintChange?.(false)
        this.endBreak()
      }
      this.opts.onLockChange(this.locked)
    })

    this.on(document, 'mousemove', ((ev: MouseEvent) => {
      if (!this.locked) return
      // movementX/Y 在指针锁定时无边界，直接累加到视角
      this.pose.yaw = wrapDeg(this.pose.yaw + ev.movementX * MOUSE_SENSITIVITY)
      this.pose.pitch = clamp(this.pose.pitch + ev.movementY * MOUSE_SENSITIVITY, -89.9, 89.9)
      this.notifyLook()
    }) as EventListener)

    this.on(canvas, 'mousedown', ((ev: MouseEvent) => {
      // 触屏模式下鼠标事件不参与（交互由 TouchControls 驱动）
      if (this.touchMode) return
      if (this.paused) return
      // 未锁定指针时，第一次左键点击视为「进入游戏」，与原版一致
      if (!this.locked) {
        if (ev.button === 0 && (this.opts.canLock?.() ?? true)) {
          ev.preventDefault()
          this.lock()
        }
        return
      }
      ev.preventDefault()
      if (ev.button === 0) this.beginBreak()
      else if (ev.button === 2) this.placeBlock()
    }) as EventListener)

    this.on(canvas, 'contextmenu', ((ev: Event) => ev.preventDefault()) as EventListener)

    this.on(window, 'mouseup', ((ev: MouseEvent) => {
      if (ev.button === 0) this.endBreak()
    }) as EventListener)

    this.on(canvas, 'wheel', ((ev: WheelEvent) => {
      if (!this.locked) return
      ev.preventDefault()
      const dir = ev.deltaY > 0 ? 1 : -1
      const cur = Number(document.body.dataset.hotbar ?? '0')
      this.opts.onHotbarSelect(mod(cur + dir, 9))
    }) as EventListener, { passive: false })

    this.on(window, 'keydown', ((ev: KeyboardEvent) => {
      // 暂停菜单打开时屏蔽所有游戏按键（Esc 由 main.ts 处理菜单开关）
      if (this.paused) return
      // 聊天输入框打开时不接管按键（由 HUD 处理）
      const typing = document.activeElement instanceof HTMLInputElement
      if (typing) return
      if (ev.code === 'F3') {
        ev.preventDefault()
        this.opts.onToggleDebug()
        return
      }
      if (ev.code === 'Tab') {
        // 原版 Tab 按住显示玩家列表；这里做成切换，并阻止浏览器焦点跳转
        ev.preventDefault()
        this.opts.onTogglePlayerList()
        return
      }
      if (ev.code === 'KeyT' || (ev.code === 'Slash' && ev.shiftKey)) {
        ev.preventDefault()
        this.opts.onOpenChat()
        return
      }
      if (ev.code.startsWith('Digit')) {
        const n = Number(ev.code.slice(5))
        if (n >= 1 && n <= 9) this.opts.onHotbarSelect(n - 1)
        return
      }
      if (ev.code === 'Escape') return
      this.keys.add(ev.code)
      if (ev.code === 'Space') ev.preventDefault()
    }) as EventListener)

    this.on(window, 'keyup', ((ev: KeyboardEvent) => {
      this.keys.delete(ev.code)
    }) as EventListener)

    this.on(window, 'blur', (() => {
      this.keys.clear()
      this.sprinting = false
      this.opts.onSprintChange?.(false)
    }) as EventListener)
  }

  /** 快捷栏选择（键盘 1-9 / 滚轮 / 点按快捷栏共用） */
  selectHotbar(index: number): void {
    this.opts.onHotbarSelect(((index % 9) + 9) % 9)
  }

  lock(): void {
    if (this.paused) return
    const { canvas } = this.opts
    const req = canvas.requestPointerLock as (() => void | Promise<void>) | undefined
    if (!req) return
    const r = req.call(canvas)
    if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => {})
  }

  /** 暂停/恢复：暂停时清空输入、结束挖掘并释放指针锁定（物理在 update 中冻结） */
  setPaused(on: boolean): void {
    if (this.paused === on) return
    this.paused = on
    if (on) {
      this.keys.clear()
      this.touchFwd = 0
      this.touchStrafe = 0
      this.sprinting = false
      this.opts.onSprintChange?.(false)
      this.endBreak()
      this.unlock()
    }
    this.opts.onLockChange(this.isLocked)
  }

  get isPaused(): boolean {
    return this.paused
  }

  unlock(): void {
    if (document.pointerLockElement) document.exitPointerLock()
  }

  get isLocked(): boolean {
    return this.locked || this.touchMode
  }

  get isTouchMode(): boolean {
    return this.touchMode
  }

  /** 切换触屏模式：开启后不再请求指针锁定，输入改由虚拟摇杆/滑动提供 */
  setTouchMode(on: boolean): void {
    if (this.touchMode === on) return
    this.touchMode = on
    this.touchFwd = 0
    this.touchStrafe = 0
    if (on) {
      this.keys.clear()
      this.sprinting = false
      this.opts.onSprintChange?.(false)
      this.unlock()
    }
    this.opts.onLockChange(this.isLocked)
  }

  /** 虚拟摇杆输入：fwd 前为正、strafe 右为正，范围 [-1,1]，与键盘输入叠加 */
  setTouchMove(fwd: number, strafe: number): void {
    this.touchFwd = clamp(fwd, -1, 1)
    this.touchStrafe = clamp(strafe, -1, 1)
  }

  /** 触屏滑动转视角：dx/dy 为屏幕像素位移（向右/向下为正） */
  addLook(dxPx: number, dyPx: number, sensitivity = 0.25): void {
    if (dxPx === 0 && dyPx === 0) return
    this.pose.yaw = wrapDeg(this.pose.yaw + dxPx * sensitivity)
    this.pose.pitch = clamp(this.pose.pitch + dyPx * sensitivity, -89.9, 89.9)
    this.notifyLook()
  }

  /** 虚拟按键（跳跃/潜行）：复用键盘按键集合，物理与键盘完全一致 */
  setVirtualKey(code: string, down: boolean): void {
    if (down) this.keys.add(code)
    else this.keys.delete(code)
  }

  get isSprinting(): boolean {
    return this.sprinting
  }

  /** 是否潜行（Shift / 触屏潜行键） */
  get isSneaking(): boolean {
    return this.sneaking
  }

  /** 是否正在按住挖掘（用于手臂持续挥动） */
  get isBreaking(): boolean {
    return this.breaking
  }

  /** 传送到指定位置并清零速度（welcome / teleport 使用） */
  setPose(x: number, y: number, z: number, yaw = this.pose.yaw, pitch = this.pose.pitch): void {
    const lookChanged = Math.abs(yaw - this.pose.yaw) > 0.01 || Math.abs(pitch - this.pose.pitch) > 0.01
    const samePos = Math.abs(x - this.pose.x) < 1e-4 && Math.abs(y - this.pose.y) < 1e-4 && Math.abs(z - this.pose.z) < 1e-4
    this.pose = { x, y, z, yaw, pitch, onGround: samePos ? this.pose.onGround : false }
    this.vx = this.vy = this.vz = 0
    if (lookChanged) this.notifyLook()
  }

  /** 转头后立即上报服务端：挖掘/交互由服务端按玩家朝向校验 */
  private notifyLook(): void {
    this.opts.onMove?.({ ...this.pose })
  }

  // ---------- 每帧更新 ----------

  /** 推进一帧：输入 → 速度 → 逐轴碰撞 → 位置；返回是否移动 */
  update(dt: number): void {
    if (this.disposed || this.paused) return
    const p = this.pose
    // 键盘（-1/0/1）与虚拟摇杆（模拟量）叠加，总幅度限制在 1 以内
    let fwd = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0) + this.touchFwd
    let strafe = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0) + this.touchStrafe
    const rawLen = Math.hypot(fwd, strafe)
    const inputMag = Math.min(1, rawLen)
    if (rawLen > 1e-4) {
      fwd /= rawLen
      strafe /= rawLen
    }
    const sneak = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')
    this.sneaking = sneak
    const wantSprint = (this.keys.has('ControlLeft') || this.keys.has('KeyR')) && fwd > 0 && !sneak
    if (wantSprint !== this.sprinting) {
      this.sprinting = wantSprint
      this.opts.onSprintChange?.(wantSprint)
    }

    const yawRad = (p.yaw * Math.PI) / 180
    const sinY = Math.sin(yawRad)
    const cosY = Math.cos(yawRad)
    // 水平前向 (-sinY, cosY)，右向 (-cosY, -sinY)，与 MC yaw 语义一致
    let mx = -sinY * fwd - cosY * strafe
    let mz = cosY * fwd - sinY * strafe
    const len = Math.hypot(mx, mz)
    if (len > 1e-4) {
      // 归一化方向后乘回输入幅度：摇杆半推 = 半速，键盘满推 = 满速
      mx = (mx / len) * inputMag
      mz = (mz / len) * inputMag
    }

    const speed = sneak ? SNEAK_SPEED : this.sprinting ? SPRINT_SPEED : WALK_SPEED
    const targetVx = mx * speed
    const targetVz = mz * speed
    // 地面响应快、空中控制弱（贴近原版惯性）
    const accel = p.onGround ? 14 : 3.2
    this.vx += (targetVx - this.vx) * Math.min(1, accel * dt)
    this.vz += (targetVz - this.vz) * Math.min(1, accel * dt)

    if (this.keys.has('Space') && p.onGround) {
      this.vy = JUMP_VELOCITY
      p.onGround = false
    }
    this.vy = Math.max(-TERMINAL_VELOCITY, this.vy - GRAVITY * dt)

    const beforeX = p.x
    const beforeY = p.y
    const beforeZ = p.z
    const beforeYaw = p.yaw
    const beforePitch = p.pitch

    this.moveAxis('x', this.vx * dt)
    this.moveAxis('z', this.vz * dt)
    p.onGround = false
    this.moveAxis('y', this.vy * dt)

    // 落到地面时归零竖直速度，避免持续累积
    if (p.onGround && this.vy < 0) this.vy = 0
    if (Math.abs(this.vx) < 0.002) this.vx = 0
    if (Math.abs(this.vz) < 0.002) this.vz = 0

    const moved = Math.abs(p.x - beforeX) > 1e-5 || Math.abs(p.y - beforeY) > 1e-5 || Math.abs(p.z - beforeZ) > 1e-5
      || Math.abs(p.yaw - beforeYaw) > 1e-3 || Math.abs(p.pitch - beforePitch) > 1e-3
    this.updateTarget()
    this.tickBreak(dt)
    // 纯转头也要上报：服务端据此校验挖掘朝向，且心跳里需要最新 yaw/pitch
    if (moved) this.opts.onMove({ ...p })
  }

  /** 按住左键开始持续挖掘（真实手感：进度累积到 1 才破坏） */
  beginBreak(): void {
    if (this.breaking) return
    this.breaking = true
    this.breakProgress = 0
    this.breakTargetKey = ''
    this.breakTargetHit = null
    this.opts.onSwing?.()
  }

  /** 松开左键 / 解锁 / 目标变化时结束挖掘 */
  endBreak(): void {
    if (!this.breaking) return
    this.breaking = false
    this.breakProgress = 0
    this.breakTargetKey = ''
    const hit = this.breakTargetHit
    this.breakTargetHit = null
    if (hit) this.opts.onDigAbort?.(hit)
    this.opts.onBreakProgress?.(null, 0)
  }

  /** 每帧推进挖掘进度；目标切换或不可破坏则重置 */
  private tickBreak(dt: number): void {
    if (!this.breaking) return
    const hit = this.target
    if (!hit) {
      this.endBreak()
      return
    }
    const key = `${hit.x},${hit.y},${hit.z}`
    if (key !== this.breakTargetKey) {
      // 目标换了：先取消上一块的挖掘，再对新目标起手（真实服务器靠起手包开始计时）
      const prev = this.breakTargetHit
      if (prev) this.opts.onDigAbort?.(prev)
      this.breakTargetKey = key
      this.breakTargetHit = hit
      this.breakProgress = 0
      if (isFinite(blockHardness(hit.id))) this.opts.onDigStart?.(hit)
    }
    const hardness = blockHardness(hit.id)
    if (!isFinite(hardness)) {
      // 不可破坏（基岩）：进度停在 0，不触发破坏
      this.opts.onBreakProgress?.(hit, 0)
      return
    }
    this.breakProgress = advanceBreak(this.breakProgress, dt, hardness)
    this.opts.onBreakProgress?.(hit, this.breakProgress)
    if (this.breakProgress >= 1) {
      this.breaking = false
      this.breakProgress = 0
      this.breakTargetKey = ''
      this.breakTargetHit = null
      this.opts.onBreak(hit.x, hit.y, hit.z)
      this.opts.onBreakProgress?.(null, 0)
    }
  }

  /** 当前是否与实心方块重叠（用于诊断“进服卡在方块里”） */
  isEmbedded(): boolean {
    return this.collidesAt(this.pose.x, this.pose.y, this.pose.z)
  }

  /**
   * 脱困：与方块重叠时（区块晚到、服务器传送到实心格），向上找最近的空位并落位。
   * 只抬不下，避免把玩家送到地下；返回是否真的移动了。
   */
  unstick(maxLift = 4): boolean {
    if (!this.isEmbedded()) return false
    const { x, z } = this.pose
    const from = Math.floor(this.pose.y)
    for (let d = 1; d <= maxLift; d++) {
      const ny = from + d
      if (!this.collidesAt(x, ny, z)) {
        this.setPose(x, ny, z)
        return true
      }
    }
    return false
  }

  private collidesAt(x: number, y: number, z: number): boolean {
    const minX = Math.floor(x - PLAYER_HALF_WIDTH)
    const maxX = Math.floor(x + PLAYER_HALF_WIDTH)
    const minY = Math.floor(y)
    const maxY = Math.floor(y + PLAYER_HEIGHT)
    const minZ = Math.floor(z - PLAYER_HALF_WIDTH)
    const maxZ = Math.floor(z + PLAYER_HALF_WIDTH)
    for (let bx = minX; bx <= maxX; bx++) {
      for (let by = minY; by <= maxY; by++) {
        for (let bz = minZ; bz <= maxZ; bz++) {
          if (isSolid(this.opts.getBlock(bx, by, bz))) return true
        }
      }
    }
    return false
  }

  /** 逐轴推进并在碰撞处贴合，小步长避免高速穿模 */
  private moveAxis(axis: 'x' | 'y' | 'z', delta: number): void {
    if (delta === 0) return
    const p = this.pose
    let remaining = delta
    const sign = Math.sign(delta)
    while (Math.abs(remaining) > 1e-6) {
      const step = sign * Math.min(Math.abs(remaining), MAX_STEP)
      const nx = axis === 'x' ? p.x + step : p.x
      const ny = axis === 'y' ? p.y + step : p.y
      const nz = axis === 'z' ? p.z + step : p.z
      if (this.collidesAt(nx, ny, nz)) {
        if (axis === 'y') {
          if (sign < 0) p.onGround = true
          this.vy = 0
        } else if (axis === 'x') {
          this.vx = 0
        } else {
          this.vz = 0
        }
        return
      }
      p.x = nx
      p.y = ny
      p.z = nz
      remaining -= step
    }
    if (axis === 'y' && sign < 0) {
      // 贴地判定：脚下 1cm 内有实心方块
      p.onGround = this.collidesAt(p.x, p.y - 0.02, p.z)
    }
  }

  // ---------- 视线与交互 ----------

  /** 眼睛位置 */
  eye(): [number, number, number] {
    return [this.pose.x, this.pose.y + EYE_HEIGHT, this.pose.z]
  }

  /** 视线单位方向（MC 语义：yaw 0 面向 +Z，pitch 正为低头） */
  direction(): [number, number, number] {
    return viewDirection(this.pose.yaw, this.pose.pitch)
  }

  /** DDA 体素遍历，返回第一个非空气方块及进入面法线 */
  raycast(maxDistance = REACH): RayHit | null {
    const [ox, oy, oz] = this.eye()
    const [dx, dy, dz] = this.direction()
    return raycastVoxels(this.opts.getBlock, ox, oy, oz, dx, dy, dz, maxDistance)
  }

  private updateTarget(): void {
    const hit = this.raycast()
    this.target = hit
    const k = hit ? `${hit.x},${hit.y},${hit.z},${hit.nx},${hit.ny},${hit.nz}` : ''
    if (k !== this.lastTargetKey) {
      this.lastTargetKey = k
      this.opts.onTargetChange(hit)
    }
  }

  /** 破坏准星所指方块（左键与自动化测试共用同一路径） */
  breakBlock(): void {
    const now = performance.now()
    if (now - this.lastBreakAt < BREAK_COOLDOWN_MS) return
    const hit = this.raycast()
    if (!hit) return
    this.lastBreakAt = now
    this.opts.onSwing?.()
    this.opts.onBreak(hit.x, hit.y, hit.z)
  }

  /** 在准星命中面的外侧放置方块（右键与自动化测试共用同一路径） */
  placeBlock(): void {
    const now = performance.now()
    if (now - this.lastPlaceAt < PLACE_COOLDOWN_MS) return
    const hit = this.raycast()
    if (!hit) return
    const x = hit.x + hit.nx
    const y = hit.y + hit.ny
    const z = hit.z + hit.nz
    // 不允许把方块放进自己身体里
    if (this.overlapsPlayer(x, y, z)) return
    this.lastPlaceAt = now
    this.opts.onSwing?.()
    this.opts.onPlace(hit)
  }

  private overlapsPlayer(x: number, y: number, z: number): boolean {
    const p = this.pose
    return (
      x + 1 > p.x - PLAYER_HALF_WIDTH &&
      x < p.x + PLAYER_HALF_WIDTH &&
      y + 1 > p.y &&
      y < p.y + PLAYER_HEIGHT &&
      z + 1 > p.z - PLAYER_HALF_WIDTH &&
      z < p.z + PLAYER_HALF_WIDTH
    )
  }

  dispose(): void {
    this.disposed = true
    for (const [target, type, fn] of this.handlers) target.removeEventListener(type, fn)
    this.handlers.length = 0
    this.keys.clear()
  }
}

/**
 * 挖掘进度推进（纯函数，便于单测）：按住秒数 → 进度 0..1。
 * hardness 为 Infinity（基岩等不可破坏方块）时进度恒为 0。
 */
export function advanceBreak(progress: number, dt: number, hardness: number): number {
  if (!isFinite(hardness) || hardness <= 0) return 0
  return Math.min(1, progress + dt / hardness)
}

export function wrapDeg(v: number): number {
  const r = v % 360
  return r < 0 ? r + 360 : r
}

/** 视角方向单位向量（MC 语义：yaw 0 面向 +Z，pitch 正为低头） */
export function viewDirection(yawDeg: number, pitchDeg: number): [number, number, number] {
  const yawRad = (yawDeg * Math.PI) / 180
  const pitchRad = (pitchDeg * Math.PI) / 180
  const cosP = Math.cos(pitchRad)
  return [-Math.sin(yawRad) * cosP, -Math.sin(pitchRad), Math.cos(yawRad) * cosP]
}

export type BlockGetter = (x: number, y: number, z: number) => number

/**
 * 纯函数 DDA 体素射线遍历（不依赖 DOM，可直接单测）。
 * 从 (ox,oy,oz) 沿单位方向 (dx,dy,dz) 前进，返回第一个非空气方块及其进入面的法线。
 */
export function raycastVoxels(
  getBlock: BlockGetter,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDistance = REACH,
): RayHit | null {
  let x = Math.floor(ox)
  let y = Math.floor(oy)
  let z = Math.floor(oz)
  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0

  const tDeltaX = stepX === 0 ? Infinity : Math.abs(1 / dx)
  const tDeltaY = stepY === 0 ? Infinity : Math.abs(1 / dy)
  const tDeltaZ = stepZ === 0 ? Infinity : Math.abs(1 / dz)

  const boundary = (o: number, i: number, step: number): number =>
    step > 0 ? i + 1 - o : step < 0 ? o - i : Infinity

  let tMaxX = stepX === 0 ? Infinity : boundary(ox, x, stepX) * tDeltaX
  let tMaxY = stepY === 0 ? Infinity : boundary(oy, y, stepY) * tDeltaY
  let tMaxZ = stepZ === 0 ? Infinity : boundary(oz, z, stepZ) * tDeltaZ

  let nx = 0
  let ny = 0
  let nz = 0
  let t = 0

  while (t <= maxDistance) {
    const id = getBlock(x, y, z)
    if (id !== 0) return { x, y, z, nx, ny, nz, id }
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      x += stepX
      t = tMaxX
      tMaxX += tDeltaX
      nx = -stepX
      ny = 0
      nz = 0
    } else if (tMaxY < tMaxZ) {
      y += stepY
      t = tMaxY
      tMaxY += tDeltaY
      nx = 0
      ny = -stepY
      nz = 0
    } else {
      z += stepZ
      t = tMaxZ
      tMaxZ += tDeltaZ
      nx = 0
      ny = 0
      nz = -stepZ
    }
  }
  return null
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

function mod(v: number, n: number): number {
  return ((v % n) + n) % n
}

/** 把命中面的法线转成 1.20+ block_place 的 direction（0下/1上/2北/3南/4西/5东） */
export function faceFromNormal(nx: number, ny: number, nz: number): number {
  if (ny > 0) return 1
  if (ny < 0) return 0
  if (nz > 0) return 3
  if (nz < 0) return 2
  if (nx > 0) return 5
  return 4
}
