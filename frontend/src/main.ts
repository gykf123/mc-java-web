// 前端装配层：把 Renderer（GPU）、mesher Worker（网格化）、GatewayClient（WS）、
// Controls（输入与物理）、Hud（界面）串起来，并维护一份本地体素缓存供碰撞与射线拾取使用。
import './style.css'
import { Renderer, loadSkinTexture, type RemoteAvatar } from './render/renderer'
import type { WorkerIn, WorkerOut } from './render/mesher.worker'
import { GatewayClient, type ConnectionStatus } from './net/client'
import type { ServerMessage, PlayerState, GatewayMode } from './net/protocol'
import { Controls, faceFromNormal, type RayHit } from './input/controls'
import { TouchControls, isTouchDevice } from './input/touch'
import { Hud } from './hud/hud'
import { loadAtlasTexture, PACK_ATLAS_URL, createCrackTexture } from './textures/atlas'
import { CHUNK_SIZE, WORLD_HEIGHT, AIR, WATER } from './world/blocks'
import { decodeChunkPayload, chunkKey } from './world/chunk'
import { TICKS_PER_SECOND, wrapDayTime } from './render/daylight'
import { AudioPlayer, soundMaterial } from './render/audio'

const canvas = document.getElementById('viewport') as HTMLCanvasElement | null
const hudRoot = document.getElementById('hud')
const overlay = document.getElementById('overlay')
if (!canvas || !hudRoot || !overlay) throw new Error('页面缺少必要的容器元素')

const hud = new Hud(hudRoot, overlay)
const renderer = new Renderer(canvas)
const audio = new AudioPlayer()
// 浏览器自动播放策略：首次用户手势后解锁 AudioContext 并预取原版音效
const unlockAudio = (): void => audio.unlock()
window.addEventListener('pointerdown', unlockAudio, { passive: true })
window.addEventListener('keydown', (ev) => {
  unlockAudio()
  const tag = (ev.target as HTMLElement | null)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA') return
  if (ev.code === 'Escape') {
    // 背包界面优先关闭；其次暂停菜单开关；聊天框的 Esc 由 chatInput 自己处理
    if (hud.isInventoryOpen) { hud.closeInventory(); return }
    if (!worldReady || hud.isChatOpen) return
    if (hud.isPauseOpen) resumeFromPause()
    else openPauseMenu()
    return
  }
  if (ev.code === 'KeyE' && worldReady && !hud.isChatOpen && !hud.isPauseOpen) {
    // E 键开合背包界面（打开/关闭都在这里统一处理，避免同一次按键被重复响应）
    ev.preventDefault()
    if (hud.isInventoryOpen) hud.closeInventory()
    else openInventory()
    return
  }
  if (hud.isInventoryOpen) {
    // 背包界面打开时接管按键：数字键 1-9 与悬停槽交换；Q 丢弃
    if (ev.code.startsWith('Digit')) {
      const n = Number(ev.code.slice(5))
      const slot = hud.hoveredSlot
      if (slot !== null && n >= 1 && n <= 9) { ev.preventDefault(); client?.send({ type: 'click_slot', slot, button: n - 1, mode: 2 }) }
      return
    }
    if (ev.code === 'KeyQ') {
      ev.preventDefault()
      const slot = hud.hoveredSlot
      client?.send({ type: 'click_slot', slot: slot ?? -999, button: ev.ctrlKey ? 1 : 0, mode: 4 })
      return
    }
    return
  }
  if (ev.code === 'KeyM') {
    const muted = audio.toggleMute()
    if (hud.isPauseOpen) hud.setSoundLabel(muted)
    hud.toast(muted ? '已静音（M 恢复）' : '已开启音效', 1200)
  }
})

/** 本地体素缓存：区块坐标 -> 16*128*16 的方块 id */
const voxels = new Map<string, Uint8Array>()
/** 每个区块的 section 级 biome 名（来自网关 chunk 消息的 biomes 字段，用于 F3 核对） */
const chunkBiomes = new Map<string, string[]>()
/** 已向网关请求但尚未收到的区块，避免重复请求 */
const pendingChunks = new Set<string>()
/** 远程玩家（含演示机器人）最新状态，渲染前做插值 */
const remotePlayers = new Map<string, PlayerState>()

let client: GatewayClient | null = null
let controls: Controls | null = null
let touch: TouchControls | null = null
let worker: Worker | null = null

let mode: GatewayMode = 'offline' // 由 welcome 决定，仅用于界面标注
/** Paper 插件模式的区块窗口基座（welcome.baseY）；前端把局部层当世界 y 渲染，非 0 会错位 */
let chunkBaseY = 0
let worldReady = false
let renderRadius = 3
let localHealth = 20
let localFood = 20
let lastMoveSentAt = 0
let lastSentYaw = 0
let lastSentPitch = 0
let lastSentOnGround = false
let spawnPoint = { x: 0.5, y: 70, z: 0.5 }
let selfId = ''
const bootAt = performance.now()
let firstFrameMs: number | null = null

