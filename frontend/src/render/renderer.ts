// Three.js 渲染器：天空渐变球 + 方向明暗（顶点色）+ 图集材质 + 区块网格生命周期管理。
// 只做「收到网格 → 上传 GPU」这一层，网格化在 Worker 中完成。
import * as THREE from 'three'
import { createAtlasTexture } from '../textures/atlas'
import { CHUNK_SIZE, WATER, crackStage } from '../world/blocks'
import { isTouchDevice } from '../input/touch'
import type { MeshBuffers } from './mesher'

export interface RenderStats {
  fps: number
  frameMs: number
  drawCalls: number
  triangles: number
  geometries: number
  textures: number
  chunks: number
  firstMeshMs: number | null
}

/** 远程玩家（含演示机器人）的最小渲染数据 */
export interface RemoteAvatar {
  id: string
  name: string
  x: number
  y: number
  z: number
  yaw: number
}

interface AvatarEntry {
  group: THREE.Group
  sprite: THREE.Sprite
  texture: THREE.CanvasTexture
  tx: number
  ty: number
  tz: number
  tyaw: number
}

const SKY_TOP = new THREE.Color(0x4a7fd4)
const SKY_HORIZON = new THREE.Color(0xbfd8f2)
const UNDERWATER = new THREE.Color(0x1b4a78)

export class Renderer {
  readonly renderer: THREE.WebGLRenderer
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  atlas: THREE.Texture

