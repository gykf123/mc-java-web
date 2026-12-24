import { atlasDataURL, ATLAS_COLS, ATLAS_ROWS, ATLAS_TILE_PX, tileIndex } from '../textures/atlas'
import { blockDef, type TileName } from '../world/blocks'
import { isTouchDevice } from '../input/touch'
import type { RemotePlayer, GatewayMode, ItemStackInfo, ServerMessage } from '../net/protocol'

type InventoryMessage = Extract<ServerMessage, { type: 'inventory' }>

export interface HudCallbacks {
  onJoin: (username: string, gateway: string, viewDistance: number) => void
  onChatSubmit: (text: string) => void
  onChatClose: () => void
  onRetry: () => void
  /** 快捷栏选择变化（点按某个槽）时回调 */
  onHotbarPick?: (index: number) => void
  /** 触屏破坏/放置按钮回调（复用 controls.breakBlock()/placeBlock()） */
  onBreakBlock?: () => void
  onPlaceBlock?: () => void
  /** 暂停菜单：回到游戏 */
  onResume: () => void
  /** 暂停菜单：断开当前会话并回到开始页 */
  onDisconnect: () => void
  /** 暂停菜单：切换音效开关，返回切换后是否静音 */
  onToggleSound: () => boolean
}

const EL = (tag: string, cls?: string, text?: string): HTMLElement => {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text !== undefined) el.textContent = text
  return el
}

/** 用图集渲染一个方块图标（尺寸 px，像素化） */
export function tileIcon(tile: TileName, size: number, atlasUrl: string): HTMLElement {
  const i = tileIndex(tile)
  const col = i % ATLAS_COLS
  const row = Math.floor(i / ATLAS_COLS)
  const scale = size / ATLAS_TILE_PX
  const el = EL('span', 'tile-icon')
  el.style.width = `${size}px`
  el.style.height = `${size}px`
  el.style.backgroundImage = `url(${atlasUrl})`
  el.style.backgroundSize = `${ATLAS_COLS * ATLAS_TILE_PX * scale}px ${ATLAS_ROWS * ATLAS_TILE_PX * scale}px`
  el.style.backgroundPosition = `${-col * size}px ${-row * size}px`
  return el
}

export class Hud {
  readonly root: HTMLElement
  private readonly overlay: HTMLElement
  private atlasUrl: string
  private cb: HudCallbacks | null = null

  private readonly notice = EL('div', 'notice')
  private readonly statsLine = EL('div', 'stats-line')
  private readonly debugBox = EL('pre', 'debug')
  private readonly chatLog = EL('div', 'chat-log')
  private readonly chatInput = document.createElement('input')
  private readonly chatBox = EL('div', 'chat-box')
  private readonly playerList = EL('div', 'player-list')
  private readonly crosshair = EL('div', 'crosshair')
  private readonly hearts = EL('div', 'hearts')
  private readonly foods = EL('div', 'foods')
  /** 经验条（快捷栏上方，原版位置）+ 等级数字 */
  private readonly xp = EL('div', 'xp')
  private readonly xpFill = EL('div', 'xp-fill')
  private readonly xpLevel = EL('div', 'xp-level')
  private readonly hotbar = EL('div', 'hotbar')
  /** 演示物品标注：只有 source='demo' 时显示，live 模式永不显示 */
  private readonly hotbarTag = EL('div', 'hotbar-tag', '演示物品')
  private readonly held = EL('div', 'held')
  private readonly toastBox = EL('div', 'toast')
  private readonly lockHint = EL('div', 'lock-hint', '点击画面锁定鼠标 · F3 调试 · T 聊天')
  /** 暂停菜单（Esc）：半透明遮罩 + 原版风格面板 */
  private readonly pauseMenu = EL('div', 'pause-menu')
  private readonly pauseInfo = EL('div', 'pause-info')
  private readonly pauseResume = EL('button', 'mc-button primary', '回到游戏') as HTMLButtonElement
  private readonly pauseSound = EL('button', 'mc-button', '音效：开') as HTMLButtonElement
  private readonly joinProgress = EL('div', 'join-progress')
  private debugVisible = false
  private chatOpen = false
  /** 聊天连续重复消息折叠（如登录插件反复刷 /login 提示） */
  private lastChatKey = ''
  private lastChatAt = 0
  private lastChatLine: HTMLElement | null = null
  private lastChatCount = 1
  private toastTimer: ReturnType<typeof setTimeout> | null = null
  /** 快捷栏数据：9 槽，全部来自网关 inventory 消息；null = 空槽（服务器没给就空手） */
  private slots: (ItemStackInfo | null)[] = new Array(9).fill(null)
  private slotSource: 'live' | 'demo' = 'live'
  private selectedSlot = 0