// 诊断用：记录 welcome / teleport 的时序，用于排查「进服卡在方块里」
let teleportCount = 0
let lastTeleport: { x: number; y: number; z: number; at: number } | null = null
let welcomeAt: number | null = null

// 昼夜循环：live/paper 用服务器下发的真实时间 + 20 tick/s 本地插值；
// offline 演示模式从正午开始本地推进，并明确标注为演示时间（绝不当作服务器真实时间）
let worldTime = 6000
let lastServerTimeAt = 0
let lastAppliedTime = -1
// 粒子触发用的上一帧状态（落地 / 入水）
let wasOnGround = false
let wasInWater = false

/** 读世界坐标处方块；越界与未加载区块按空气处理 */
function getBlock(x: number, y: number, z: number): number {
  if (y < 0 || y >= WORLD_HEIGHT) return AIR
  const cx = Math.floor(x / CHUNK_SIZE)
  const cz = Math.floor(z / CHUNK_SIZE)
  const data = voxels.get(chunkKey(cx, cz))
  if (!data) return AIR
  const lx = x - cx * CHUNK_SIZE
  const lz = z - cz * CHUNK_SIZE
  return data[(y * CHUNK_SIZE + lx) * CHUNK_SIZE + lz]
}

function setBlock(x: number, y: number, z: number, id: number): boolean {
  if (y < 0 || y >= WORLD_HEIGHT) return false
  const cx = Math.floor(x / CHUNK_SIZE)
  const cz = Math.floor(z / CHUNK_SIZE)
  const data = voxels.get(chunkKey(cx, cz))
  if (!data) return false
  const lx = x - cx * CHUNK_SIZE
  const lz = z - cz * CHUNK_SIZE
  const i = (y * CHUNK_SIZE + lx) * CHUNK_SIZE + lz
  if (data[i] === id) return false
  data[i] = id
  return true
}

const toAvatars = (): RemoteAvatar[] =>
  [...remotePlayers.values()].map((p) => ({
    id: p.id,
    name: p.name,
    x: p.x,
    y: p.y,
    z: p.z,
    yaw: p.yaw,
    entity: p.entity,
    entityType: p.entityType,
    skinUrl: p.skinUrl,
  }))

function syncAvatars(): void {
  renderer.setRemotePlayers(toAvatars())
  // Tab 玩家列表只列真人玩家，不把实体当作玩家展示
  hud.setPlayers([...remotePlayers.values()].filter((p) => !p.entity))
}

function ensureWorker(): Worker {
  if (worker) return worker
  const w = new Worker(new URL('./render/mesher.worker.ts', import.meta.url), { type: 'module' })
  w.onmessage = (ev: MessageEvent<WorkerOut>) => {
    const msg = ev.data
    if (msg.type === 'mesh') {
      renderer.setChunk(msg.cx, msg.cz, msg.opaque, msg.water)
      return
    }
    if (msg.type === 'error') console.warn('[mesher]', msg.message, msg.cx, msg.cz)
  }
  w.onerror = (ev) => console.error('[mesher] worker 崩溃', ev.message)
  worker = w
  return w
}

/** 视距外或重连后清理：卸载 GPU 网格并丢弃体素缓存 */
function unloadChunk(cx: number, cz: number): void {
  const k = chunkKey(cx, cz)
  if (!voxels.has(k)) return
  voxels.delete(k)
  chunkBiomes.delete(k)
  pendingChunks.delete(k)
  renderer.removeChunk(cx, cz)
  worker?.postMessage({ type: 'remove', cx, cz } satisfies WorkerIn)
}

function pruneChunks(px: number, pz: number): void {
  const pcx = Math.floor(px / CHUNK_SIZE)
  const pcz = Math.floor(pz / CHUNK_SIZE)
  const limit = renderRadius + 1
  for (const k of [...voxels.keys()]) {
    const [cx, cz] = k.split(',').map(Number)
    if (Math.max(Math.abs(cx - pcx), Math.abs(cz - pcz)) > limit) unloadChunk(cx, cz)
  }
}

/** 视距内缺失的区块主动补请求（丢包或快速移动导致） */
function requestMissingChunks(px: number, pz: number): void {
  if (!client || !client.isOpen) return
  const pcx = Math.floor(px / CHUNK_SIZE)
  const pcz = Math.floor(pz / CHUNK_SIZE)
  for (let dx = -renderRadius; dx <= renderRadius; dx++) {
    for (let dz = -renderRadius; dz <= renderRadius; dz++) {
      const k = chunkKey(pcx + dx, pcz + dz)
      if (voxels.has(k) || pendingChunks.has(k)) continue
      pendingChunks.add(k)
      client.send({ type: 'chunk_request', cx: pcx + dx, cz: pcz + dz })
    }
  }
}

