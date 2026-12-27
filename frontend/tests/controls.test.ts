// 射线拾取 / 视角方向 / 坐标换算单测（纯函数，不实例化依赖 DOM 的 Controls）。
import { describe, expect, it } from 'vitest'
import { faceFromNormal, raycastVoxels, viewDirection, wrapDeg } from '../src/input/controls'

describe('viewDirection（MC 语义）', () => {
  it('yaw=0, pitch=0 面向 +Z', () => {
    const [x, y, z] = viewDirection(0, 0)
    expect(x).toBeCloseTo(0, 6)
    expect(y).toBeCloseTo(0, 6)
    expect(z).toBeCloseTo(1, 6)
  })

  it('yaw=90 面向 -X（MC 中 +yaw 为向左转）', () => {
    const [x, y, z] = viewDirection(90, 0)
    expect(x).toBeCloseTo(-1, 6)
    expect(y).toBeCloseTo(0, 6)
    expect(z).toBeCloseTo(0, 6)
  })

  it('yaw=-90 面向 +X', () => {
    const [x, , z] = viewDirection(-90, 0)
    expect(x).toBeCloseTo(1, 6)
    expect(z).toBeCloseTo(0, 6)
  })

  it('pitch=90 垂直向下，pitch=-90 垂直向上', () => {
    expect(viewDirection(0, 90)[1]).toBeCloseTo(-1, 6)
    expect(viewDirection(0, -90)[1]).toBeCloseTo(1, 6)
  })

  it('方向向量始终是单位向量', () => {
    for (const [yaw, pitch] of [[0, 0], [33, 21], [-120, -45], [310, 60]] as const) {
      const [x, y, z] = viewDirection(yaw, pitch)
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 6)
    }
  })
})

describe('raycastVoxels', () => {
  const single = (tx: number, ty: number, tz: number) => (x: number, y: number, z: number) => (x === tx && y === ty && z === tz ? 1 : 0)

  it('视线正前方命中并返回进入面法线', () => {
    const hit = raycastVoxels(single(0, 0, 5), 0.5, 0.5, 0.5, 0, 0, 1, 5)
    expect(hit).toMatchObject({ x: 0, y: 0, z: 5, nx: 0, ny: 0, nz: -1, id: 1 })
  })

  it('超出触及距离返回 null', () => {
    expect(raycastVoxels(single(0, 0, 10), 0.5, 0.5, 0.5, 0, 0, 1, 5)).toBeNull()
  })

  it('从 +X 方向命中时法线为 -X', () => {
    const hit = raycastVoxels(single(3, 0, 0), 0.5, 0.5, 0.5, 1, 0, 0, 5)
    expect(hit).toMatchObject({ x: 3, y: 0, z: 0, nx: -1, ny: 0, nz: 0 })
  })

  it('向下看命中脚下方块，法线朝上', () => {
    const hit = raycastVoxels(single(0, -1, 0), 0.5, 0.5, 0.5, 0, -1, 0, 5)
    expect(hit).toMatchObject({ x: 0, y: -1, z: 0, nx: 0, ny: 1, nz: 0 })
  })

  it('斜向射线命中斜前方的方块（DDA 跨格正确）', () => {
    const dir = viewDirection(45, 0) // 面向 -X/+Z 斜向
    const hit = raycastVoxels(single(-2, 0, 2), 0.5, 0.5, 0.5, dir[0], dir[1], dir[2], 5)
    expect(hit).toMatchObject({ x: -2, y: 0, z: 2 })
    // 斜向进入：法线为某个水平轴负方向
    expect(Math.abs(hit!.nx) + Math.abs(hit!.nz)).toBe(1)
    expect(hit!.ny).toBe(0)
  })

  it('起点就在实心方块内立即返回，法线为零向量', () => {
    const hit = raycastVoxels(single(0, 0, 0), 0.5, 0.5, 0.5, 0, 0, 1, 5)
    expect(hit).toMatchObject({ x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, id: 1 })
  })

  it('空世界返回 null', () => {
    expect(raycastVoxels(() => 0, 0.5, 0.5, 0.5, 0, 0, 1, 5)).toBeNull()
  })
})

describe('wrapDeg', () => {
  it('把任意角度归一化到 [0,360)', () => {
    expect(wrapDeg(0)).toBe(0)
    expect(wrapDeg(359)).toBe(359)
    expect(wrapDeg(360)).toBe(0)
    expect(wrapDeg(-1)).toBe(359)
    expect(wrapDeg(-450)).toBe(270)
  })
})

describe('faceFromNormal（放置面号）', () => {
  it('与 1.20+ block_place 的 direction 一致：0下/1上/2北/3南/4西/5东', () => {
    expect(faceFromNormal(0, -1, 0)).toBe(0)
    expect(faceFromNormal(0, 1, 0)).toBe(1)
    expect(faceFromNormal(0, 0, -1)).toBe(2)
    expect(faceFromNormal(0, 0, 1)).toBe(3)
    expect(faceFromNormal(-1, 0, 0)).toBe(4)
    expect(faceFromNormal(1, 0, 0)).toBe(5)
  })
})
