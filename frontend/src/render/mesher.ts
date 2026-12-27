// 区块网格化（纯函数，可在 Worker 与单测中运行）：
// 相邻面剔除 + 单区块合并为一个 geometry（不透明层 + 水层分开）。
import { CHUNK_SIZE, WORLD_HEIGHT, AIR, WATER, blockDef, shouldCull, type BlockDef, type TileName } from '../world/blocks'
import { tileUV } from '../textures/uv'
import { computeSkyLight, computeVertexLight, skyAt, skyLightBrightness } from './lighting'

export interface MeshBuffers {
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  colors: Float32Array
  indices: Uint32Array
}

export interface MeshData {
  cx: number
  cz: number
  opaque: MeshBuffers
  water: MeshBuffers
  /** 面数统计，便于基准与调试 */
  opaqueFaces: number
  waterFaces: number
}

export type GetBlock = (wx: number, wy: number, wz: number) => number

interface FaceDef {
  /** 邻居偏移 */
  dir: [number, number, number]
  /** 四个角（单位立方体局部坐标，顺序即 CCW） */
  corners: [number, number, number][]
  uvs: [number, number][]
  /** 面方向明暗，模拟原版方向光照 */
  shade: number
  normal: [number, number, number]
  /** 该面使用方块的哪个贴图 */
  tile: 'top' | 'side' | 'bottom'
  /** 面内两个切向轴（0=x,1=y,2=z），用于环境光遮蔽采样 */
  tangents: [number, number]
}

// 顶点顺序已按右手系逆时针（外侧可见）推导，避免背面剔除把面吃掉
export const FACES: FaceDef[] = [
  {
    dir: [1, 0, 0],
    corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
    uvs: [[0, 0], [0, 1], [1, 1], [1, 0]],
    shade: 0.8,
    normal: [1, 0, 0],
    tile: 'side',
    tangents: [1, 2],
  },
  {
    dir: [-1, 0, 0],
    corners: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]],
    uvs: [[0, 0], [0, 1], [1, 1], [1, 0]],
    shade: 0.72,
    normal: [-1, 0, 0],
    tile: 'side',
    tangents: [1, 2],
  },
  {
    dir: [0, 1, 0],
    corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
    uvs: [[0, 0], [0, 1], [1, 1], [1, 0]],
    shade: 1,
    normal: [0, 1, 0],
    tile: 'top',
    tangents: [0, 2],
  },
  {
    dir: [0, -1, 0],
    corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
    uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
    shade: 0.55,
    normal: [0, -1, 0],
    tile: 'bottom',
    tangents: [0, 2],
  },
  {
    dir: [0, 0, 1],
    corners: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]],
    uvs: [[0, 0], [0, 1], [1, 1], [1, 0]],
    shade: 0.88,
    normal: [0, 0, 1],
    tile: 'side',
    tangents: [0, 1],
  },
  {
    dir: [0, 0, -1],
    corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
    uvs: [[0, 0], [0, 1], [1, 1], [1, 0]],
    shade: 0.66,
    normal: [0, 0, -1],
    tile: 'side',
    tangents: [0, 1],
  },
]

class Buffers {
  positions: number[] = []
  normals: number[] = []
  uvs: number[] = []
  colors: number[] = []
  indices: number[] = []
  faces = 0

  finish(): MeshBuffers {
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uvs: new Float32Array(this.uvs),
      colors: new Float32Array(this.colors),
      indices: new Uint32Array(this.indices),
    }
  }
}

function tileNameOf(def: BlockDef, slot: FaceDef['tile']): TileName {
  return slot === 'top' ? def.top : slot === 'bottom' ? def.bottom : def.side
}

