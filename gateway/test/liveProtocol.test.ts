import { describe, expect, it } from 'vitest'
import { supportsPlayerLoaded, vanillaDigMs } from '../src/modes/liveMode.js'
import { stateIdToPalette } from '../src/world/liveChunk.js'

describe('真实服务器 1.21.4 协议适配', () => {
  it('player_loaded 仅在 1.21.2+ 发送', () => {
    expect(supportsPlayerLoaded('1.20.4')).toBe(false)
    expect(supportsPlayerLoaded('1.21.1')).toBe(false)
    expect(supportsPlayerLoaded('1.21.2')).toBe(true)
    expect(supportsPlayerLoaded('1.21.4')).toBe(true)
    expect(supportsPlayerLoaded('1.22')).toBe(true)
  })

  it('block_change 的 stateId 能映射到前端调色板', () => {
    expect(stateIdToPalette(0, '1.21.4')).toBe(0)
    expect(stateIdToPalette(9, '1.21.4')).toBe(3) // grass_block
    expect(stateIdToPalette(124, '1.21.4')).toBe(12) // gravel
    expect(stateIdToPalette(5906, '1.21.4')).toBe(32) // deepslate_redstone_ore
    // 未知 stateId 回退为石头，避免出现空气墙
    expect(stateIdToPalette(9999999, '1.21.4')).toBe(1)
  })

  it('原版生存挖掘耗时与手持工具/着地状态一致', () => {
    // 石头硬度 1.5，徒手不合工具 = 100 倍 → 150 tick = 7500ms
    expect(vanillaDigMs('1.21.4', 1, undefined, true)).toBe(7500)
    // 离地 5 倍减速
    expect(vanillaDigMs('1.21.4', 1, undefined, false)).toBe(37500)
    // 木镐挖石头：速度 2、可采集 30 倍 → ceil(1/(2/1.5/30))=23 tick
    expect(vanillaDigMs('1.21.4', 1, 'wooden_pickaxe', true)).toBe(1150)
    // 泥土地硬度 0.5，徒手 → 50 tick = 2500ms
    expect(vanillaDigMs('1.21.4', 2, undefined, true)).toBe(2500)
    // 基岩不可破坏
    expect(vanillaDigMs('1.21.4', 11, 'diamond_pickaxe', true)).toBe(Infinity)
  })
})