function onServerMessage(msg: ServerMessage): void {
  switch (msg.type) {
    case 'welcome': {
      welcomeAt = performance.now()
      mode = msg.mode
      lastServerTimeAt = 0
      lastAppliedTime = -1
      wasOnGround = false
      wasInWater = false
      chunkBaseY = msg.baseY ?? 0
      selfId = msg.player.id
      renderRadius = msg.renderRadius
      worldReady = true
      // 新一轮会话：旧世界的体素与网格全部作废
      voxels.clear()
      chunkBiomes.clear()
      pendingChunks.clear()
      remotePlayers.clear()
      renderer.clearChunks()
      ensureWorker().postMessage({ type: 'clear' } satisfies WorkerIn)
      renderer.setFogDistance(renderRadius)
      spawnPoint = { x: msg.player.x, y: msg.player.y, z: msg.player.z }
      controls?.setPose(msg.player.x, msg.player.y, msg.player.z, msg.player.yaw, msg.player.pitch)
      hud.setNotice(msg.notice, msg.motd, msg.mode)
      // 新会话：先清空快捷栏，等网关下发 inventory（live 服务器不给就是空手）
      hud.resetInventory()
      hud.setHealth(localHealth, localFood)
      hud.setExperience(0, 0)
      hud.setConnection(
        `已连接 ${msg.version}`,
        'open',
        msg.mode === 'offline' ? '离线演示' : msg.mode === 'paper' ? 'Paper 插件中继' : '真实服务器',
      )
      hud.hideOverlay()
      // 触屏模式没有指针锁定，不提示「点击画面进入游戏」
      hud.setLockHint(!controls?.isTouchMode)
      if (msg.mode === 'offline') {
        hud.toast('离线演示世界（非真实服务器连接）')
      } else if (msg.mode === 'paper') {
        hud.toast(`已通过插件中继进入 ${msg.motd}`)
        if (chunkBaseY !== 0) {
          hud.toast(`插件 base-y=${chunkBaseY}，地形会错位；请在 config.yml 设 base-y: 0`)
        }
      } else {
        hud.toast(`已进入 ${msg.motd}`)
      }
      requestMissingChunks(msg.player.x, msg.player.z)
      break
    }
    case 'chunk': {
      const data = decodeChunkPayload(msg.cols)
      const k = chunkKey(msg.cx, msg.cz)
      pendingChunks.delete(k)
      if (!data) {
        console.warn('[chunk] 负载解码失败', msg.cx, msg.cz)
        break
      }
      voxels.set(k, data)
      if (msg.biomes && msg.biomes.length) chunkBiomes.set(k, msg.biomes)
      ensureWorker().postMessage({ type: 'chunk', cx: msg.cx, cz: msg.cz, cols: msg.cols } satisfies WorkerIn)
      // 区块晚到：玩家可能已经嵌进地形（例如服务器传送后才收到区块），向上脱困
      if (controls?.isEmbedded()) {
        const lifted = controls.unstick()
        if (lifted) console.info('[chunk] 区块到达后脱困，已抬升到空位', controls.pose.y)
      }
      break
    }
    case 'players': {
      // player_info 只带名字/皮肤（坐标为 0），保留此前 player_move/spawn 的实时位置与实体身份
      const next = new Map<string, PlayerState>()
      for (const p of msg.players) {
        if (p.id === selfId) continue
        const prev = remotePlayers.get(p.id)
        next.set(p.id, {
          ...p,
          x: prev?.x ?? p.x,
          y: prev?.y ?? p.y,
          z: prev?.z ?? p.z,
          yaw: prev?.yaw ?? p.yaw,
          pitch: prev?.pitch ?? p.pitch,
          entity: prev?.entity ?? p.entity,
          entityType: prev?.entityType ?? p.entityType,
          skinUrl: p.skinUrl ?? prev?.skinUrl,
        })
      }
      remotePlayers.clear()
      for (const [id, p] of next) remotePlayers.set(id, p)
      syncAvatars()
      break
    }
    case 'player_move': {
      if (msg.player.id === selfId) break
      // entity_teleport 不带 entity 标记时，保留此前 spawn 建立的实体身份
      const prev = remotePlayers.get(msg.player.id)
      remotePlayers.set(msg.player.id, {
        ...msg.player,
        entity: msg.player.entity ?? prev?.entity,
        entityType: msg.player.entityType ?? prev?.entityType,
        skinUrl: msg.player.skinUrl ?? prev?.skinUrl,
      })
      syncAvatars()
      break
    }
    case 'player_leave': {
      remotePlayers.delete(msg.id)
      syncAvatars()
      break
    }
    case 'entity_delta': {
      // 实体的相对移动：在缓存位置上累加增量，再同步渲染
      const p = remotePlayers.get(msg.id)
      if (p) {
        p.x += msg.dx
        p.y += msg.dy
        p.z += msg.dz
        syncAvatars()
      }
      break
    }
    case 'chat': {
      hud.addChat(msg.from, msg.text)
      break
    }
    case 'block_set': {
      const oldId = getBlock(msg.x, msg.y, msg.z)
      if (setBlock(msg.x, msg.y, msg.z, msg.id)) {
        ensureWorker().postMessage({ type: 'set', x: msg.x, y: msg.y, z: msg.z, id: msg.id } satisfies WorkerIn)
        // 方块被破坏（变空气）→ 在原位炸出对应方块碎屑 + 原版破坏音
        if (msg.id === AIR && oldId !== AIR) {
          renderer.spawnBlockParticles(msg.x, msg.y, msg.z, oldId)
          audio.play('break', soundMaterial(oldId))
        } else if (msg.id !== AIR && oldId === AIR) {
          audio.play('place', soundMaterial(msg.id))
        }
      }
      break
    }
    case 'teleport': {
      teleportCount += 1
      lastTeleport = { x: msg.x, y: msg.y, z: msg.z, at: performance.now() }
      controls?.setPose(msg.x, msg.y, msg.z, msg.yaw, msg.pitch)
      requestMissingChunks(msg.x, msg.z)
      break
    }
    case 'health': {
      if (msg.health < localHealth) audio.play('hurt', 'stone', 0.8)
      localHealth = msg.health
      localFood = msg.food
      hud.setHealth(msg.health, msg.food)
      break
    }
    case 'inventory': {
      // 快捷栏唯一数据来源：服务器背包（live）或演示世界（demo），绝无本地兜底物品
      hud.setInventory(msg)
      break
    }
    case 'time': {
      // 服务器真实世界时间（仅 live/paper 会下发），据此校正本地插值基准
      worldTime = wrapDayTime(msg.dayTime)
      lastServerTimeAt = performance.now()
      break
    }
    case 'experience': {
      // 服务器真实经验条与等级（仅 live 会下发）；离线模式恒为 0 级
      hud.setExperience(msg.bar, msg.level)
      break
    }
    case 'error': {
      hud.toast(`网关提示：${msg.message}`)
      break
    }
    default:
      break
  }
}