function pushFace(
  out: Buffers,
  face: FaceDef,
  bx: number,
  by: number,
  bz: number,
  def: BlockDef,
  ao: number[],
  light: number[],
): void {
  const base = out.positions.length / 3
  const [u0, v0, u1, v1] = tileUV(tileNameOf(def, face.tile))
  for (let i = 0; i < 4; i++) {
    const c = face.corners[i]
    out.positions.push(bx + c[0], by + c[1], bz + c[2])
    out.normals.push(face.normal[0], face.normal[1], face.normal[2])
    const uv = face.uvs[i]
    out.uvs.push(u0 + (u1 - u0) * uv[0], v0 + (v1 - v0) * uv[1])
    // 顶点亮度 = 面方向明暗 × AO 遮蔽 × 平滑天光
    const shade = face.shade * ao[i] * light[i]
    out.colors.push(shade, shade, shade)
  }
  // AO 各向异性修正：对角线连接较亮的两个顶点，避免暗角被拉成一条长边
  if (ao[0] + ao[2] > ao[1] + ao[3]) {
    out.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  } else {
    out.indices.push(base, base + 1, base + 3, base + 1, base + 2, base + 3)
  }
  out.faces++
}

/** AO 亮度等级：0 = 三面被挡（最暗）… 3 = 无遮挡 */
const AO_BRIGHTNESS = [0.5, 0.68, 0.84, 1]

/** 参与 AO 遮挡的方块：空气与水不遮挡 */
function occludes(id: number): boolean {
  return id !== AIR && id !== WATER
}

/** 复用的 AO 结果数组，避免每个面都分配 */
const aoScratch = [1, 1, 1, 1]

/**
 * 顶点环境光遮蔽（Minecraft 风格）：对面上每个顶点，检查面外侧的
 * 两个侧邻 + 一个角邻是否被不透明方块占据，得到 0..3 级亮度。
 */
export function computeAO(getBlock: GetBlock, wx: number, wy: number, wz: number, face: FaceDef): number[] {
  const [t1, t2] = face.tangents
  const bx = wx + face.dir[0]
  const by = wy + face.dir[1]
  const bz = wz + face.dir[2]
  const p = [bx, by, bz]
  for (let i = 0; i < 4; i++) {
    const c = face.corners[i]
    const s1 = c[t1] === 1 ? 1 : -1
    const s2 = c[t2] === 1 ? 1 : -1
    p[0] = bx
    p[1] = by
    p[2] = bz
    p[t1] += s1
    const side1 = occludes(getBlock(p[0], p[1], p[2])) ? 1 : 0
    p[0] = bx
    p[1] = by
    p[2] = bz
    p[t2] += s2
    const side2 = occludes(getBlock(p[0], p[1], p[2])) ? 1 : 0
    p[0] = bx
    p[1] = by
    p[2] = bz
    p[t1] += s1
    p[t2] += s2
    const corner = occludes(getBlock(p[0], p[1], p[2])) ? 1 : 0
    const level = side1 && side2 ? 0 : 3 - (side1 + side2 + corner)
    aoScratch[i] = AO_BRIGHTNESS[level]
  }
  return aoScratch
}

/** 水是液体方块：只渲染顶面与侧面（底面不可见），并整体略微下沉避免与地面 z-fighting */
const WATER_SHRINK = 0.12

function pushWaterFace(
  out: Buffers,
  face: FaceDef,
  bx: number,
  by: number,
  bz: number,
  def: BlockDef,
  brightness: number,
): void {
  if (face.dir[1] === -1) return
  const base = out.positions.length / 3
  const [u0, v0, u1, v1] = tileUV(tileNameOf(def, face.tile))
  const topOffset = face.dir[1] === 1 ? -WATER_SHRINK : 0
  const shade = face.shade * brightness
  for (let i = 0; i < 4; i++) {
    const c = face.corners[i]
    const y = by + c[1] + (c[1] === 1 ? topOffset : 0)
    out.positions.push(bx + c[0], y, bz + c[2])
    out.normals.push(face.normal[0], face.normal[1], face.normal[2])
    const uv = face.uvs[i]
    out.uvs.push(u0 + (u1 - u0) * uv[0], v0 + (v1 - v0) * uv[1])
    out.colors.push(shade, shade, shade)
  }
  out.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  out.faces++
}

