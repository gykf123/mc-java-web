// Three.js 渲染器：天空渐变球 + 方向明暗（顶点色）+ 图集材质 + 区块网格生命周期管理。
// 只做「收到网格 → 上传 GPU」这一层，网格化在 Worker 中完成。
import * as THREE from 'three'
import { createAtlasTexture } from '../textures/atlas'
import { skyPalette, celestialDirection, type RGB } from './daylight'
import { buildCloudPixels, cloudDrift, CLOUD_TEX_SIZE } from './clouds'
import { ParticleSystem, MAX_PARTICLES } from './particles'
import {
  SHADOW_SIZE, SHADOW_EXTENT, SHADOW_DISTANCE, SHADOW_BIAS,
  shadowStrength, shadowCenter, needsShadowUpdate,
} from './shadow'
import type { TileName } from '../world/blocks'
import { CHUNK_SIZE, WATER, crackStage, blockDef } from '../world/blocks'
import { isTouchDevice } from '../input/touch'
import type { MeshBuffers } from './mesher'
import { HandAnimator, buildBlockGeometry, swingCurve } from './hand'
import { mobSpec, limbSwing, limbAngle, type MobSpec } from './mobs'
import { BOX_FACE_ORDER, STEVE_UV, faceToUv, normalizeSkinUrl, type SkinPart } from './skin'

/** 官方默认皮肤（Steve）贴图地址；Vite 会把 public/ 原样复制到 dist/ */
export const SKIN_TEXTURE_URL = './textures/steve.png'

/** 加载官方默认皮肤，失败返回 null（玩家回退纯色盒子人，不影响可玩性） */
export function loadSkinTexture(url: string = SKIN_TEXTURE_URL): Promise<THREE.Texture | null> {
  return new Promise((resolve) => {
    new THREE.TextureLoader().load(
      url,
      (tex) => resolve(tex),
      undefined,
      () => resolve(null),
    )
  })
}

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
  /** 非玩家实体（怪物/动物等），用不同颜色盒子区分 */
  entity?: boolean
  /** 原版实体类型名（如 pig / cow / zombie），用于选择生物模型 */
  entityType?: string
  /** 正版玩家皮肤 URL（服务器 player_info 下发），缺失时回退默认 Steve 皮肤 */
  skinUrl?: string
}

interface AvatarEntry {
  group: THREE.Group
  sprite: THREE.Sprite
  texture: THREE.CanvasTexture
  tx: number
  ty: number
  tz: number
  tyaw: number
  /** 可摆动的四肢枢轴（pivot 在关节处，绕 x 轴前后摆） */
  limbs: THREE.Object3D[]
  /** 迈步相位（按水平位移累积） */
  phase: number
  lastX: number
  lastZ: number
  /** 当前模型使用的皮肤 URL（变更时重建模型） */
  skinUrl?: string
}

/** Steve 皮肤按部位拆出的 6 面共享材质（仅真人玩家使用） */
type SkinMaterials = Record<SkinPart, THREE.MeshBasicMaterial[]>

const SKY_HORIZON = new THREE.Color(0xbfd8f2)
const UNDERWATER = new THREE.Color(0x1b4a78)
// 天球与日月必须落在相机远裁剪面以内（camera.far 下限 200），否则被裁掉只剩 clearColor
const SKY_RADIUS = 150
const CELESTIAL_RADIUS = 140

export class Renderer {
  readonly renderer: THREE.WebGLRenderer
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  atlas: THREE.Texture

  private readonly opaqueMat: THREE.MeshBasicMaterial
  private readonly waterMat: THREE.MeshBasicMaterial
  private readonly chunkMeshes = new Map<string, THREE.Mesh[]>()
  private readonly sky: THREE.Mesh
  private readonly skyGeo: THREE.SphereGeometry
  private readonly sunMesh: THREE.Sprite
  private readonly moonMesh: THREE.Sprite
  private readonly sunMat: THREE.SpriteMaterial
  private readonly moonMat: THREE.SpriteMaterial
  private readonly cloudMesh: THREE.Mesh
  private readonly cloudMat: THREE.MeshBasicMaterial
  private readonly cloudTex: THREE.DataTexture
  private readonly particles = new ParticleSystem()
  private readonly particleMesh: THREE.InstancedMesh
  private readonly particleDummy = new THREE.Object3D()
  private worldTime = 6000
  private readonly highlight: THREE.LineSegments
  /** 挖掘裂纹覆盖层（10 级进度，贴图 crack.png 横向 10 格） */
  private readonly crackMesh: THREE.Mesh
  private readonly crackMat: THREE.MeshBasicMaterial
  private crackStage = -1
  private readonly avatars = new Map<string, AvatarEntry>()
  private lastPlayers: RemoteAvatar[] = []
  // ----- 太阳阴影（自建深度 pass：区块/实体按太阳方向投影到地形，白天生效） -----
  private readonly shadowRT: THREE.WebGLRenderTarget
  private readonly shadowCam: THREE.OrthographicCamera
  private readonly shadowScene = new THREE.Scene()
  private readonly shadowEntities = new THREE.Scene()
  private readonly shadowMatCutout: THREE.MeshDepthMaterial
  private readonly shadowMatSolid: THREE.MeshDepthMaterial
  private readonly shadowMeshes = new Map<string, THREE.Mesh>()
  private readonly shadowBias = new THREE.Matrix4().set(
    0.5, 0, 0, 0.5,
    0, 0.5, 0, 0.5,
    0, 0, 0.5, 0.5,
    0, 0, 0, 1,
  )
  /** 首次阴影 pass 前占位用的 1x1 深度纹理（值 1.0 = 无遮挡），避免绑定未初始化的 depthTexture */
  private readonly shadowDummy: THREE.DataTexture
  private readonly shadowUniforms = {
    map: { value: null as THREE.Texture | null },
    matrix: { value: new THREE.Matrix4() },
    strength: { value: 0 },
    texel: { value: 1 / SHADOW_SIZE },
    bias: { value: SHADOW_BIAS },
  }
  private shadowDirty = true
  /** 阴影总开关：桌面默认开；触屏设备默认关（填充率压力大），?shadow=1/0 可强制 */
  private readonly shadowEnabled: boolean
  private lastShadowSun: [number, number, number] | null = null
  private readonly lastShadowCenter = { x: Number.NaN, y: Number.NaN, z: Number.NaN }
  private readonly avatarMats: THREE.MeshBasicMaterial[]
  /** 生物材质按颜色缓存（同色生物共享一个材质） */
  private readonly mobMatCache = new Map<number, THREE.MeshBasicMaterial>()
  /** 官方默认 Steve 皮肤材质（未加载或玩家无自定义皮肤时使用） */
  private defaultSkin: SkinMaterials | null = null
  private skinTex: THREE.Texture | null = null
  /** 服务器下发的玩家自定义皮肤：按 URL 缓存材质，加载失败回退默认皮肤 */
  private readonly customSkins = new Map<string, SkinMaterials>()
  private readonly pendingSkins = new Set<string>()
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