function setupControls(): Controls {
  const c = new Controls({
    canvas: canvas as HTMLCanvasElement,
    getBlock,
    onMove: (pose) => {
      const now = performance.now()
      const lookChanged = Math.abs(pose.yaw - lastSentYaw) > 0.01 || Math.abs(pose.pitch - lastSentPitch) > 0.01
      const groundChanged = pose.onGround !== lastSentOnGround
      // 位置高频更新可节流，但转头与着地状态必须立即上报（空中挖掘降速 5 倍）
      if (!lookChanged && !groundChanged && now - lastMoveSentAt < 50) return
      lastMoveSentAt = now
      lastSentYaw = pose.yaw
      lastSentPitch = pose.pitch
      lastSentOnGround = pose.onGround
      client?.send({ type: 'move', x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, pitch: pose.pitch, onGround: pose.onGround })
    },
    onBreak: (x, y, z) => {
      // 破坏当前瞄准的方块：改为空气（live 模式下是挖掘收尾包）
      if (!client?.isOpen) return
      client.send({ type: 'block_set', x, y, z, id: AIR })
    },
    onDigStart: (hit) => {
      if (!client?.isOpen) return
      client.send({ type: 'dig', x: hit.x, y: hit.y, z: hit.z, id: hit.id, action: 'start' })
    },
    onDigAbort: (hit) => {
      if (!client?.isOpen) return
      client.send({ type: 'dig', x: hit.x, y: hit.y, z: hit.z, action: 'abort' })
    },
    onPlace: (hit) => {
      if (!client?.isOpen) return
      // 只有手持真实方块物品才能放置；空手或非方块物品直接忽略（不凭空造方块）
      const id = hud.selectedItem?.blockId
      if (id === undefined || id === AIR) {
        hud.toast('手上没有可放置的方块', 1200)
        return
      }
      client.send({
        type: 'block_set',
        x: hit.x + hit.nx, y: hit.y + hit.ny, z: hit.z + hit.nz,
        id,
        // 附上命中面法线方向：live 模式据此还原原版 block_place（location=被点击方块 + direction=面号）
        face: faceFromNormal(hit.nx, hit.ny, hit.nz),
      })
    },
    onHotbarSelect: (index) => {
      audio.play('click', 'stone', 0.5)
      hud.setHotbar(index)
      client?.send({ type: 'select_slot', index })
      const item = hud.selectedItem
      hud.toast(item ? item.label : '空槽', 1200)
    },
    onToggleDebug: () => hud.toggleDebug(),
    onTogglePlayerList: () => hud.togglePlayerList(),
    onOpenChat: () => {
      if (!worldReady) return
      c.unlock()
      touch?.reset()
      hud.openChat()
    },
    onLockChange: (locked) => {
      if (!worldReady) return
      hud.setLockHint(!locked && !hud.isChatOpen && !hud.isPauseOpen && !hud.isInventoryOpen && !c.isTouchMode)
    },
    onTargetChange: (hit: RayHit | null) => {
      renderer.setHighlight(hit ? hit.x : null, hit?.y ?? 0, hit?.z ?? 0)
      renderer.setCrack(null)
    },
    onSwing: () => renderer.swingHand(),
    onBreakProgress: (hit: RayHit | null, progress: number) => {
      if (!hit || progress <= 0) {
        renderer.setCrack(null)
        return
      }
      renderer.setCrack(hit.x, hit.y, hit.z, progress)
    },
    canLock: () => worldReady && !hud.isChatOpen && !hud.isPauseOpen && !hud.isInventoryOpen,
  })
  controls = c
  return c
}