/**
 * 十字交叉模型（植物/花/火把等）：两张对角平面，正反两面都可见（双面几何，无需双面材质）。
 * 非完整方块，不参与面剔除/AO，亮度取所在位置的天光。
 */
function pushCross(
  out: Buffers,
  bx: number,
  by: number,
  bz: number,
  def: BlockDef,
  brightness: number,
): void {
  const [u0, v0, u1, v1] = tileUV(def.side)
  const planes: Array<[number, number, number, number]> = [
    [0.15, 0.15, 0.85, 0.85],
    [0.85, 0.15, 0.15, 0.85],
  ]
  for (const [ax, az, cx, cz] of planes) {
    for (const flip of [false, true]) {
      const base = out.positions.length / 3
      const corners: [number, number, number][] = flip
        ? [[bx + cx, by + 1, bz + cz], [bx + cx, by, bz + cz], [bx + ax, by, bz + az], [bx + ax, by + 1, bz + az]]
        : [[bx + ax, by, bz + az], [bx + ax, by + 1, bz + az], [bx + cx, by + 1, bz + cz], [bx + cx, by, bz + cz]]
      const uvs: [number, number][] = [[0, 0], [0, 1], [1, 1], [1, 0]]
      for (let i = 0; i < 4; i++) {
        out.positions.push(corners[i][0], corners[i][1], corners[i][2])
        out.normals.push(0, 1, 0)
        out.uvs.push(u0 + (u1 - u0) * uvs[i][0], v0 + (v1 - v0) * uvs[i][1])
        out.colors.push(brightness, brightness, brightness)
      }
      out.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
      out.faces++
    }
  }
}

/**
 * 网格化单个区块。getBlock 接收世界坐标，跨区块邻居由调用方提供，
 * 这样区块接缝处不会出现多余面。
 */
export function meshChunk(cx: number, cz: number, getBlock: GetBlock): MeshData {
  const opaque = new Buffers()
  const water = new Buffers()
  const baseX = cx * CHUNK_SIZE
  const baseZ = cz * CHUNK_SIZE
  // 天光传播（区块 + 四周 margin，含垂直直射与 6 邻 BFS 扩散）
  const sky = computeSkyLight(getBlock, baseX, baseZ)

  for (let y = 0; y < WORLD_HEIGHT; y++) {
    for (let x = 0; x < CHUNK_SIZE; x++) {
      const wx = baseX + x
      for (let z = 0; z < CHUNK_SIZE; z++) {
        const wz = baseZ + z
        const id = getBlock(wx, y, wz)
        if (id === AIR) continue
        const def = blockDef(id)
        if (def.cross) {
          const l = skyAt(sky, wx, y, wz)
          pushCross(opaque, x, y, z, def, skyLightBrightness(l))
          continue
        }
        const isWater = id === WATER
        const target = isWater ? water : opaque
        for (let f = 0; f < FACES.length; f++) {
          const face = FACES[f]
          const nId = getBlock(wx + face.dir[0], y + face.dir[1], wz + face.dir[2])
          if (shouldCull(id, nId)) continue
          if (isWater) {
            const l = skyAt(sky, wx + face.dir[0], y + face.dir[1], wz + face.dir[2])
            pushWaterFace(target, face, x, y, z, def, skyLightBrightness(l))
          } else {
            pushFace(
              target, face, x, y, z, def,
              computeAO(getBlock, wx, y, wz, face),
              computeVertexLight(sky, wx, y, wz, face),
            )
          }
        }
      }
    }
  }

  return {
    cx,
    cz,
    opaque: opaque.finish(),
    water: water.finish(),
    opaqueFaces: opaque.faces,
    waterFaces: water.faces,
  }
}