  // ----- 第一人称手臂（独立场景，清深度后叠加渲染，避免穿墙） -----
  private readonly handScene: THREE.Scene
  private readonly handCamera: THREE.PerspectiveCamera
  private readonly handRoot: THREE.Group
  private readonly handArm: THREE.Mesh
  private readonly handSleeve: THREE.Mesh
  private readonly handBlock: THREE.Mesh
  private readonly handSkinMat: THREE.MeshBasicMaterial
  private readonly handSleeveMat: THREE.MeshBasicMaterial
  private readonly handBlockMat: THREE.MeshBasicMaterial
  private readonly handAnimator = new HandAnimator()
  private handBob = { x: 0, y: 0, roll: 0 }
  private heldBlockId: number | null = null

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
    // 像素比上限：桌面 2；触屏设备（iPad Retina dpr=2）填充率压力大，降到 1.25。
    // 可用 ?dpr=1 手动覆盖（调试/低端设备）。
    const dprParam = Number(new URLSearchParams(window.location.search).get('dpr'))
    const maxDpr = Number.isFinite(dprParam) && dprParam > 0 ? dprParam : isTouchDevice() ? 1.25 : 2
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr))
    this.renderer.setClearColor(SKY_HORIZON, 1)
    const shadowParam = new URLSearchParams(window.location.search).get('shadow')
    this.shadowEnabled = shadowParam === '1' ? true : shadowParam === '0' ? false : !isTouchDevice()
    this.renderer.autoClear = true
    // 手臂场景与主场景分两次 render，需手动累加 draw call 统计
    this.renderer.info.autoReset = false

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

    // 太阳阴影资源：深度渲染目标 + 正交相机 + 区块/实体深度材质；主材质注入阴影采样
    this.shadowRT = new THREE.WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
    })
    this.shadowRT.depthTexture = new THREE.DepthTexture(SHADOW_SIZE, SHADOW_SIZE)
    this.shadowRT.depthTexture.type = THREE.UnsignedIntType
    this.shadowRT.depthTexture.format = THREE.DepthFormat
    this.shadowCam = new THREE.OrthographicCamera(
      -SHADOW_EXTENT, SHADOW_EXTENT, SHADOW_EXTENT, -SHADOW_EXTENT, 0.5, 300,
    )
    this.shadowMatCutout = new THREE.MeshDepthMaterial({
      map: this.atlas,
      alphaTest: 0.5,
      depthPacking: THREE.BasicDepthPacking,
    })
    this.shadowMatSolid = new THREE.MeshDepthMaterial({ depthPacking: THREE.BasicDepthPacking })
    this.shadowDummy = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType)
    this.shadowDummy.needsUpdate = true
    this.shadowUniforms.map.value = this.shadowDummy
    this.patchShadow(this.opaqueMat)
    this.patchShadow(this.waterMat)

    this.skyGeo = this.buildSkyGeometry()
    this.sky = new THREE.Mesh(
      this.skyGeo,
      new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }),
    )
    this.sky.frustumCulled = false
    this.scene.add(this.sky)
    // 原版太阳/月亮是天球上的明暗方形，挂在 sky 组上随相机移动，不受雾影响
    this.sunMat = new THREE.SpriteMaterial({ color: 0xfff6c0, fog: false, transparent: true, depthWrite: false })
    this.moonMat = new THREE.SpriteMaterial({ color: 0xe6ecf5, fog: false, transparent: true, depthWrite: false })
    this.sunMesh = new THREE.Sprite(this.sunMat)
    this.moonMesh = new THREE.Sprite(this.moonMat)
    this.sunMesh.scale.set(36, 36, 1)
    this.moonMesh.scale.set(26, 26, 1)
    this.sunMesh.renderOrder = 1
    this.moonMesh.renderOrder = 1
    this.sky.add(this.sunMesh, this.moonMesh)
    // 原版风格 2D 云层：水平面贴在天球内侧上方，随相机移动 + 按世界时间漂移
    this.cloudTex = new THREE.DataTexture(buildCloudPixels(), CLOUD_TEX_SIZE, CLOUD_TEX_SIZE, THREE.RGBAFormat)
    this.cloudTex.magFilter = THREE.NearestFilter
    this.cloudTex.minFilter = THREE.NearestFilter
    this.cloudTex.generateMipmaps = false
    this.cloudTex.wrapS = THREE.RepeatWrapping
    this.cloudTex.wrapT = THREE.RepeatWrapping
    this.cloudTex.repeat.set(3, 3)
    this.cloudTex.needsUpdate = true
    this.cloudMat = new THREE.MeshBasicMaterial({
      map: this.cloudTex,
      transparent: true,
      opacity: 0.85,
      fog: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    this.cloudMesh = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), this.cloudMat)
    this.cloudMesh.rotation.x = -Math.PI / 2
    this.cloudMesh.position.y = 100
    this.cloudMesh.renderOrder = 2
    this.sky.add(this.cloudMesh)
    // 粒子系统：单个 InstancedMesh 渲染全部碎屑/尘土/水花，无额外 draw call 增长
    const pGeo = new THREE.BoxGeometry(1, 1, 1)
    const pMat = new THREE.MeshBasicMaterial({ vertexColors: false, fog: true })
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES)
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.particleMesh.frustumCulled = false
    this.particleMesh.count = 0
    this.scene.add(this.particleMesh)
    this.setWorldTime(this.worldTime)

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

    // 玩家模型共享材质（皮肤加载失败时的回退）：皮肤 / 衣服 / 裤子 / 头发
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

    // ----- 第一人称手臂与手持方块 -----
    this.handScene = new THREE.Scene()
    this.handCamera = new THREE.PerspectiveCamera(70, 1, 0.01, 10)
    this.handRoot = new THREE.Group()
    this.handRoot.position.set(0.62, -0.52, -0.92)
    this.handRoot.rotation.set(-0.55, -0.5, 0.38)
    this.handScene.add(this.handRoot)

    this.handSkinMat = new THREE.MeshBasicMaterial({ color: 0xc69a72, fog: false })
    this.handSleeveMat = new THREE.MeshBasicMaterial({ color: 0x3f7fbf, fog: false })
    this.handBlockMat = new THREE.MeshBasicMaterial({
      map: this.atlas,
      alphaTest: 0.1,
      fog: false,
      side: THREE.FrontSide,
    })

    // 手臂：肩在 handRoot 原点，向下延伸 0.75 格；上端套一截袖子
    this.handArm = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.75, 0.25), this.handSkinMat)
    this.handArm.position.set(0, -0.375, 0)
    this.handSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.26, 0.27), this.handSleeveMat)
    this.handSleeve.position.set(0, -0.13, 0)
    this.handRoot.add(this.handArm, this.handSleeve)

    // 手持方块：位于手的位置（手臂末端），空手时隐藏
    this.handBlock = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), this.handBlockMat)
    this.handBlock.position.set(0, -0.78, -0.06)
    this.handBlock.rotation.set(0, 0.6, 0)
    this.handBlock.visible = false
    this.handRoot.add(this.handBlock)

    this.resizeHandler = () => this.resize()
    window.addEventListener('resize', this.resizeHandler)
    this.resize()
  }

  private buildSkyGeometry(): THREE.SphereGeometry {
    const geo = new THREE.SphereGeometry(SKY_RADIUS, 24, 16)
    geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(geo.getAttribute('position').count * 3), 3))
    return geo
  }

  /** 按服务器真实时间（tick，0..24000）更新天空色、雾色、方块受光与日月位置 */
  setWorldTime(dayTime: number): void {
    const p = skyPalette(dayTime)
    this.worldTime = dayTime
    // 天空球顶点色：地平线 → 天顶渐变
    const pos = this.skyGeo.getAttribute('position')
    const col = this.skyGeo.getAttribute('color') as THREE.BufferAttribute
    const top = p.top
    const horizon = p.horizon
    const tmp = new THREE.Color()
    for (let i = 0; i < pos.count; i++) {
      const t = Math.max(0, Math.min(1, (pos.getY(i) / SKY_RADIUS) * 0.5 + 0.5))
      const k = Math.pow(t, 0.75)
      tmp.setRGB(
        (horizon[0] + (top[0] - horizon[0]) * k) / 255,
        (horizon[1] + (top[1] - horizon[1]) * k) / 255,
        (horizon[2] + (top[2] - horizon[2]) * k) / 255,
      )
      col.setXYZ(i, tmp.r, tmp.g, tmp.b)
    }
    col.needsUpdate = true

    // 太阳/月亮：天球内侧，Sprite 始终朝向相机（sky 随相机移动）
    const sd = celestialDirection(dayTime)
    const md = celestialDirection(dayTime, true)
    this.sunMesh.position.set(sd[0] * CELESTIAL_RADIUS, sd[1] * CELESTIAL_RADIUS, sd[2] * CELESTIAL_RADIUS)
    this.moonMesh.position.set(md[0] * CELESTIAL_RADIUS, md[1] * CELESTIAL_RADIUS, md[2] * CELESTIAL_RADIUS)
    this.sunMat.opacity = p.sunAlpha
    this.moonMat.opacity = p.moonAlpha
    this.sunMesh.visible = p.sunAlpha > 0.01
    this.moonMesh.visible = p.moonAlpha > 0.01

    // 云层：按世界时间漂移 + 随昼夜受光变暗，日落后淡出
    const drift = cloudDrift(dayTime)
    this.cloudTex.offset.set(drift, drift * 0.35)
    const cloudLum = Math.max(0.25, p.light)
    this.cloudMat.color.setRGB(cloudLum, cloudLum, cloudLum)
    this.cloudMat.opacity = 0.85 * Math.min(1, Math.max(0.25, p.sunAlpha))
    this.cloudMesh.visible = !this.underwater

    // 方块受光：昼夜亮度（水下时保持水下雾，不受天空色影响）
    const lum = p.light
    this.opaqueMat.color.setRGB(lum, lum, lum)
    this.waterMat.color.setRGB(lum, lum, lum)
    const fog = this.scene.fog as THREE.Fog
    if (!this.underwater) {
      const h: RGB = p.horizon
      this.renderer.setClearColor(new THREE.Color(h[0] / 255, h[1] / 255, h[2] / 255), 1)
      fog.color.setRGB(h[0] / 255, h[1] / 255, h[2] / 255)
    }
  }


  /**
   * 给方块材质注入太阳阴影采样：顶点着色器传出世界坐标，片元在雾混合前
   * 按阴影矩阵查深度图（3×3 PCF）并压暗被遮挡区域。
   */
  private patchShadow(mat: THREE.MeshBasicMaterial): void {
    const u = this.shadowUniforms
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uShadowMap = u.map
      shader.uniforms.uShadowMatrix = u.matrix
      shader.uniforms.uShadowStrength = u.strength
      shader.uniforms.uShadowTexel = u.texel
      shader.uniforms.uShadowBias = u.bias
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vShadowWorld;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvShadowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
        )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vShadowWorld;
