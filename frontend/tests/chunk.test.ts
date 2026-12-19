// 区块负载解码单测：RLE 编解码、base64 往返、尺寸校验（纯函数，node 环境）。
import { describe, expect, it } from 'vitest'
import { CHUNK_SIZE, WORLD_HEIGHT } from '../src/world/blocks'
import { CHUNK_VOLUME, base64ToU8, decodeChunkPayload, rleDecode, voxelIndex, chunkKey } from '../src/world/chunk'

/** 把 [id, run] 成对序列编成 base64，模拟网关输出（run 上限 255，超长自动拆分） */
function encodeRle(raw: [number, number][]): string {
  const pairs: [number, number][] = []
  for (const [id, total] of raw) {
    let left = total
    while (left > 0) {
      const run = Math.min(255, left)
      pairs.push([id, run])
      left -= run
    }
  }
  const u8 = new Uint8Array(pairs.length * 2)
  pairs.forEach(([id, run], i) => {
    u8[i * 2] = id
    u8[i * 2 + 1] = run
  })
  let bin = ''
  for (const b of u8) bin += String.fromCharCode(b)
  return btoa(bin)
}

describe('rleDecode / base64ToU8', () => {
  it('展开 [id, run] 成对序列', () => {
    const packed = new Uint8Array([0, 3, 1, 2, 5, 1])
    expect(Array.from(rleDecode(packed))).toEqual([0, 0, 0, 1, 1, 5])
  })

  it('base64 往返字节一致', () => {
    const raw = new Uint8Array([0, 1, 127, 128, 254, 255])
    const b64 = btoa(String.fromCharCode(...raw))
    expect(Array.from(base64ToU8(b64))).toEqual(Array.from(raw))
  })
})

describe('decodeChunkPayload', () => {
  const volume = CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT

  it('CHUNK_VOLUME 与常量一致', () => {
    expect(CHUNK_VOLUME).toBe(volume)
  })

  it('解出完整区块并校验内容', () => {
    const b64 = encodeRle([
      [0, 1000],
      [1, volume - 1200],
      [3, 150],
      [5, 50],
    ])
    const data = decodeChunkPayload(b64)
    expect(data).not.toBeNull()
    expect(data!.length).toBe(volume)
    expect(data![0]).toBe(0)
    expect(data![999]).toBe(0)
    expect(data![1000]).toBe(1)
    expect(data![volume - 1]).toBe(5)
    expect(data![volume - 51]).toBe(3)
  })

  it('体素索引 (y*16+x)*16+z 与解码布局一致', () => {
    // 在 y=10,x=3,z=7 放一个草方块
    const idx = voxelIndex(3, 10, 7)
    expect(idx).toBe((10 * 16 + 3) * 16 + 7)
    const b64 = encodeRle([
      [0, idx],
      [3, 1],
      [0, volume - idx - 1],
    ])
    const data = decodeChunkPayload(b64)!
    expect(data[idx]).toBe(3)
    expect(data[idx - 1]).toBe(0)
    expect(data[idx + 1]).toBe(0)
  })

  it('奇数字节数 / 总长度不符 / 非法 base64 均返回 null', () => {
    expect(decodeChunkPayload(btoa('\x00'))).toBeNull()
    expect(decodeChunkPayload(encodeRle([[1, 10]]))).toBeNull()
    expect(decodeChunkPayload('!!!not-base64!!!')).toBeNull()
  })
})

describe('chunkKey', () => {
  it('负坐标区块键稳定', () => {
    expect(chunkKey(-1, -2)).toBe('-1,-2')
    expect(chunkKey(0, 0)).toBe('0,0')
  })
})