function teardownSession(): void {
  client?.dispose()
  client = null
  worldReady = false
  voxels.clear()
  chunkBiomes.clear()
  pendingChunks.clear()
  remotePlayers.clear()
  renderer.clearChunks()
  worker?.postMessage({ type: 'clear' } satisfies WorkerIn)
  renderer.setHighlight(null)
  renderer.setCrack(null)
  renderer.setHeldBlock(null)
  lastHeldId = null
  hud.setLockHint(false)
}

/** 打开暂停菜单：冻结本地输入与物理、释放指针锁定（多人服务器世界照常运行） */
function openPauseMenu(): void {
  if (!worldReady || hud.isPauseOpen) return
  controls?.setPaused(true)
  touch?.reset()
  const label = mode === 'offline' ? '离线演示世界' : mode === 'paper' ? 'Paper 插件中继' : '真实服务器'
  hud.showPauseMenu(label)
}

/** 关闭暂停菜单：恢复输入；PC 尝试重新锁定指针，被浏览器拒绝时提示点击画面 */
function resumeFromPause(): void {
  if (!hud.isPauseOpen) return
  hud.hidePauseMenu()
  controls?.setPaused(false)
  if (controls?.isTouchMode) return
  controls?.lock()
  window.setTimeout(() => {
    if (!worldReady || hud.isPauseOpen || hud.isChatOpen || controls?.isTouchMode) return
    hud.setLockHint(!document.pointerLockElement)
  }, 300)
}

/** 打开背包界面（E 键 / 触屏「背包」按钮）：冻结输入与本地物理、释放指针锁定 */
function openInventory(): void {
  if (!worldReady || hud.isInventoryOpen || hud.isChatOpen || hud.isPauseOpen) return
  controls?.setPaused(true)
  touch?.reset()
  hud.openInventory()
}

/** 关闭背包界面后的恢复：恢复输入；PC 重新请求指针锁定 */
function resumeFromInventory(): void {
  if (!worldReady) return
  controls?.setPaused(false)
  if (controls?.isTouchMode) return
  controls?.lock()
  window.setTimeout(() => {
    if (!worldReady || hud.isPauseOpen || hud.isChatOpen || hud.isInventoryOpen || controls?.isTouchMode) return
    hud.setLockHint(!document.pointerLockElement)
  }, 300)
}

/** 暂停菜单「断开连接」：结束会话并回到开始页（可改参数重新加入或点「重新连接」） */
function disconnectToMenu(): void {
  hud.hidePauseMenu()
  controls?.setPaused(false)
  teardownSession()
  hud.showOverlay()
  hud.setConnection('未连接', 'closed')
  hud.setJoinStatus('已断开连接，可重新加入或点击「重新连接」')
  hud.showRetry(true)
}

function handleStatus(status: ConnectionStatus, detail?: string): void {
  if (status === 'open') {
    hud.setJoinStatus('已连接网关，正在登录…')
    hud.setConnection('网关已连接', 'open', detail)
    hud.showRetry(false)
    return
  }
  if (status === 'connecting' || status === 'reconnecting') {
    hud.setJoinStatus(status === 'connecting' ? '正在连接网关…' : `连接断开，正在重连…${detail ? `（${detail}）` : ''}`)
    hud.setConnection(status === 'connecting' ? '连接中' : '重连中', 'connecting', detail)
    if (worldReady) {
      // 断线时不卸载世界，仅提示；由重新 welcome 重建
      hud.setLockHint(!controls?.isTouchMode)
    }
    return
  }
  // closed
  hud.setConnection('连接已断开', 'closed', detail)
  if (worldReady) {
    worldReady = false
    hud.setLockHint(false)
    hud.toast('与网关的连接已断开，可重新连接')
  }
  hud.setJoinStatus(`连接断开${detail ? `：${detail}` : ''}，可点击「重新连接」`, true)
  hud.showRetry(true)
}