  constructor(hudRoot: HTMLElement, overlay: HTMLElement) {
    this.root = hudRoot
    this.overlay = overlay
    this.atlasUrl = atlasDataURL()

    // ----- HUD 结构 -----
    hudRoot.innerHTML = ''
    hudRoot.append(this.notice, this.debugBox, this.playerList, this.chatLog, this.chatBox, this.statsLine)
    const bottom = EL('div', 'hud-bottom')
    const bars = EL('div', 'bars')
    bars.append(this.hearts, this.foods)
    const xpBar = EL('div', 'xp-bar')
    xpBar.append(this.xpFill)
    this.xp.append(xpBar, this.xpLevel)
    bottom.append(bars, this.xp, this.hotbar, this.hotbarTag)
    hudRoot.append(this.crosshair, bottom, this.held, this.toastBox, this.lockHint)
    this.held.hidden = true
    this.debugBox.hidden = true
    this.playerList.hidden = true
    this.chatLog.hidden = false
    this.chatBox.hidden = true
    this.lockHint.hidden = true
    this.hotbarTag.hidden = true

    // ----- 暂停菜单（Esc） -----
    this.pauseMenu.hidden = true
    const pausePanel = EL('div', 'pause-panel')
    this.pauseResume.type = 'button'
    this.pauseSound.type = 'button'
    const pauseDisconnect = EL('button', 'mc-button', '断开连接') as HTMLButtonElement
    pauseDisconnect.type = 'button'
    this.pauseInfo.hidden = true
    pausePanel.append(
      EL('div', 'pause-title', '游戏菜单'),
      this.pauseInfo,
      this.pauseResume,
      this.pauseSound,
      pauseDisconnect,
      EL('div', 'pause-hint', 'Esc / 回到游戏 继续 · 多人游戏世界不会暂停'),
    )
    this.pauseMenu.append(pausePanel)
    // 挂到 body 而非 #hud：层级需高于触屏层（z-index 15），否则触屏下菜单按钮被触屏控件挡住
    document.body.append(this.pauseMenu)
    this.pauseResume.addEventListener('click', () => this.cb?.onResume())
    this.pauseSound.addEventListener('click', () => this.setSoundLabel(this.cb?.onToggleSound() ?? false))
    pauseDisconnect.addEventListener('click', () => this.cb?.onDisconnect())

    this.chatInput.type = 'text'
    this.chatInput.maxLength = 256
    this.chatInput.placeholder = '输入聊天内容，回车发送，Esc 取消'
    this.chatInput.autocomplete = 'off'
    this.chatBox.append(this.chatInput)
    this.chatInput.addEventListener('keydown', (ev) => {
      ev.stopPropagation()
      if (ev.key === 'Enter') {
        ev.preventDefault()
        const text = this.chatInput.value.trim()
        this.closeChat()
        if (text) this.cb?.onChatSubmit(text)
      } else if (ev.key === 'Escape') {
        ev.preventDefault()
        this.closeChat()
      }
    })
    this.chatInput.addEventListener('blur', () => {
      if (this.chatOpen) this.closeChat()
    })

    this.buildHearts()
    this.buildFoods()
    this.buildHotbar()
    this.buildOverlay()
  }

  setCallbacks(cb: HudCallbacks): void {
    this.cb = cb
  }

  // ---------- 开始页 ----------

