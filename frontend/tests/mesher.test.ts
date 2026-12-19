// 区块网格化单测（纯函数 meshChunk）：面剔除、面数、顶点属性长度、索引范围与绕序。
import { describe, expect, it } from 'vitest'
import { meshChunk, type MeshData } from '../src/render/mesher'
import { AIR, CHUNK_SIZE, WATER, WORLD_HEIGHT, type BlockGetter } from './helpers'

type VoxelMap = Map<string, number>

/** 由稀疏体素表构造 getBlock（世界坐标），未列出的按空气 */
function world(entries: Array<[number, number, number, number]>): BlockGetter {
  const m: VoxelMap = new Map()
  for (const [x, y, z, id] of entries) m.set(`${x},${y},${z}`, id)
  return (x, y, z) => m.get(`${x},${y},${z}`) ?? AIR
}

function checkBuffers(m: MeshData): void {
  for (const b of [m.opaque, m.water]) {
    const n = b.positions.length / 3
    expect(b.normals.length).toBe(n * 3)
    expect(b.uvs.length).toBe(n * 2)
    expect(b.colors.length).toBe(n * 3)
    expect(b.indices.length % 6).toBe(0)
    for (let i = 0; i < b.positions.length; i++) expect(Number.isFinite(b.positions[i])).toBe(true)
    for (let i = 0; i < b.uvs.length; i++) {
      expect(b.uvs[i]).toBeGreaterThanOrEqual(0)
      expect(b.uvs[i]).toBeLessThanOrEqual(1)
    }
    for (const idx of b.indices) {
      expect(idx).toBeGreaterThanOrEqual(0)
      expect(idx).toBeLessThan(n)
    }
    // 每个三角形绕序：几何法线与顶点法线同向（逆时针可见）
    for (let i = 0; i < b.indices.length; i += 3) {
      const [a, c, d] = [b.indices[i], b.indices[i + 1], b.indices[i + 2]]
      const p = (k: number): [number, number, number] => [b.positions[k * 3], b.positions[k * 3 + 1], b.positions[k * 3 + 2]]
      const [ax, ay, az] = p(a)
      const [cx, cy, cz] = p(c)
      const [dx, dy, dz] = p(d)
      const ux = cx - ax
      const uy = cy - ay
      const uz = cz - az
      const vx = dx - ax
      const vy = dy - ay
      const vz = dz - az
      const nx = uy * vz - uz * vy
      const ny = uz * vx - ux * vz
      const nz = ux * vy - uy * vx
      const dot = nx * b.normals[a * 3] + ny * b.normals[a * 3 + 1] + nz * b.normals[a * 3 + 2]
      expect(dot).toBeGreaterThan(0)
    }
  }
}

describe('meshChunk', () => {
  it('空气区块不产生任何三角形', () => {
    const m = meshChunk(0, 0, world([]))
    expect(m.opaqueFaces).toBe(0)
    expect(m.waterFaces).toBe(0)
    expect(m.opaque.indices.length).toBe(0)
    checkBuffers(m)
  })

  it('孤立方块 6 个面、24 顶点、36 索引', () => {
    const m = meshChunk(0, 0, world([[5, 10, 6, 1]]))
    expect(m.opaqueFaces).toBe(6)
    expect(m.opaque.positions.length).toBe(24 * 3)
    expect(m.opaque.indices.length).toBe(36)
    expect(m.waterFaces).toBe(0)
    checkBuffers(m)
  })

  it('相邻方块共享面被剔除（两个相邻共 10 面）', () => {
    const m = meshChunk(0, 0, world([
      [5, 10, 6, 1],
      [6, 10, 6, 1],
    ]))
    expect(m.opaqueFaces).toBe(10)
    checkBuffers(m)
  })

  it('3x3x3 实心块内部面全剔除：表面 54 面', () => {
    const entries: Array<[number, number, number, number]> = []
    for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) for (let z = 0; z < 3; z++) entries.push([x, y, z, 1])
    const m = meshChunk(0, 0, world(entries))
    expect(m.opaqueFaces).toBe(6 * 9)
    checkBuffers(m)
  })

  it('跨越区块边界的邻居也能正确剔除接缝面', () => {
    // 本区块 (0,0) 边界 x=15 与邻区块 (1,0) 的 x=16 都放同种不透明方块
    const m = meshChunk(0, 0, world([
      [15, 5, 5, 1],
      [16, 5, 5, 1],
    ]))
    // 本区块只输出 x=15 那一块：6 面中朝 +X 的接缝面被邻区块方块剔除 → 5
    expect(m.opaqueFaces).toBe(5)
    checkBuffers(m)
  })

  it('水进入独立透明层，且水-水相互剔除', () => {
    const m = meshChunk(0, 0, world([
      [2, 62, 2, WATER],
      [3, 62, 2, WATER],
    ]))
    expect(m.waterFaces).toBeGreaterThan(0)
    expect(m.opaqueFaces).toBe(0)
    // 两个水方块：每个 5 面（无底面），共享面剔除 2 → 8
    expect(m.waterFaces).toBe(8)
    checkBuffers(m)
  })

  it('水不遮挡相邻不透明方块的顶面（顶面仅被不透明方块剔除）', () => {
    const m = meshChunk(0, 0, world([
      [4, 60, 4, 1],
      [4, 61, 4, WATER],
    ]))
    // 石头方块的 6 个面全部保留（水面透明）
    expect(m.opaqueFaces).toBe(6)
    // 水：顶面 1 + 侧面 4（底面不生成）= 5
    expect(m.waterFaces).toBe(5)
    checkBuffers(m)
  })

  it('坐标映射到区块局部空间（cx,cz 决定偏移量）', () => {
    // 世界坐标 (20,10,-5) 属于区块 (1,-1)，局部 (4,10,11)
    const m = meshChunk(1, -1, world([[20, 10, -5, 1]]))
    expect(m.opaqueFaces).toBe(6)
    let minX = Infinity
    let minZ = Infinity
    let maxX = -Infinity
    let maxZ = -Infinity
    for (let i = 0; i < m.opaque.positions.length; i += 3) {
      const x = m.opaque.positions[i]
      const z = m.opaque.positions[i + 2]
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minZ = Math.min(minZ, z)
      maxZ = Math.max(maxZ, z)
    }
    expect(minX).toBe(4)
    expect(maxX).toBe(5)
    expect(minZ).toBe(11)
    expect(maxZ).toBe(12)
  })

  it('边界常量自洽', () => {
    expect(CHUNK_SIZE).toBe(16)
    expect(WORLD_HEIGHT).toBe(128)
  })
})
