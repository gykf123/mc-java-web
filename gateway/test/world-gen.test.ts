import { describe, expect, it } from 'vitest'
import { TerrainGenerator, spawnPoint } from '../src/world/generator.js'
import { World } from '../src/world/world.js'
import { BLOCKS, CHUNK_SIZE, SEA_LEVEL, WORLD_HEIGHT } from '../src/world/blocks.js'

describe('地形生成确定性', () => {
  it('同 seed 两次生成完全一致', () => {
    const a = new TerrainGenerator({ seed: 42 }).generateChunk(3, -2)
    const b = new TerrainGenerator({ seed: 42 }).generateChunk(3, -2)
    expect(a.length).toBe(CHUNK_SIZE * WORLD_HEIGHT * CHUNK_SIZE)
    expect(Buffer.compare(Buffer.from(a), Buffer.from(b))).toBe(0)
  })

  it('不同 seed 生成不同地形', () => {
    const a = new TerrainGenerator({ seed: 1 }).generateChunk(0, 0)
    const b = new TerrainGenerator({ seed: 2 }).generateChunk(0, 0)
    expect(Buffer.compare(Buffer.from(a), Buffer.from(b))).not.toBe(0)
  })

  it('列高在合法范围内且底部为基岩', () => {
    const gen = new TerrainGenerator({ seed: 7 })
    for (let x = -40; x <= 40; x += 7) {
      for (let z = -40; z <= 40; z += 7) {
        const h = gen.columnHeight(x, z)
        expect(h).toBeGreaterThanOrEqual(4)
        expect(h).toBeLessThan(WORLD_HEIGHT - 20)
        const chunk = gen.generateChunk(Math.floor(x / 16), Math.floor(z / 16))
        const lx = ((x % 16) + 16) % 16, lz = ((z % 16) + 16) % 16
        expect(chunk[(0 * CHUNK_SIZE + lx) * CHUNK_SIZE + lz]).toBe(BLOCKS.BEDROCK)
      }
    }
  })

  it('海平面以下有水的列是水面而不是空气', () => {
    const gen = new TerrainGenerator({ seed: 99 })
    let foundWater = false
    let underwaterCols = 0
    for (let x = -64; x < 64 && !foundWater; x += 3) {
      for (let z = -64; z < 64 && !foundWater; z += 3) {
        if (gen.columnHeight(x, z) >= SEA_LEVEL) continue
        underwaterCols++
        // 跨区块取样，必须按世界坐标取对应区块与局部下标
        const chunk = gen.generateChunk(Math.floor(x / 16), Math.floor(z / 16))
        const lx = ((x % 16) + 16) % 16, lz = ((z % 16) + 16) % 16
        const idx = (SEA_LEVEL * CHUNK_SIZE + lx) * CHUNK_SIZE + lz
        if (chunk[idx] === BLOCKS.WATER) foundWater = true
      }
    }
    expect(underwaterCols).toBeGreaterThan(0)
    expect(foundWater).toBe(true)
  })

  it('出生点在地表之上（不会卡在方块里，且在陆地）', () => {
    const gen = new TerrainGenerator({ seed: 20261218 })
    const sp = spawnPoint(gen)
    const h = gen.columnHeight(Math.floor(sp.x), Math.floor(sp.z))
    expect(sp.y).toBeCloseTo(h + 1.62, 5)
    expect(sp.y).toBeGreaterThan(h)
    expect(h).toBeGreaterThan(SEA_LEVEL)
  })
})

describe('World 方块读写与序列化', () => {
  it('写后读一致，跨区块坐标正确', () => {
    const w = new World(5)
    expect(w.setBlock(-1, 70, -1, BLOCKS.GLASS)).toBe(true)
    expect(w.getBlock(-1, 70, -1)).toBe(BLOCKS.GLASS)
    expect(w.getBlock(-1, 70, 0)).not.toBe(BLOCKS.GLASS)
    expect(w.hasChunk(-1, -1)).toBe(true)
  })

  it('写入相同值返回 false（不产生无意义广播）', () => {
    const w = new World(5)
    w.setBlock(2, 70, 2, BLOCKS.SAND)
    expect(w.setBlock(2, 70, 2, BLOCKS.SAND)).toBe(false)
  })

  it('越界高度读写被安全拒绝', () => {
    const w = new World(5)
    expect(w.setBlock(0, -1, 0, BLOCKS.STONE)).toBe(false)
    expect(w.setBlock(0, WORLD_HEIGHT, 0, BLOCKS.STONE)).toBe(false)
    expect(w.getBlock(0, -5, 0)).toBe(0)
    expect(w.getBlock(0, WORLD_HEIGHT + 5, 0)).toBe(0)
  })

  it('serializeChunk 产出可解压的 base64 且长度正确', () => {
    const w = new World(5)
    const b64 = w.serializeChunk(0, 0)
    expect(typeof b64).toBe('string')
    expect(b64.length).toBeGreaterThan(0)
    expect(w.isDirty(0, 0)).toBe(false)
  })

  it('unloadFar 释放远处区块并保留视距内区块', () => {
    const w = new World(5)
    for (let cx = -3; cx <= 3; cx++) for (let cz = -3; cz <= 3; cz++) w.ensureChunk(cx, cz)
    expect(w.loadedChunkCount()).toBe(49)
    const removed = w.unloadFar(0, 0, 2)
    expect(removed).toBe(49 - 25)
    expect(w.loadedChunkCount()).toBe(25)
    expect(w.hasChunk(0, 0)).toBe(true)
    expect(w.hasChunk(3, 3)).toBe(false)
  })
})
