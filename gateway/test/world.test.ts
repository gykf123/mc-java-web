import { describe, expect, it } from 'vitest'
import { rleEncode, rleDecode, u8ToBase64, base64ToU8, voxelIndex, chunkKey } from '../src/world/world.js'
import { BLOCKS, CHUNK_SIZE, WORLD_HEIGHT } from '../src/world/blocks.js'

describe('RLE 编解码', () => {
  it('空数组往返', () => {
    expect(rleDecode(rleEncode(new Uint8Array(0))).length).toBe(0)
  })

  it('单值长游程超过 255 时拆分为多段', () => {
    const data = new Uint8Array(1000).fill(7)
    const packed = rleEncode(data)
    // 1000 / 255 = 3 段 + 余 235
    expect(packed.length).toBe(8)
    expect([...packed]).toEqual([7, 255, 7, 255, 7, 255, 7, 235])
    const back = rleDecode(packed)
    expect(back.length).toBe(1000)
    expect(back.every((v) => v === 7)).toBe(true)
  })

  it('随机数据往返一致', () => {
    const data = new Uint8Array(4096)
    let s = 12345
    for (let i = 0; i < data.length; i++) {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0
      // 少量取值，制造游程
      data[i] = s % 5
    }
    expect([...rleDecode(rleEncode(data))]).toEqual([...data])
  })

  it('压缩后的数据量不超过原始数据两倍（最坏情况）', () => {
    const data = new Uint8Array(256)
    for (let i = 0; i < data.length; i++) data[i] = i
    expect(rleEncode(data).length).toBe(512)
  })
})

describe('base64 往返', () => {
  it('体素数据 base64 编解码保持字节一致', () => {
    const data = Uint8Array.from({ length: 1024 }, (_, i) => i % 16)
    const b64 = u8ToBase64(data)
    expect([...base64ToU8(b64)]).toEqual([...data])
  })

  it('带偏移的 subarray 也能正确编码', () => {
    const buf = new Uint8Array([1, 2, 3, 4, 5])
    const sub = buf.subarray(1, 4)
    expect([...base64ToU8(u8ToBase64(sub))]).toEqual([2, 3, 4])
  })
})

describe('坐标换算', () => {
  it('voxelIndex 为 y 主序、x 次之、z 最内', () => {
    expect(voxelIndex(0, 0, 0)).toBe(0)
    expect(voxelIndex(0, 0, 1)).toBe(1)
    expect(voxelIndex(1, 0, 0)).toBe(CHUNK_SIZE)
    expect(voxelIndex(0, 1, 0)).toBe(CHUNK_SIZE * CHUNK_SIZE)
  })

  it('任意坐标索引都在区块容量内且不重复', () => {
    const seen = new Set<number>()
    for (let y = 0; y < WORLD_HEIGHT; y += 17) {
      for (let x = 0; x < CHUNK_SIZE; x++) {
        for (let z = 0; z < CHUNK_SIZE; z++) {
          const i = voxelIndex(x, y, z)
          expect(i).toBeGreaterThanOrEqual(0)
          expect(i).toBeLessThan(CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT)
          expect(seen.has(i)).toBe(false)
          seen.add(i)
        }
      }
    }
  })

  it('chunkKey 与 floor 除法一致（负数坐标）', () => {
    expect(chunkKey(Math.floor(-1 / CHUNK_SIZE), Math.floor(-1 / CHUNK_SIZE))).toBe('-1,-1')
    expect(chunkKey(Math.floor(15 / CHUNK_SIZE), Math.floor(16 / CHUNK_SIZE))).toBe('0,1')
  })

  it('方块调色板 ID 互不冲突且覆盖 0..15', () => {
    const ids = Object.values(BLOCKS)
    expect(new Set(ids).size).toBe(ids.length)
    expect(Math.min(...ids)).toBe(0)
    expect(Math.max(...ids)).toBe(15)
  })
})