  private readonly opaqueMat: THREE.MeshBasicMaterial
  private readonly waterMat: THREE.MeshBasicMaterial
  private readonly chunkMeshes = new Map<string, THREE.Mesh[]>()
  private readonly sky: THREE.Mesh
  private readonly highlight: THREE.LineSegments
  /** 挖掘裂纹覆盖层（10 级进度，贴图 crack.png 横向 10 格） */
  private readonly crackMesh: THREE.Mesh
  private readonly crackMat: THREE.MeshBasicMaterial
  private crackStage = -1
  private readonly avatars = new Map<string, AvatarEntry>()
  private readonly avatarMats: THREE.MeshBasicMaterial[]
  private readonly clock = new THREE.Clock()
  private readonly stats: RenderStats
  private frames = 0
  private statTimer = 0
  private raf = 0
  private startedAt = 0
  private onStats?: (s: RenderStats) => void
  private update?: (dt: number, elapsed: number) => void
  private underwater = false
  private readonly resizeHandler: () => void

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
    // 像素比上限：桌面 2；触屏设备（iPad Retina dpr=2）填充率压力大，降到 1.25。
    // 可用 ?dpr=1 手动覆盖（调试/低端设备）。
    const dprParam = Number(new URLSearchParams(window.location.search).get('dpr'))
    const maxDpr = Number.isFinite(dprParam) && dprParam > 0 ? dprParam : isTouchDevice() ? 1.25 : 2
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr))
    this.renderer.setClearColor(SKY_HORIZON, 1)
    this.renderer.autoClear = true

    this.scene = new THREE.Scene()
    this.scene.fog = new THREE.Fog(SKY_HORIZON.getHex(), 60, 120)

    this.camera = new THREE.PerspectiveCamera(75, 1, 0.1, 800)
    this.camera.rotation.order = 'YXZ'

    this.atlas = createAtlasTexture()
    this.opaqueMat = new THREE.MeshBasicMaterial({
      map: this.atlas,
      vertexColors: true,
      alphaTest: 0.1,
      side: THREE.FrontSide,
    })
    this.waterMat = new THREE.MeshBasicMaterial({
      map: this.atlas,
      vertexColors: true,
      transparent: true,
      opacity: 0.76,
      depthWrite: false,
      side: THREE.DoubleSide,
    })

    this.sky = this.buildSky()
    this.scene.add(this.sky)

    this.highlight = this.buildHighlight()
    this.highlight.visible = false
    this.scene.add(this.highlight)

    // 裂纹覆盖层：略大于方块避免 z-fighting，透明叠加、不写深度
    this.crackMat = new THREE.MeshBasicMaterial({
      map: null,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: THREE.FrontSide,
    })
    this.crackMesh = new THREE.Mesh(new THREE.BoxGeometry(1.004, 1.004, 1.004), this.crackMat)
    this.crackMesh.visible = false
    this.crackMesh.renderOrder = 3
    this.crackMesh.frustumCulled = false
    this.scene.add(this.crackMesh)

    // 玩家模型共享材质：皮肤 / 衣服 / 裤子 / 头发
    this.avatarMats = [
      new THREE.MeshBasicMaterial({ color: 0xc69a72 }),
      new THREE.MeshBasicMaterial({ color: 0x3f7fbf }),
      new THREE.MeshBasicMaterial({ color: 0x2f3f6f }),
      new THREE.MeshBasicMaterial({ color: 0x3a2a1e }),
    ]

    this.stats = {
      fps: 0,
      frameMs: 0,
      drawCalls: 0,
      triangles: 0,
      geometries: 0,
      textures: 0,
      chunks: 0,
      firstMeshMs: null,
    }

    this.resizeHandler = () => this.resize()
    window.addEventListener('resize', this.resizeHandler)
    this.resize()
  }

  private buildSky(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(420, 24, 16)
    const colors: number[] = []
    const pos = geo.getAttribute('position')
    const tmp = new THREE.Color()
    for (let i = 0; i < pos.count; i++) {
      const t = Math.max(0, Math.min(1, pos.getY(i) / 420 * 0.5 + 0.5))
      tmp.copy(SKY_HORIZON).lerp(SKY_TOP, Math.pow(t, 0.75))
      colors.push(tmp.r, tmp.g, tmp.b)
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.frustumCulled = false
    return mesh
  }

  private buildHighlight(): THREE.LineSegments {
    const box = new THREE.BoxGeometry(1.002, 1.002, 1.002)
    const edges = new THREE.EdgesGeometry(box)
    box.dispose()
    const mat = new THREE.LineBasicMaterial({ color: 0x101010, transparent: true, opacity: 0.55, depthTest: true })
    const lines = new THREE.LineSegments(edges, mat)
    lines.frustumCulled = false
    return lines
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth
    const h = this.canvas.clientHeight || window.innerHeight
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / Math.max(1, h)
    this.camera.updateProjectionMatrix()
  }

  /** 相机位姿：MC 语义 yaw（0 面向 +Z，顺时针增大）/ pitch（正为低头） */
  setCamera(x: number, y: number, z: number, yawDeg: number, pitchDeg: number): void {
    const yaw = (yawDeg * Math.PI) / 180
    const pitch = (pitchDeg * Math.PI) / 180
    this.camera.position.set(x, y, z)
    this.camera.rotation.set(-pitch, Math.PI - yaw, 0, 'YXZ')
    this.sky.position.copy(this.camera.position)
    this.updateUnderwater()
  }

  /** 眼睛所在的方块是水 → 水下滤镜 */
  private updateUnderwater(): void {
    const eyeBlockY = Math.floor(this.camera.position.y)
    const isWater = this.eyeBlockYWater !== null && this.eyeBlockYWater === eyeBlockY
    if (isWater === this.underwater) return
    this.underwater = isWater
    const fog = this.scene.fog as THREE.Fog
    if (isWater) {
      this.renderer.setClearColor(UNDERWATER, 1)
      fog.color.copy(UNDERWATER)
      fog.near = 2
      fog.far = 24
      this.sky.visible = false
    } else {
      this.renderer.setClearColor(SKY_HORIZON, 1)
      fog.color.copy(SKY_HORIZON)
      fog.near = 60
      fog.far = 120
      this.sky.visible = true
    }
  }

  /** 由世界数据更新：当前眼睛位置是否为水（-1 表示未知） */
  private eyeBlockYWater: number | null = null
  setEyeInWater(blockY: number | null): void {
    this.eyeBlockYWater = blockY
    this.updateUnderwater()
  }

  isUnderwater(): boolean {
    return this.underwater
  }

  setFogDistance(radiusChunks: number): void {
    const far = Math.max(48, radiusChunks * CHUNK_SIZE - 8)
    const fog = this.scene.fog as THREE.Fog
    fog.near = far * 0.55
    fog.far = far
    this.camera.far = Math.max(200, far * 3)
    this.camera.updateProjectionMatrix()
  }

  private geometryFrom(b: MeshBuffers): THREE.BufferGeometry | null {
    if (b.indices.length === 0) return null
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(b.positions, 3))
    g.setAttribute('normal', new THREE.BufferAttribute(b.normals, 3))
    g.setAttribute('uv', new THREE.BufferAttribute(b.uvs, 2))
    g.setAttribute('color', new THREE.BufferAttribute(b.colors, 3))
    g.setIndex(new THREE.BufferAttribute(b.indices, 1))
    g.computeBoundingSphere()
    return g
  }

  /** 写入/替换一个区块的两层网格（旧 GPU 资源立即释放，避免显存泄漏） */
  setChunk(cx: number, cz: number, opaque: MeshBuffers, water: MeshBuffers): void {
    this.removeChunk(cx, cz)
    const meshes: THREE.Mesh[] = []
    const og = this.geometryFrom(opaque)
    if (og) {
      const m = new THREE.Mesh(og, this.opaqueMat)
      m.position.set(cx * CHUNK_SIZE, 0, cz * CHUNK_SIZE)
      m.matrixAutoUpdate = false
      m.updateMatrix()
      this.scene.add(m)
      meshes.push(m)
    }
    const wg = this.geometryFrom(water)
    if (wg) {
      const m = new THREE.Mesh(wg, this.waterMat)
      m.position.set(cx * CHUNK_SIZE, 0, cz * CHUNK_SIZE)
      m.matrixAutoUpdate = false
      m.updateMatrix()
      m.renderOrder = 2
      this.scene.add(m)
      meshes.push(m)
    }
    if (meshes.length) {
      this.chunkMeshes.set(`${cx},${cz}`, meshes)
      if (this.stats.firstMeshMs === null && this.startedAt) {
        this.stats.firstMeshMs = performance.now() - this.startedAt
      }
    }
  }

  removeChunk(cx: number, cz: number): void {
    const k = `${cx},${cz}`
    const meshes = this.chunkMeshes.get(k)
    if (!meshes) return
    for (const m of meshes) {
      this.scene.remove(m)
      m.geometry.dispose()
    }
    this.chunkMeshes.delete(k)
  }

  clearChunks(): void {
    for (const k of [...this.chunkMeshes.keys()]) {
      const [cx, cz] = k.split(',').map(Number)
      this.removeChunk(cx, cz)
    }
  }

  chunkCount(): number {
    return this.chunkMeshes.size
  }

  // ---------- 远程玩家 ----------

  /** 用简单盒子人表示其他玩家（头/身/四肢 + 名牌），与官方客户端轮廓一致 */
  private buildAvatar(name: string): { group: THREE.Group; sprite: THREE.Sprite; texture: THREE.CanvasTexture } {
    const [skin, cloth, pants, hair] = this.avatarMats
    const group = new THREE.Group()
    const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
      m.position.set(x, y, 0)
      return m
    }
    // 腿 0~0.7，身体 0.7~1.4，头 1.4~1.8（脸朝 +Z）
    group.add(box(0.24, 0.7, 0.24, pants, -0.13, 0.35))
    group.add(box(0.24, 0.7, 0.24, pants, 0.13, 0.35))
    group.add(box(0.5, 0.7, 0.26, cloth, 0, 1.05))
    group.add(box(0.2, 0.7, 0.2, cloth, -0.35, 1.05))
    group.add(box(0.2, 0.7, 0.2, cloth, 0.35, 1.05))
    // 头部：+Z 面为肤色，其余为头发色
    const headGeo = new THREE.BoxGeometry(0.5, 0.5, 0.5)
    const head = new THREE.Mesh(headGeo, [hair, hair, hair, hair, skin, hair])
    head.position.set(0, 1.65, 0)
    group.add(head)

    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 64
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.font = 'bold 30px ui-monospace, Menlo, Consolas, monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.lineWidth = 6
      ctx.strokeStyle = 'rgba(0,0,0,0.75)'
      ctx.strokeText(name, 128, 34)
      ctx.fillStyle = '#ffffff'
      ctx.fillText(name, 128, 34)
    }
    const texture = new THREE.CanvasTexture(canvas)
    texture.magFilter = THREE.NearestFilter
    texture.minFilter = THREE.NearestFilter
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }))
    sprite.scale.set(2, 0.5, 1)
    sprite.position.set(0, 2.15, 0)
    group.add(sprite)
    return { group, sprite, texture }
  }

  /** 全量同步远程玩家列表：新增/更新目标位置，消失的立即释放 GPU 资源 */
  setRemotePlayers(list: RemoteAvatar[]): void {
    const seen = new Set<string>()
    for (const p of list) {
      seen.add(p.id)
      const existing = this.avatars.get(p.id)
      if (existing) {
        existing.tx = p.x
        existing.ty = p.y
        existing.tz = p.z
        existing.tyaw = p.yaw
        continue
      }
      const { group, sprite, texture } = this.buildAvatar(p.name)
      group.position.set(p.x, p.y, p.z)
      group.rotation.y = (-p.yaw * Math.PI) / 180
      this.scene.add(group)
      this.avatars.set(p.id, { group, sprite, texture, tx: p.x, ty: p.y, tz: p.z, tyaw: p.yaw })
    }
    for (const [id, entry] of [...this.avatars]) {
      if (seen.has(id)) continue
      this.scene.remove(entry.group)
      entry.group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose()
      })
      entry.sprite.material.dispose()
      entry.texture.dispose()
      this.avatars.delete(id)
    }
  }

  remotePlayerCount(): number {
    return this.avatars.size
  }

  /** 位置与朝向做短距插值，避免网络包间隔造成跳帧 */
  private updateAvatars(dt: number): void {
    if (this.avatars.size === 0) return
    const k = Math.min(1, dt * 14)
    for (const a of this.avatars.values()) {
      const g = a.group
      g.position.x += (a.tx - g.position.x) * k
      g.position.y += (a.ty - g.position.y) * k
      g.position.z += (a.tz - g.position.z) * k
      const target = (-a.tyaw * Math.PI) / 180
      let diff = target - g.rotation.y
      diff = Math.atan2(Math.sin(diff), Math.cos(diff))
      g.rotation.y += diff * k
    }
  }

  setHighlight(x: number | null, y = 0, z = 0): void {
    if (x === null) {
      this.highlight.visible = false
      return
    }
    this.highlight.visible = true
    this.highlight.position.set(x + 0.5, y + 0.5, z + 0.5)
  }

  /**
   * 显示/更新挖掘裂纹。
   * @param x 方块坐标；null 表示隐藏
   * @param progress 0..1 挖掘进度，映射到 10 级裂纹（0 级不显示）
   */
  setCrack(x: number | null, y = 0, z = 0, progress = 0): void {
    if (x === null || progress <= 0) {
      this.crackMesh.visible = false
      this.crackStage = -1
      return
    }
    const stage = crackStage(progress)
    this.crackMesh.visible = true
    this.crackMesh.position.set(x + 0.5, y + 0.5, z + 0.5)
    if (stage !== this.crackStage) {
      this.crackStage = stage
      const map = this.crackMat.map
      if (map) {
        map.offset.x = stage / 10
        map.needsUpdate = true
      }
    }
  }

  /** 裂纹层当前是否可见（诊断/E2E 用） */
  get crackVisible(): boolean {
    return this.crackMesh.visible
  }

  /** 目标方块是否为水（用于水下判定） */
  static isWaterId(id: number): boolean {
    return id === WATER
  }

  onStatsUpdate(cb: (s: RenderStats) => void): void {
    this.onStats = cb
  }

  getStats(): Readonly<RenderStats> {
    return this.stats
  }

  start(update: (dt: number, elapsed: number) => void): void {
    this.update = update
    this.startedAt = performance.now()
    this.clock.start()
    const loop = (): void => {
      this.raf = requestAnimationFrame(loop)
      const dt = Math.min(0.1, this.clock.getDelta())
      this.update?.(dt, this.clock.elapsedTime)
      this.updateAvatars(dt)
      this.renderer.render(this.scene, this.camera)
      this.frames++
      this.statTimer += dt
      if (this.statTimer >= 0.5) {
        this.stats.fps = Math.round(this.frames / this.statTimer)
        this.stats.frameMs = Math.round((this.statTimer / Math.max(1, this.frames)) * 10000) / 10
        this.stats.drawCalls = this.renderer.info.render.calls
        this.stats.triangles = this.renderer.info.render.triangles
        this.stats.geometries = this.renderer.info.memory.geometries
        this.stats.textures = this.renderer.info.memory.textures
        this.stats.chunks = this.chunkMeshes.size
        this.onStats?.({ ...this.stats })
        this.frames = 0
        this.statTimer = 0
      }
    }
    loop()
  }

  /** 替换图集纹理（真实贴图包加载完成后调用），并释放旧纹理 */
  setAtlas(tex: THREE.Texture): void {
    const old = this.atlas
    if (old === tex) return
    this.atlas = tex
    this.opaqueMat.map = tex
    this.waterMat.map = tex
    this.opaqueMat.needsUpdate = true
    this.waterMat.needsUpdate = true
    old.dispose()
  }

  /** 替换挖掘裂纹贴图（异步加载完成后调用；null 表示加载失败，裂纹层保持不显示） */
  setCrackTexture(tex: THREE.Texture | null): void {
    if (!tex) return
    const old = this.crackMat.map
    this.crackMat.map = tex
    this.crackMat.needsUpdate = true
    if (old && old !== tex) old.dispose()
    this.crackStage = -1
  }

  dispose(): void {
    cancelAnimationFrame(this.raf)
    window.removeEventListener('resize', this.resizeHandler)
    this.clearChunks()
    this.setRemotePlayers([])
    for (const m of this.avatarMats) m.dispose()
    this.atlas.dispose()
    this.opaqueMat.dispose()
    this.waterMat.dispose()
    this.sky.geometry.dispose()
    ;(this.sky.material as THREE.Material).dispose()
    this.highlight.geometry.dispose()
    ;(this.highlight.material as THREE.Material).dispose()
    this.crackMesh.geometry.dispose()
    this.crackMat.map?.dispose()
    this.crackMat.dispose()
    this.renderer.dispose()
  }
}