function join(username: string, gateway: string, viewDistance: number): void {
  teardownSession()
  renderRadius = viewDistance
  client = new GatewayClient({
    username,
    url: gateway || undefined,
    viewDistance,
    onMessage: onServerMessage,
    onStatus: handleStatus,
  })
  client.connect()
}

let joined = false
hud.setCallbacks({
  onJoin: (username, gateway, vd) => {
    joined = true
    hud.setJoinStatus('正在连接网关…')
    hud.showRetry(false)
    join(username, gateway, vd)
  },
  onRetry: () => {
    if (!joined) return
    hud.setJoinStatus('正在重连…')
    hud.showRetry(false)
    teardownSession()
    // 复用上次的输入：从开始页表单读取
    const username = (document.getElementById('username') as HTMLInputElement | null)?.value.trim() || 'Steve'
    const gateway = (document.getElementById('gateway') as HTMLInputElement | null)?.value.trim() || ''
    const vd = Math.min(4, Math.max(1, Math.round(Number((document.getElementById('viewdistance') as HTMLInputElement | null)?.value) || renderRadius)))
    join(username, gateway, vd)
  },
  onChatSubmit: (text) => {
    if (client?.send({ type: 'chat', text })) return
    hud.toast('网关未连接，消息未发送')
  },
  onChatClose: () => {
    if (!worldReady) return
    // 触屏模式无需重新锁定指针
    if (controls?.isTouchMode) {
      touch?.setChatOpen(false)
      hud.setLockHint(false)
      return
    }
    hud.setLockHint(true)
    controls?.lock()
  },
  onHotbarPick: (index) => {
    // 触屏/鼠标点按快捷栏：与键盘数字键、滚轮走同一路径
    controls?.selectHotbar(index)
  },
  onSlotClick: (slot, button, mode) => {
    if (!client?.send({ type: 'click_slot', slot, button, mode })) hud.toast('网关未连接，背包操作未发送')
  },
  onInventoryClose: () => resumeFromInventory(),
  onOpenInventory: () => openInventory(),
  onResume: () => resumeFromPause(),
  onDisconnect: () => disconnectToMenu(),
  onToggleSound: () => {
    const muted = audio.toggleMute()
    hud.toast(muted ? '已静音（M 恢复）' : '已开启音效', 1200)
    return muted
  },
})

// 开始页自动填充记忆的网关地址（?gateway= 查询参数优先）
const presetGateway = new URLSearchParams(window.location.search).get('gateway')
if (presetGateway) {
  const el = document.getElementById('gateway') as HTMLInputElement | null
  if (el) el.value = presetGateway
  const target = document.getElementById('target')
  if (target) target.textContent = '由网关决定（见网关 MODE 配置）'
}

// ---------- 每帧更新 ----------

const ctrl = setupControls()
ctrl.setPose(spawnPoint.x, spawnPoint.y, spawnPoint.z)
// 触屏设备（pointer: coarse）或 ?touch=1：启用虚拟摇杆/滑动视角/按钮
if (isTouchDevice()) {
  ctrl.setTouchMode(true)
  touch = new TouchControls({
    container: document.body,
    controls: ctrl,
    isActive: () => worldReady && !hud.isChatOpen && !hud.isPauseOpen && !hud.isInventoryOpen,
    onPause: () => openPauseMenu(),
    onOpenChat: () => {
      if (!worldReady) return
      touch?.reset()
      touch?.setChatOpen(true)
      hud.openChat()
    },
  })
}
let lastDebugAt = 0
// 每帧复用，避免在渲染循环里分配对象（GC 抖动在 iPad 上很明显）
const beforePose = { x: 0, y: 0, z: 0 }

