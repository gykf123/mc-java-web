// 区块网格化（纯函数，可在 Worker 与单测中运行）：
// 相邻面剔除 + 单区块合并为一个 geometry（不透明层 + 水层分开）。
import { CHUNK_SIZE, WORLD_HEIGHT, AIR, WATER, blockDef, shouldCull, type BlockDef, type TileName } from '../world/blocks'
import { tileUV } from '../textures/uv'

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
  },
  {
    dir: [-1, 0, 0],
    corners: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]],
    uvs: [[0, 0], [0, 1], [1, 1], [1, 0]],
    shade: 0.72,
    normal: [-1, 0, 0],
    tile: 'side',
  },
  {
    dir: [0, 1, 0],
    corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
    uvs: [[0, 0], [0, 1], [1, 1], [1, 0]],
    shade: 1,
    normal: [0, 1, 0],
    tile: 'top',
  },
  {
    dir: [0, -1, 0],
    corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
    uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
    shade: 0.55,
    normal: [0, -1, 0],
    tile: 'bottom',
  },
  {
    dir: [0, 0, 1],
    corners: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]],
    uvs: [[0, 0], [0, 1], [1, 1], [1, 0]],
    shade: 0.88,
    normal: [0, 0, 1],
    tile: 'side',
  },
  {
    dir: [0, 0, -1],
    corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
    uvs: [[0, 0], [0, 1], [1, 1], [1, 0]],
    shade: 0.66,
    normal: [0, 0, -1],
    tile: 'side',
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
): void {
  const base = out.positions.length / 3
  const [u0, v0, u1, v1] = tileUV(tileNameOf(def, face.tile))
  for (let i = 0; i < 4; i++) {
    const c = face.corners[i]
    out.positions.push(bx + c[0], by + c[1], bz + c[2])
    out.normals.push(face.normal[0], face.normal[1], face.normal[2])
    const uv = face.uvs[i]
    out.uvs.push(u0 + (u1 - u0) * uv[0], v0 + (v1 - v0) * uv[1])
    out.colors.push(face.shade, face.shade, face.shade)
  }
  out.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  out.faces++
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
): void {
  if (face.dir[1] === -1) return
  const base = out.positions.length / 3
  const [u0, v0, u1, v1] = tileUV(tileNameOf(def, face.tile))
  const topOffset = face.dir[1] === 1 ? -WATER_SHRINK : 0
  for (let i = 0; i < 4; i++) {
    const c = face.corners[i]
    const y = by + c[1] + (c[1] === 1 ? topOffset : 0)
    out.positions.push(bx + c[0], y, bz + c[2])
    out.normals.push(face.normal[0], face.normal[1], face.normal[2])
    const uv = face.uvs[i]
    out.uvs.push(u0 + (u1 - u0) * uv[0], v0 + (v1 - v0) * uv[1])
    out.colors.push(face.shade, face.shade, face.shade)
  }
  out.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  out.faces++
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

  for (let y = 0; y < WORLD_HEIGHT; y++) {
    for (let x = 0; x < CHUNK_SIZE; x++) {
      const wx = baseX + x
      for (let z = 0; z < CHUNK_SIZE; z++) {
        const wz = baseZ + z
        const id = getBlock(wx, y, wz)
        if (id === AIR) continue
        const def = blockDef(id)
        const isWater = id === WATER
        const target = isWater ? water : opaque
        for (let f = 0; f < FACES.length; f++) {
          const face = FACES[f]
          const nId = getBlock(wx + face.dir[0], y + face.dir[1], wz + face.dir[2])
          if (shouldCull(id, nId)) continue
          if (isWater) pushWaterFace(target, face, x, y, z, def)
          else pushFace(target, face, x, y, z, def)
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