  private buildOverlay(): void {
    const panel = EL('div', 'panel')
    const title = EL('h1', 'title', 'MINECRAFT JAVA WEB')
    const sub = EL('div', 'subtitle', '在浏览器里加入 Minecraft Java 服务器 · 无需安装客户端')

    // 徽章：一眼看出支持范围与安全姿态
    const badges = EL('div', 'badges')
    badges.append(
      EL('span', 'badge ok', 'Java 1.20.x / 1.21.x'),
      EL('span', 'badge', '离线演示开箱即用'),
      EL('span', 'badge', 'WSS 中继 · 零客户端安装'),
    )

    const form = EL('div', 'form')
    const userRow = EL('label', 'field')
    userRow.append(EL('span', 'label', '用户名'))
    const userInput = document.createElement('input')
    userInput.className = 'mc-input'
    userInput.id = 'username'
    userInput.maxLength = 16
    userInput.spellcheck = false
    userInput.autocomplete = 'off'
    userInput.placeholder = 'Steve（3-16 位字母数字下划线）'
    userInput.value = 'Steve'
    userRow.append(userInput)

    const gwRow = EL('label', 'field')
    gwRow.append(EL('span', 'label', '网关地址'))
    const gwInput = document.createElement('input')
    gwInput.className = 'mc-input'
    gwInput.id = 'gateway'
    gwInput.spellcheck = false
    gwInput.autocomplete = 'off'
    gwInput.placeholder = 'wss://api.example.com（留空则自动探测）'
    gwRow.append(gwInput)

    const serverRow = EL('label', 'field')
    serverRow.append(EL('span', 'label', '目标服务器'))
    const serverInput = document.createElement('input')
    serverInput.className = 'mc-input'
    serverInput.id = 'target'
    serverInput.readOnly = true
    serverInput.value = '由网关决定（离线演示：内置世界；live：MC_HOST:MC_PORT）'
    serverRow.append(serverInput)

    const vdRow = EL('label', 'field')
    vdRow.append(EL('span', 'label', '视距（区块）'))
    const vdInput = document.createElement('input')
    vdInput.className = 'mc-input'
    vdInput.id = 'viewdistance'
    vdInput.type = 'number'
    vdInput.min = '1'
    vdInput.max = '4'
    // 触屏设备（iPad 等）默认视距 2：填充率与网格化压力都低很多，帧率明显更稳
    vdInput.value = isTouchDevice() ? '2' : '3'
    vdRow.append(vdInput)

    form.append(userRow, gwRow, serverRow, vdRow)

    const status = EL('div', 'status')
    status.id = 'join-status'
    this.joinProgress.id = 'join-progress'
    this.joinProgress.hidden = true
    this.joinProgress.append(EL('div', 'join-progress-bar'))
    const joinBtn = EL('button', 'mc-button primary', '加入世界') as HTMLButtonElement
    joinBtn.id = 'join-button'
    joinBtn.type = 'button'
    const retryBtn = EL('button', 'mc-button', '重新连接') as HTMLButtonElement
    retryBtn.type = 'button'
    retryBtn.hidden = true
    const row = EL('div', 'button-row')
    row.append(joinBtn, retryBtn)

    const foot = EL('div', 'foot')
    foot.append(
      EL('div', '', '离线演示模式使用网关内置世界与本地机器人，无需任何外部服务器。'),
      EL('div', '', 'live 模式由网关出站连接 MC 服务器，要求 VPS 能访问 25565 端口。'),
      EL('div', '', '仓库零密钥：凭证只来自环境变量 / GitHub Secrets。'),
    )
    panel.append(title, sub, badges, form, this.joinProgress, row, status, foot)
    this.overlay.innerHTML = ''
    this.overlay.append(panel)

    joinBtn.addEventListener('click', () => {
      const username = userInput.value.trim()
      const gateway = gwInput.value.trim()
      const vd = Math.min(4, Math.max(1, Math.round(Number(vdInput.value) || 3)))
      if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
        this.setJoinStatus('用户名需为 3-16 位字母、数字或下划线', true)
        userInput.focus()
        return
      }
      if (gateway && !/^wss?:\/\//i.test(gateway)) {
        this.setJoinStatus('网关地址必须以 ws:// 或 wss:// 开头', true)
        gwInput.focus()
        return
      }
      this.setJoinStatus('正在连接网关…')
      this.cb?.onJoin(username, gateway, vd)
    })
    retryBtn.addEventListener('click', () => this.cb?.onRetry())
    userInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') joinBtn.click()
    })
  }

  setJoinStatus(text: string, isError = false): void {
    const el = this.overlay.querySelector('#join-status')
    if (!el) return
    el.textContent = text
    el.classList.toggle('error', isError)
    // 等待中的提示以省略号结尾：显示扫描式进度条；出错或已完成则收起
    this.joinProgress.hidden = isError || !text.endsWith('…')
  }

  showRetry(show: boolean): void {
    const btns = this.overlay.querySelectorAll<HTMLButtonElement>('.mc-button')
    if (btns.length >= 2) btns[1].hidden = !show
  }

  showOverlay(): void {
    this.pauseMenu.hidden = true
    this.overlay.hidden = false
    this.root.hidden = true
    if (document.pointerLockElement) document.exitPointerLock()
  }

  hideOverlay(): void {
    this.overlay.hidden = true
    this.root.hidden = false
    this.joinProgress.hidden = true
  }

  // ---------- 状态显示 ----------

  setConnection(label: string, mode: 'connecting' | 'open' | 'closed', detail?: string): void {
    this.statsLine.textContent = detail ? `${label} · ${detail}` : label
    this.statsLine.dataset.mode = mode
  }

  setNotice(notice: string, motd: string, mode: GatewayMode): void {
    // offline 必须显著标注「非真实服务器连接」；paper 是真实服务器，只提示中继身份
    if (mode === 'offline') {
      this.notice.textContent = `${notice} · ${motd}`
    } else if (mode === 'paper') {
      this.notice.textContent = notice ? `${motd} · ${notice}` : motd
    } else {
      this.notice.textContent = motd
    }
    this.notice.classList.toggle('offline', mode === 'offline')
    this.notice.classList.toggle('paper', mode === 'paper')
  }

  setLockHint(visible: boolean): void {
    if (this.isPauseOpen) {
      this.lockHint.hidden = true
      return
    }
    this.lockHint.hidden = !visible
  }

  /** 打开暂停菜单（Esc 或触屏暂停按钮）；info 显示在标题下方（服务器/模式） */
  showPauseMenu(info = ''): void {
    this.pauseInfo.textContent = info
    this.pauseInfo.hidden = !info
    this.pauseMenu.hidden = false
    this.lockHint.hidden = true
    // 焦点放到「回到游戏」，回车/空格可直接继续；同时避免焦点留在被遮住的控件上
    this.pauseResume.focus()
  }

  hidePauseMenu(): void {
    this.pauseMenu.hidden = true
    if (document.activeElement === this.pauseResume) this.pauseResume.blur()
  }

  get isPauseOpen(): boolean {
    return !this.pauseMenu.hidden
  }

  setSoundLabel(muted: boolean): void {
    this.pauseSound.textContent = muted ? '音效：关' : '音效：开'
  }

  openChat(): void {
    if (!this.root.hidden) this.chatBox.hidden = false
    this.chatOpen = true
    this.chatInput.value = ''
    this.chatInput.focus()
  }

  closeChat(): void {
    this.chatOpen = false
    this.chatBox.hidden = true
    this.chatInput.blur()
    this.cb?.onChatClose()
  }

  get isChatOpen(): boolean {
    return this.chatOpen
  }

  addChat(from: string, text: string): void {
    const now = Date.now()
    const key = `${from}\u0000${text}`
    // 8 秒内连续相同的消息（如登录插件反复提示 /login）折叠为一行计数，避免刷屏
    if (
      key === this.lastChatKey &&
      now - this.lastChatAt < 8000 &&
      this.lastChatLine &&
      this.lastChatLine.parentElement === this.chatLog
    ) {
      this.lastChatCount += 1
      const body = this.lastChatLine.querySelector('.chat-text')
      if (body) body.textContent = ` ${text} ×${this.lastChatCount}`
      this.lastChatAt = now
      this.chatLog.classList.remove('faded')
      window.setTimeout(() => this.chatLog.classList.add('faded'), 5000)
      return
    }
    const line = EL('div', 'chat-line')
    const who = EL('span', 'chat-from', from)
    const body = EL('span', 'chat-text', ` ${text}`)
    line.append(who, body)
    this.chatLog.append(line)
    while (this.chatLog.childElementCount > 12) this.chatLog.firstElementChild?.remove()
    this.lastChatKey = key
    this.lastChatAt = now
    this.lastChatLine = line
    this.lastChatCount = 1
    // 5 秒无新消息后淡出（悬停时 CSS 保持可见）
    this.chatLog.classList.remove('faded')
    window.setTimeout(() => this.chatLog.classList.add('faded'), 5000)
  }

  toast(text: string, ms = 2500): void {
    this.toastBox.textContent = text
    this.toastBox.hidden = false
    if (this.toastTimer) clearTimeout(this.toastTimer)
    this.toastTimer = setTimeout(() => {
      this.toastBox.hidden = true
    }, ms)
  }

  setHealth(health: number, food: number): void {
    const h = Math.max(0, Math.min(20, Math.round(health)))
    const f = Math.max(0, Math.min(20, Math.round(food)))
    this.hearts.dataset.value = String(h)
    this.foods.dataset.value = String(f)
    this.hearts.querySelectorAll('.heart').forEach((el, i) => {
      el.classList.toggle('full', i * 2 + 2 <= h)
      el.classList.toggle('half', i * 2 + 1 === h)
    })
    this.foods.querySelectorAll('.food').forEach((el, i) => {
      el.classList.toggle('full', i * 2 + 2 <= f)
      el.classList.toggle('half', i * 2 + 1 === f)
    })
  }

  /** 经验条进度（0..1）与等级；数据只来自服务器 experience 包，离线模式恒为 0 级 */
  setExperience(bar: number, level: number): void {
    const b = Math.max(0, Math.min(1, Number.isFinite(bar) ? bar : 0))
    const lv = Math.max(0, Math.floor(Number.isFinite(level) ? level : 0))
    this.xpFill.style.width = `${Math.round(b * 100)}%`
    this.xpLevel.textContent = lv > 0 ? String(lv) : ''
    this.xpLevel.hidden = lv <= 0
    this.xp.dataset.level = String(lv)
  }

  setHotbar(index: number): void {
    const i = ((index % 9) + 9) % 9
    this.selectedSlot = i
    this.hotbar.dataset.selected = String(i)
    document.body.dataset.hotbar = String(i)
    this.hotbar.querySelectorAll('.slot').forEach((el, j) => el.classList.toggle('selected', j === i))
    this.setHeld(this.slots[i] ?? null)
  }

  /**
   * 用网关下发的真实背包数据重建快捷栏。
   * live：服务器没给的槽就是空槽，不显示任何物品、不显示手持物；
   * demo：离线演示世界的固定物品，额外亮出「演示物品」标注以示区分。
   */
  setInventory(inv: InventoryMessage): void {
    this.slotSource = inv.source
    this.slots = Array.from({ length: 9 }, (_, i) => inv.slots?.[i] ?? null)
    this.hotbarTag.hidden = inv.source !== 'demo'
    this.hotbar.title = inv.source === 'demo' ? '离线演示物品（非真实服务器背包）' : '服务器背包（快捷栏 36-44）'
    this.renderSlots()
    this.setHotbar(inv.selected)
  }

  /** 真实贴图包加载完成后替换 HUD 图标用的图集地址，并重绘快捷栏/手持物 */
  setAtlasUrl(url: string): void {
    if (url === this.atlasUrl) return
    this.atlasUrl = url
    this.renderSlots()
    this.setHotbar(this.selectedSlot)
  }

  /** 当前选中的槽内容（没有则 null） */
  get selectedItem(): ItemStackInfo | null {
    return this.slots[this.selectedSlot] ?? null
  }

  private renderSlots(): void {
    this.hotbar.innerHTML = ''
    for (let i = 0; i < 9; i++) {
      const item = this.slots[i]
      const slot = EL('div', 'slot')
      slot.dataset.index = String(i)
      slot.style.setProperty('--i', String(i))
      if (item) {
        slot.title = item.count > 1 ? `${item.label} ×${item.count}` : item.label
        if (this.slotSource === 'demo') slot.dataset.demo = '1'
        slot.append(this.itemIcon(item, 32))
        if (item.count > 1) slot.append(EL('span', 'slot-count', String(item.count)))
      } else {
        slot.title = '空槽'
      }
      slot.addEventListener('click', () => this.cb?.onHotbarPick?.(i))
      this.hotbar.append(slot)
    }
  }

  /** 槽内图标：可放置方块用图集瓦片；其它物品用文字首字，绝不伪造方块贴图 */
  private itemIcon(item: ItemStackInfo, size: number): HTMLElement {
    if (item.blockId !== undefined && blockDef(item.blockId).id !== 0) {
      return tileIcon(blockDef(item.blockId).top, size, this.atlasUrl)
    }
    return EL('span', 'slot-glyph', item.label.slice(0, 1))
  }

  private setHeld(item: ItemStackInfo | null): void {
    // 手持物已由 3D 第一人称手臂渲染（renderer.setHeldBlock），DOM 图标不再显示
    void item
    this.held.hidden = true
    this.held.textContent = ''
    this.held.style.backgroundImage = 'none'
  }

  setPlayers(players: RemotePlayer[]): void {
    this.playerList.innerHTML = ''
    const head = EL('div', 'player-list-head', `在线玩家（${players.length}）`)
    this.playerList.append(head)
    for (const p of players) {
      const line = EL('div', 'player-line')
      line.append(EL('span', 'player-name', p.name), EL('span', 'player-dist', `${Math.round(p.x)}, ${Math.round(p.y)}, ${Math.round(p.z)}`))
      this.playerList.append(line)
    }
  }

  togglePlayerList(): void {
    this.playerList.hidden = !this.playerList.hidden
  }

  toggleDebug(): void {
    this.debugVisible = !this.debugVisible
    this.debugBox.hidden = !this.debugVisible
  }

  setDebug(lines: string[] | null): void {
    if (!this.debugVisible || !lines) return
    this.debugBox.textContent = lines.join('\n')
  }

  get isDebugVisible(): boolean {
    return this.debugVisible
  }

  // ---------- 内部构建 ----------

  private buildHearts(): void {
    this.hearts.innerHTML = ''
    this.hearts.title = '生命值'
    for (let i = 0; i < 10; i++) {
      const el = EL('span', 'heart')
      el.style.setProperty('--i', String(i))
      this.hearts.append(el)
    }
    this.hearts.dataset.value = '20'
  }

  private buildHotbar(): void {
    this.hotbar.innerHTML = ''
    // 初始不放任何物品：真实数据到达前快捷栏就是空的（由 setInventory 填充）
    this.renderSlots()
    this.setHotbar(0)
  }

  /** 新会话开始：丢弃上一局的背包，等服务器重新下发 */
  resetInventory(): void {
    this.slots = new Array(9).fill(null)
    this.hotbarTag.hidden = true
    this.renderSlots()
    this.setHotbar(0)
  }

  private buildFoods(): void {
    this.foods.innerHTML = ''
    this.foods.title = '饥饿值'
    for (let i = 0; i < 10; i++) {
      const el = EL('span', 'food')
      el.style.setProperty('--i', String(i))
      this.foods.append(el)
    }
    this.foods.dataset.value = '20'
  }

  // ---------- 触屏 HUD 按钮（P0-1） ----------
  private buildTouchButtons(): void {
    const touchLayer = document.querySelector('.touch-layer')
    if (!touchLayer) return

    // 破坏按钮（左下角，复用 controls.breakBlock()）
    const breakBtn = document.createElement('button')
    breakBtn.className = 'touch-btn touch-break'
    breakBtn.textContent = '破坏'
    breakBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault()
      this.cb?.onBreakBlock?.()
    })
    touchLayer.appendChild(breakBtn)

    // 放置按钮（右下角，复用 controls.placeBlock()）
    const placeBtn = document.createElement('button')
    placeBtn.className = 'touch-btn touch-place'
    placeBtn.textContent = '放置'
    placeBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault()
      this.cb?.onPlaceBlock?.()
    })
    touchLayer.appendChild(placeBtn)
  }

  // 外部调用：世界就绪后构建触屏按钮
  buildTouchUI(): void {
    this.buildTouchButtons()
  }
}