function update(dt: number): void {
  if (firstFrameMs === null) firstFrameMs = performance.now()
  if (!worldReady) return

  // 1) 记录传送前位置，用来判断是否跨区块
  beforePose.x = ctrl.pose.x
  beforePose.y = ctrl.pose.y
  beforePose.z = ctrl.pose.z
  // 玩家所在区块尚未到达时冻结物理：否则会在无地形的世界里自由下落，区块到达后卡在方块中。
  // 最多冻结 5s，避免服务器不发该区块时永久卡住。
  const pcx = Math.floor(ctrl.pose.x / CHUNK_SIZE)
  const pcz = Math.floor(ctrl.pose.z / CHUNK_SIZE)
  const chunkLoaded = voxels.has(chunkKey(pcx, pcz))
  if (chunkLoaded) {
    freezeSince = 0
  } else if (freezeSince === 0) {
    freezeSince = performance.now()
  }
  const frozen = !chunkLoaded && performance.now() - freezeSince < 5000
  if (!frozen) ctrl.update(dt)
  const p = ctrl.pose
  // 粒子 + 音效：从空中落地扬起尘土；脚/眼进入水时溅起水花与水花音
  if (p.onGround && !wasOnGround && beforePose.y - p.y > 0.12) {
    renderer.spawnLandParticles(p.x, p.y, p.z)
  }
  wasOnGround = p.onGround
  const feetInWater = getBlock(Math.floor(p.x), Math.floor(p.y + 0.2), Math.floor(p.z)) === WATER
  if (feetInWater && !wasInWater) {
    renderer.spawnSplashParticles(p.x, p.y, p.z)
    audio.play('splash', 'stone', 0.75)
  }
  wasInWater = feetInWater
  // 脚步声：着地且非潜行时，按水平移动距离节流触发，材质取脚下方块
  if (p.onGround && !ctrl.isSneaking && !feetInWater) {
    const moved = Math.hypot(p.x - beforePose.x, p.z - beforePose.z)
    const under = getBlock(Math.floor(p.x), Math.floor(p.y - 0.1), Math.floor(p.z))
    audio.maybeStep(performance.now(), moved, soundMaterial(under))
  }
  if (Math.floor(beforePose.x / CHUNK_SIZE) !== Math.floor(p.x / CHUNK_SIZE) || Math.floor(beforePose.z / CHUNK_SIZE) !== Math.floor(p.z / CHUNK_SIZE)) {
    requestMissingChunks(p.x, p.z)
    pruneChunks(p.x, p.z)
  }

  // 2) 相机与水下效果
  // 第一人称手臂：走路晃动 + 挥动；手持方块完全来自服务器背包（空手则只显示手臂）
  const speed = Math.hypot(p.x - beforePose.x, p.z - beforePose.z) / Math.max(dt, 1e-4)
  renderer.setHandMotion(dt, speed, p.onGround, ctrl.isSneaking, ctrl.isBreaking)
  const heldId = hud.selectedItem?.blockId ?? null
  if (heldId !== lastHeldId) {
    lastHeldId = heldId
    renderer.setHeldBlock(heldId)
  }
  renderer.setCamera(p.x, p.y + 1.62, p.z, p.yaw, p.pitch)
  const eyeBlock = getBlock(Math.floor(p.x), Math.floor(p.y + 1.62), Math.floor(p.z))
  renderer.setEyeInWater(eyeBlock === WATER ? Math.floor(p.y + 1.62) : null)

  // 2.5) 昼夜循环：按 20 tick/s 推进；live/paper 以服务器时间为准并插值到下一包
  const now = performance.now()
  if (mode !== 'offline' && lastServerTimeAt > 0) {
    const elapsedTicks = ((now - lastServerTimeAt) / 1000) * TICKS_PER_SECOND
    worldTime = wrapDayTime(worldTime + Math.max(0, elapsedTicks))
    lastServerTimeAt = now
  } else if (mode === 'offline') {
    worldTime = wrapDayTime(worldTime + dt * TICKS_PER_SECOND)
  }
  if (Math.abs(worldTime - lastAppliedTime) >= 5 || lastAppliedTime < 0) {
    lastAppliedTime = worldTime
    renderer.setWorldTime(worldTime)
  }

  // 3) 定时向网关补请求缺失区块（丢包/快速移动）
  if (performance.now() - lastRequestAt > 1500) {
    lastRequestAt = performance.now()
    requestMissingChunks(p.x, p.z)
  }

  // 4) F3 调试信息
  if (hud.isDebugVisible && performance.now() - lastDebugAt > 200) {
    lastDebugAt = performance.now()
    const s = renderer.getStats()
    const dir = ['北 (-Z)', '东 (+X)', '南 (+Z)', '西 (-X)']
    const yawNorm = ((p.yaw % 360) + 360) % 360
    const facing = dir[Math.round(yawNorm / 90) % 4]
    const pcx = Math.floor(p.x / CHUNK_SIZE)
    const pcz = Math.floor(p.z / CHUNK_SIZE)
    const biomeList = chunkBiomes.get(chunkKey(pcx, pcz))
    const sectionIdx = Math.floor((Math.floor(p.y) - chunkBaseY) / 16)
    const biome = biomeList && sectionIdx >= 0 && sectionIdx < biomeList.length ? biomeList[sectionIdx] : '未知'
    hud.setDebug([
      `Minecraft Java Web ${mode === 'offline' ? '离线演示模式（非真实服务器连接）' : mode === 'paper' ? `Paper 插件中继（真实服务器，baseY=${chunkBaseY}）` : '真实服务器模式'}`,
      `${Math.round(s.fps)} fps / ${s.frameMs} ms  · 首帧 ${firstFrameMs ? Math.round(firstFrameMs - bootAt) : '-'} ms  · 首网格 ${s.firstMeshMs !== null ? Math.round(s.firstMeshMs) : '-'} ms`,
      `XYZ: ${p.x.toFixed(3)} / ${p.y.toFixed(3)} / ${p.z.toFixed(3)}`,
      `Block: ${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}  · Chunk: ${Math.floor(p.x / 16)} ${Math.floor(p.z / 16)}  · Biome: ${biome}`,
      `朝向: ${facing} (yaw ${Math.round(yawNorm)}°, pitch ${Math.round(p.pitch)}°)`,
      `视距: ${renderRadius} 区块  · 已加载 ${voxels.size} 区块  · GPU 网格 ${renderer.chunkCount()}  · 玩家 ${remotePlayers.size}`,
      `draw calls ${s.drawCalls} · tris ${s.triangles} · geometries ${s.geometries} · textures ${s.textures}`,
      `网关延迟: ${client && client.latencyMs >= 0 ? client.latencyMs + ' ms' : '测量中'}  · 网关: ${client?.url ?? '-'}`,
      `目标方块: ${ctrl.target ? `${ctrl.target.x} ${ctrl.target.y} ${ctrl.target.z} (id ${ctrl.target.id})` : '无'}`,
    ])
  }
}