uniform sampler2D uShadowMap;
uniform mat4 uShadowMatrix;
uniform float uShadowStrength;
uniform float uShadowTexel;
uniform float uShadowBias;
float mcShadow(vec3 wp) {
  vec4 sc = uShadowMatrix * vec4(wp, 1.0);
  vec3 p = sc.xyz / sc.w;
  if (p.x <= 0.0 || p.x >= 1.0 || p.y <= 0.0 || p.y >= 1.0 || p.z >= 1.0) return 1.0;
  float sum = 0.0;
  for (int dx = -1; dx <= 1; dx++) {
    for (int dy = -1; dy <= 1; dy++) {
      float d = texture2D(uShadowMap, p.xy + vec2(float(dx), float(dy)) * uShadowTexel).r;
      sum += step(p.z - uShadowBias, d);
    }
  }
  return sum / 9.0;
}`,
        )
        .replace(
          '#include <fog_fragment>',
          `if (uShadowStrength > 0.001) {
  float mcSh = mcShadow(vShadowWorld);
  gl_FragColor.rgb *= mix(1.0, 0.55, (1.0 - mcSh) * uShadowStrength);
}
#include <fog_fragment>`,
        )
    }
    mat.customProgramCacheKey = () => 'mc-sun-shadow'
    mat.needsUpdate = true
  }

  /** 渲染太阳阴影深度图（白天按太阳方向；太阳变化/玩家移动/区块变化时才重渲染） */
  private updateShadow(): void {
    if (!this.shadowEnabled) {
      this.shadowUniforms.strength.value = 0
      return
    }
    const p = skyPalette(this.worldTime)
    const sun = celestialDirection(this.worldTime)
    // 太阳贴近/低于地平线时淡出并停止投影，避免超长阴影与相机在地下的无效投影
    const strength = shadowStrength(p.sunAlpha, sun[1])
    this.shadowUniforms.strength.value = strength
    if (strength <= 0.02) return
    const cam = this.camera.position
    const c = shadowCenter(cam.x, cam.y, cam.z)
    const cx = c.x
    const cy = c.y
    const cz = c.z
    const lc = this.lastShadowCenter
    if (!needsShadowUpdate(this.shadowDirty, this.lastShadowSun, sun, lc, c)) return
    this.shadowDirty = false
    this.lastShadowSun = [sun[0], sun[1], sun[2]]
    lc.x = cx
    lc.y = cy
    lc.z = cz

    this.shadowCam.position.set(
      cx + sun[0] * SHADOW_DISTANCE,
      cy + sun[1] * SHADOW_DISTANCE,
      cz + sun[2] * SHADOW_DISTANCE,
    )
    this.shadowCam.up.set(0, 1, 0)
    this.shadowCam.lookAt(cx, cy, cz)
    this.shadowCam.updateMatrixWorld()
    this.shadowCam.updateProjectionMatrix()
    this.shadowUniforms.matrix.value
      .copy(this.shadowBias)
      .multiply(this.shadowCam.projectionMatrix)
      .multiply(this.shadowCam.matrixWorldInverse)

    const r = this.renderer
    const prevTarget = r.getRenderTarget()
    r.setRenderTarget(this.shadowRT)
    r.clear()
    r.autoClear = false
    this.shadowScene.overrideMaterial = this.shadowMatCutout
    r.render(this.shadowScene, this.shadowCam)
    if (this.avatars.size) {
      // 实体临时移入阴影场景（共享同一 group，动画矩阵天然同步），名牌不参与投影
      for (const a of this.avatars.values()) {
        a.sprite.visible = false
        this.shadowEntities.add(a.group)
      }
      this.shadowEntities.overrideMaterial = this.shadowMatSolid
      r.render(this.shadowEntities, this.shadowCam)
      for (const a of this.avatars.values()) {
        this.scene.add(a.group)
        a.sprite.visible = true
      }
    }
    r.autoClear = true
    r.setRenderTarget(prevTarget)
    this.shadowUniforms.map.value = this.shadowRT.depthTexture
  }

  get worldTick(): number {
    return this.worldTime
  }

  /** 方块破坏碎屑：由方块调色板的顶/侧/底瓦片取色 */
  spawnBlockParticles(x: number, y: number, z: number, id: number): void {
    const def = blockDef(id)
    const tiles: TileName[] = [def.top, def.side, def.bottom]
    this.particles.burstBlock(x, y, z, tiles)
  }

  /** 落地尘土 */
  spawnLandParticles(x: number, y: number, z: number): void {
    this.particles.burstLand(x, y, z)
  }

  /** 入水水花 */
  spawnSplashParticles(x: number, y: number, z: number): void {
    this.particles.burstSplash(x, y, z)
  }

  /** 每帧推进粒子并写入 InstancedMesh（活跃粒子紧凑排布） */
  private updateParticles(dt: number): void {
    const alive = this.particles.update(dt)
    if (alive === 0) {
      if (this.particleMesh.count !== 0) this.particleMesh.count = 0
      return
    }
    // 跟随昼夜亮度
    const light = Math.max(0.25, skyPalette(this.worldTime).light)
    let n = 0
    const col = new THREE.Color()
    for (const p of this.particles.items) {
      if (!p.active) continue
      const fade = Math.min(1, p.life / Math.min(0.25, p.maxLife))
      const s = p.size * (0.4 + 0.6 * fade)
      this.particleDummy.position.set(p.x, p.y, p.z)
      this.particleDummy.scale.set(s, s, s)
      this.particleDummy.updateMatrix()
      this.particleMesh.setMatrixAt(n, this.particleDummy.matrix)
      col.setRGB(p.r * light, p.g * light, p.b * light)
      this.particleMesh.setColorAt(n, col)
      n++
    }
    this.particleMesh.count = n
    this.particleMesh.instanceMatrix.needsUpdate = true
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true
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
    this.handCamera.aspect = this.camera.aspect
    this.handCamera.updateProjectionMatrix()
  }

  /** 相机位姿：MC 语义 yaw（0 面向 +Z，顺时针增大）/ pitch（正为低头） */
  setCamera(x: number, y: number, z: number, yawDeg: number, pitchDeg: number): void {
    const yaw = (yawDeg * Math.PI) / 180
    const pitch = (pitchDeg * Math.PI) / 180
    // 走路视角晃动：沿相机右方向（水平）与上方向（垂直）偏移
    const bobX = this.handBob.x
    const bobY = this.handBob.y
    const rx = -Math.cos(yaw)
    const rz = -Math.sin(yaw)
    this.camera.position.set(x + rx * bobX, y + bobY, z + rz * bobX)
    this.camera.rotation.set(-pitch, Math.PI - yaw, this.handBob.roll, 'YXZ')
    this.sky.position.copy(this.camera.position)
    this.updateUnderwater()
  }

  /** 设置手持方块（null = 空手，只显示手臂） */
  setHeldBlock(id: number | null): void {
    if (id === this.heldBlockId) return
    this.heldBlockId = id
    if (id === null || id === 0) {
      this.handBlock.visible = false
      return
    }
    const def = blockDef(id)
    const old = this.handBlock.geometry
    this.handBlock.geometry = buildBlockGeometry(0.4, { top: def.top, side: def.side, bottom: def.bottom })
    old.dispose()
    this.handBlock.visible = true
  }

  /** 触发一次手臂挥动（挖掘/放置） */
  swingHand(): void {
    this.handAnimator.swing()
  }

  /** 每帧推进手臂动画：走路晃动 + 挥动 */
  setHandMotion(dt: number, speed: number, onGround: boolean, sneaking: boolean, breaking: boolean): void {
    const pose = this.handAnimator.update(dt, speed, onGround, sneaking, breaking)
    this.handBob.x = pose.bobX
    this.handBob.y = pose.bobY
    this.handBob.roll = pose.roll
    // 手臂随走路晃动（幅度比视角大，贴近原版手感）
    const s = swingCurve(pose.swing)
    this.handRoot.position.set(
      0.62 + pose.bobX * 2.2 - s * 0.14,
      -0.52 + pose.bobY * 2.2 - s * 0.2,
      -0.92 - s * 0.12,
    )
    this.handRoot.rotation.set(-0.55 - s * 0.85, -0.5 + s * 0.25, 0.38 + pose.roll * 2)
  }

  /** 当前是否在挥动（诊断/E2E 用） */
  get handSwinging(): boolean {
    return this.handAnimator.isSwinging
  }

  /** 当前手持方块 id（诊断/E2E 用） */
  get heldBlock(): number | null {
    return this.heldBlockId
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
      this.cloudMesh.visible = false
    } else {
      fog.near = 60
      fog.far = 120
      this.sky.visible = true
      this.cloudMesh.visible = true
      // 出水后恢复当前昼夜的雾色/天空色
      const h = skyPalette(this.worldTime).horizon
      this.renderer.setClearColor(new THREE.Color(h[0] / 255, h[1] / 255, h[2] / 255), 1)
      fog.color.setRGB(h[0] / 255, h[1] / 255, h[2] / 255)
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
      // 阴影场景：共享同一 geometry 的影子 mesh（水不投影）
      const sm = new THREE.Mesh(og, this.shadowMatCutout)
      sm.position.copy(m.position)
      sm.matrixAutoUpdate = false
      sm.updateMatrix()
      this.shadowScene.add(sm)
      this.shadowMeshes.set(`${cx},${cz}`, sm)
      this.shadowDirty = true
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
    const sm = this.shadowMeshes.get(k)
    if (sm) {
      this.shadowScene.remove(sm)
      this.shadowMeshes.delete(k)
      this.shadowDirty = true
    }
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

  // ---------- 远程玩家与生物 ----------

  private mobMat(color: number): THREE.MeshBasicMaterial {
    let m = this.mobMatCache.get(color)
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color })
      this.mobMatCache.set(color, m)
    }
    return m
  }

  /** 把 64x64 皮肤贴图按标准第一层布局切成 4 部位 × 6 面共享材质 */
  private buildSkinMaterials(tex: THREE.Texture): SkinMaterials {
    tex.flipY = false
    tex.magFilter = THREE.NearestFilter
    tex.minFilter = THREE.NearestFilter
    tex.generateMipmaps = false
    tex.wrapS = THREE.ClampToEdgeWrapping
    tex.wrapT = THREE.ClampToEdgeWrapping
    tex.colorSpace = THREE.SRGBColorSpace
    tex.needsUpdate = true
    const mats = {} as SkinMaterials
    for (const part of ['head', 'body', 'arm', 'leg'] as SkinPart[]) {
      mats[part] = BOX_FACE_ORDER.map((face) => {
        const uv = faceToUv(STEVE_UV[part][face])
        const sub = tex.clone()
        sub.offset.set(uv.offsetX, uv.offsetY)
        sub.repeat.set(uv.repeatX, uv.repeatY)
        sub.needsUpdate = true
        return new THREE.MeshBasicMaterial({ map: sub })
      })
    }
    return mats
  }

  /**
   * 设置官方 Steve 皮肤（64x64 标准第一层布局）。
   * 把每个部位 6 个面按 UV 切成独立子纹理；已存在的真人玩家会重建以套用新皮肤。
   */
  setSkinTexture(tex: THREE.Texture): void {
    if (this.skinTex === tex) return
    this.defaultSkin = this.buildSkinMaterials(tex)
    this.skinTex = tex
    this.rebuildPlayers()
  }

  /** 为某个玩家解析皮肤材质：有自定义 URL 且已加载则用自定义，否则回退默认 Steve */
  private skinFor(url?: string): SkinMaterials | null {
    const u = normalizeSkinUrl(url)
    if (!u) return this.defaultSkin
    const cached = this.customSkins.get(u)
    if (cached) return cached
    if (!this.pendingSkins.has(u)) {
      this.pendingSkins.add(u)
      void loadSkinTexture(u).then((tex) => {
        this.pendingSkins.delete(u)
        if (!tex) return
        this.customSkins.set(u, this.buildSkinMaterials(tex))
        this.rebuildPlayers()
      })
    }
    return this.defaultSkin
  }

  private disposeSkinMats(mats: SkinMaterials): void {
    for (const part of Object.keys(mats) as SkinPart[]) {
      for (const m of mats[part]) {
        m.map?.dispose()
        m.dispose()
      }
    }
  }

  private rebuildPlayers(): void {
    const list = this.lastPlayers
    if (list.length) {
      this.setRemotePlayers([])
      this.setRemotePlayers(list)
    }
  }

  /** 按生物规格构建模型：玩家/人形/四足/鸡/蜘蛛/苦力怕/通用，附名牌与可摆动四肢 */
  private buildAvatar(spec: MobSpec, isPlayer: boolean, label: string, skinUrl?: string): { group: THREE.Group; sprite: THREE.Sprite; texture: THREE.CanvasTexture; limbs: THREE.Object3D[] } {
    const group = new THREE.Group()
    const model = new THREE.Group()
    group.add(model)
    const limbs: THREE.Object3D[] = []

    const box = (w: number, h: number, d: number, mat: THREE.Material | THREE.Material[], x: number, y: number, z = 0): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
      m.position.set(x, y, z)
      return m
    }
    // 带枢轴的四肢：pivot 在关节处，mesh 垂在下方，绕 x 轴旋转即可前后摆
    const limb = (w: number, h: number, d: number, mat: THREE.Material | THREE.Material[], px: number, py: number, pz: number): THREE.Group => {
      const pivot = new THREE.Group()
      pivot.position.set(px, py, pz)
      pivot.add(box(w, h, d, mat, 0, -h / 2, 0))
      limbs.push(pivot)
      model.add(pivot)
      return pivot
    }

    let labelY = 2.15

    if (isPlayer) {
      // 真人玩家：优先服务器下发的自定义皮肤 → 官方默认 Steve 皮肤 → 纯色盒子人
      const skin = this.skinFor(skinUrl)
      const [skinMat, cloth, pants, hair] = this.avatarMats
      const legMat = skin ? skin.leg : pants
      const bodyMat = skin ? skin.body : cloth
      const armMat = skin ? skin.arm : cloth
      const headMat: THREE.Material | THREE.Material[] = skin ? skin.head : [hair, hair, hair, hair, skinMat, hair]
      limb(0.24, 0.7, 0.24, legMat, -0.13, 0.7, 0)
      limb(0.24, 0.7, 0.24, legMat, 0.13, 0.7, 0)
      model.add(box(0.5, 0.7, 0.26, bodyMat, 0, 1.05))
      limb(0.2, 0.7, 0.2, armMat, -0.35, 1.4, 0)
      limb(0.2, 0.7, 0.2, armMat, 0.35, 1.4, 0)
      model.add(box(0.5, 0.5, 0.5, headMat, 0, 1.65))
    } else if (spec.body === 'humanoid') {
      // 人形实体（僵尸/骷髅/村民等）：按物种配色
      const main = this.mobMat(spec.main)
      const accent = this.mobMat(spec.accent)
      const head = this.mobMat(spec.head)
      limb(0.24, 0.7, 0.24, accent, -0.13, 0.7, 0)
      limb(0.24, 0.7, 0.24, accent, 0.13, 0.7, 0)
      model.add(box(0.5, 0.7, 0.26, main, 0, 1.05))
      limb(0.2, 0.7, 0.2, main, -0.35, 1.4, 0)
      limb(0.2, 0.7, 0.2, main, 0.35, 1.4, 0)
      model.add(box(0.5, 0.5, 0.5, head, 0, 1.65))
    } else if (spec.body === 'quadruped') {
      // 四足动物（猪/牛/羊/狼等）：横置身体 + 头朝前 + 四条腿
      const main = this.mobMat(spec.main)
      const accent = this.mobMat(spec.accent)
      const head = this.mobMat(spec.head)
      model.add(box(0.42, 0.36, 0.72, main, 0, 0.56))
      model.add(box(0.34, 0.34, 0.34, head, 0, 0.66, 0.5))
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) limb(0.11, 0.36, 0.11, accent, sx * 0.15, 0.36, sz * 0.24)
      model.scale.setScalar(spec.height)
      labelY = spec.height + 0.25
    } else if (spec.body === 'chicken') {
      const main = this.mobMat(spec.main)
      const accent = this.mobMat(spec.accent)
      const head = this.mobMat(spec.head)
      model.add(box(0.3, 0.26, 0.4, main, 0, 0.52))
      model.add(box(0.2, 0.2, 0.2, head, 0, 0.72, 0.18))
      model.add(box(0.1, 0.07, 0.12, accent, 0, 0.7, 0.32))
      limb(0.05, 0.3, 0.05, accent, -0.08, 0.3, 0)
      limb(0.05, 0.3, 0.05, accent, 0.08, 0.3, 0)
      model.scale.setScalar(spec.height)
      labelY = spec.height + 0.25
    } else if (spec.body === 'spider') {
      const main = this.mobMat(spec.main)
      const accent = this.mobMat(spec.accent)
      const head = this.mobMat(spec.head)
      model.add(box(0.5, 0.28, 0.42, main, 0, 0.4))
      model.add(box(0.3, 0.26, 0.28, head, 0, 0.38, 0.32))
      for (const sx of [-1, 1]) {
        for (const z of [-0.24, -0.08, 0.08, 0.24]) {
          const pivot = new THREE.Group()
          pivot.position.set(sx * 0.22, 0.42, z)
          const leg = box(0.5, 0.05, 0.05, accent, sx * 0.22, -0.08, 0)
          leg.rotation.z = sx * 0.35
          pivot.add(leg)
          limbs.push(pivot)
          model.add(pivot)
        }
      }
      model.scale.setScalar(spec.height)
      labelY = spec.height + 0.25
    } else if (spec.body === 'creeper') {
      const main = this.mobMat(spec.main)
      const accent = this.mobMat(spec.accent)
      const head = this.mobMat(spec.head)
      model.add(box(0.36, 0.42, 0.22, main, 0, 0.5))
      model.add(box(0.4, 0.4, 0.4, head, 0, 0.8))
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) limb(0.14, 0.22, 0.14, accent, sx * 0.12, 0.22, sz * 0.1)
      model.scale.setScalar(spec.height)
      labelY = spec.height + 0.25
    } else {
      // 未知实体：通用盒子人，用规格配色，不冒充具体生物
      const main = this.mobMat(spec.main)
      const accent = this.mobMat(spec.accent)
      const head = this.mobMat(spec.head)
      model.add(box(0.32, 0.4, 0.22, main, 0, 0.46))
      model.add(box(0.36, 0.36, 0.36, head, 0, 0.8))
      limb(0.12, 0.26, 0.12, accent, -0.11, 0.26, 0)
      limb(0.12, 0.26, 0.12, accent, 0.11, 0.26, 0)
      model.scale.setScalar(spec.height)
      labelY = spec.height + 0.25
    }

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
      ctx.strokeText(label, 128, 34)
      ctx.fillStyle = '#ffffff'
      ctx.fillText(label, 128, 34)
    }
    const texture = new THREE.CanvasTexture(canvas)
    texture.magFilter = THREE.NearestFilter
    texture.minFilter = THREE.NearestFilter
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }))
    sprite.scale.set(2, 0.5, 1)
    sprite.position.set(0, labelY, 0)
    group.add(sprite)
    return { group, sprite, texture, limbs }
  }

  private removeAvatar(id: string, entry: AvatarEntry): void {
    this.scene.remove(entry.group)
    entry.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose()
    })
    entry.sprite.material.dispose()
    entry.texture.dispose()
    this.avatars.delete(id)
  }

  /** 全量同步远程玩家列表：新增/更新目标位置，消失的立即释放 GPU 资源 */
  setRemotePlayers(list: RemoteAvatar[]): void {
    this.lastPlayers = list
    const seen = new Set<string>()
    for (const p of list) {
      seen.add(p.id)
      const skinUrl = normalizeSkinUrl(p.skinUrl)
      const existing = this.avatars.get(p.id)
      if (existing) {
        if (existing.skinUrl === skinUrl) {
          existing.tx = p.x
          existing.ty = p.y
          existing.tz = p.z
          existing.tyaw = p.yaw
          continue
        }
        // 皮肤 URL 变化（自定义皮肤到达/切换）：释放旧模型后重建
        this.removeAvatar(p.id, existing)
      }
      const spec = mobSpec(p.entityType)
      const label = p.entity ? (p.entityType ? spec.label : `实体 #${p.id.slice(0, 6)}`) : p.name
      const { group, sprite, texture, limbs } = this.buildAvatar(spec, !p.entity, label, skinUrl)
      group.position.set(p.x, p.y, p.z)
      group.rotation.y = (-p.yaw * Math.PI) / 180
      this.scene.add(group)
      this.avatars.set(p.id, {
        group, sprite, texture, tx: p.x, ty: p.y, tz: p.z, tyaw: p.yaw,
        limbs, phase: 0, lastX: p.x, lastZ: p.z, skinUrl,
      })
    }
    for (const [id, entry] of [...this.avatars]) {
      if (seen.has(id)) continue
      this.removeAvatar(id, entry)
    }
  }

  remotePlayerCount(): number {
    return this.avatars.size
  }

  /** 位置与朝向做短距插值；按水平位移推进迈步相位，四肢左右反相摆动 */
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

      const dist = Math.hypot(g.position.x - a.lastX, g.position.z - a.lastZ)
      a.lastX = g.position.x
      a.lastZ = g.position.z
      a.phase = limbSwing(a.phase, dist)
      const angle = limbAngle(a.phase, dist > 0.0005)
      for (let i = 0; i < a.limbs.length; i++) {
        a.limbs[i].rotation.x = (i % 2 === 0 ? 1 : -1) * angle
      }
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
      this.updateParticles(dt)
      this.updateShadow()
      this.renderer.info.reset()
      this.renderer.render(this.scene, this.camera)
      // 第一人称手臂：清深度后叠加渲染，避免手臂穿进方块里
      this.renderer.autoClear = false
      this.renderer.clearDepth()
      this.renderer.render(this.handScene, this.handCamera)
      this.renderer.autoClear = true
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
    this.handBlockMat.map = tex
    this.shadowMatCutout.map = tex
    this.opaqueMat.needsUpdate = true
    this.waterMat.needsUpdate = true
    this.handBlockMat.needsUpdate = true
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
    for (const m of this.mobMatCache.values()) m.dispose()
    this.mobMatCache.clear()
    if (this.defaultSkin) {
      this.disposeSkinMats(this.defaultSkin)
      this.defaultSkin = null
    }
    for (const mats of this.customSkins.values()) this.disposeSkinMats(mats)
    this.customSkins.clear()
    this.pendingSkins.clear()
    this.skinTex?.dispose()
    this.atlas.dispose()
    this.opaqueMat.dispose()
    this.waterMat.dispose()
    this.shadowRT.depthTexture?.dispose()
    this.shadowRT.dispose()
    this.shadowDummy.dispose()
    this.shadowMatCutout.dispose()
    this.shadowMatSolid.dispose()
    this.sky.geometry.dispose()
    ;(this.sky.material as THREE.Material).dispose()
    this.sunMat.dispose()
    this.moonMat.dispose()
    this.cloudMesh.geometry.dispose()
    this.cloudMat.dispose()
    this.cloudTex.dispose()
    this.particleMesh.geometry.dispose()
    ;(this.particleMesh.material as THREE.Material).dispose()
    this.particles.clear()
    this.highlight.geometry.dispose()
    ;(this.highlight.material as THREE.Material).dispose()
    this.crackMesh.geometry.dispose()
    this.crackMat.map?.dispose()
    this.crackMat.dispose()
    this.handArm.geometry.dispose()
    this.handSleeve.geometry.dispose()
    this.handBlock.geometry.dispose()
    this.handSkinMat.dispose()
    this.handSleeveMat.dispose()
    this.handBlockMat.dispose()
    this.renderer.dispose()
  }
}