let lastRequestAt = 0
let freezeSince = 0
/** 上一帧手持方块 id（避免每帧重建几何体） */
let lastHeldId: number | null = null

// 调试/自动化测试句柄：只暴露只读引用，便于 E2E 断言姿态、统计与协议往返。
// 不含任何凭据，也不改变游戏逻辑。
;(window as unknown as Record<string, unknown>).__MCWEB__ = {
  get controls() { return controls },
  get client() { return client },
  get hud() { return hud },
  get renderer() { return renderer },
  get worldReady() { return worldReady },
  get mode() { return mode },
  get chunkCount() { return voxels.size },
  /** 当前玩家所在区块的 section 级 biome 名（F3 核对用） */
  get biome() {
    const p = controls?.pose
    if (!p) return null
    const list = chunkBiomes.get(chunkKey(Math.floor(p.x / CHUNK_SIZE), Math.floor(p.z / CHUNK_SIZE)))
    const idx = Math.floor((Math.floor(p.y) - chunkBaseY) / 16)
    return list && idx >= 0 && idx < list.length ? list[idx] : null
  },
  /** 只读方块查询，供 E2E 断言放置/破坏是否生效 */
  getBlock: (x: number, y: number, z: number) => getBlock(x, y, z),
  /** 诊断/E2E 用：手动设定世界时间（tick 0..24000），同步主循环基准以免被插值覆盖 */
  setWorldTime: (tick: number) => {
    worldTime = wrapDayTime(tick)
    lastAppliedTime = worldTime
    lastServerTimeAt = 0
    renderer.setWorldTime(worldTime)
  },
  /** 诊断/E2E 用：模拟服务器 experience 包，验证经验条与等级渲染 */
  setExperience: (bar: number, level: number) => hud.setExperience(bar, level),
  /** 供 E2E 在无指针锁定的无头环境里复现“瞄准→破坏/放置”流程 */
  breakBlock: () => controls?.breakBlock(),
  /** 背包界面（E 键）开关与点击，供 E2E 断言 */
  openInventory: () => openInventory(),
  closeInventory: () => hud.closeInventory(),
  get inventoryOpen() { return hud.isInventoryOpen },
  clickSlot: (slot: number, button: number, mode: number) => client?.send({ type: 'click_slot', slot, button, mode }),
  placeBlock: () => controls?.placeBlock(),
  get locked() { return controls?.isLocked ?? false },
  get target() { return controls?.target ?? null },
  /** 诊断：welcome/teleport 时序，排查进服卡方块 */
  get teleportCount() { return teleportCount },
  get lastTeleport() { return lastTeleport },
  get welcomeAt() { return welcomeAt },
  get spawnAt() { return spawnPoint },
  get embedded() { return controls ? controls.isEmbedded() : false },
  get touch() { return touch },
  get touchMode() { return controls?.isTouchMode ?? false },
}

renderer.setFogDistance(renderRadius)
renderer.start(update)

// 官方原版 16x16 方块贴图（Minecraft Java 1.21.4 客户端）：加载成功后替换程序化图集；
// 加载失败则保留程序化图集，不影响可玩性。
void loadAtlasTexture().then((tex) => {
  if (!tex) return
  renderer.setAtlas(tex)
  hud.setAtlasUrl(PACK_ATLAS_URL)
})

// 官方默认皮肤（Steve）：加载成功后套用到真人玩家模型；失败则保持纯色回退
void loadSkinTexture().then((tex) => {
  if (tex) renderer.setSkinTexture(tex)
})

// 挖掘裂纹贴图（10 级进度）；加载失败则裂纹层不显示，不影响挖掘手感与破坏。
void createCrackTexture().then((tex) => {
  renderer.setCrackTexture(tex)
})

// 页面关闭或热更新时释放 GPU 与 Worker 资源
window.addEventListener('pagehide', () => {
  teardownSession()
  controls?.dispose()
  touch?.dispose()
  worker?.terminate()
  worker = null
  renderer.dispose()
})
