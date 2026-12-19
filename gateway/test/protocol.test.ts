import { describe, expect, it } from 'vitest'
import { parseClientMessage, MAX_CHAT_LEN } from '../src/protocol/messages.js'
import { flattenChat } from '../src/modes/liveMode.js'
import { blockNameToPalette } from '../src/world/liveChunk.js'
import { BLOCKS } from '../src/world/blocks.js'

const ok = (raw: unknown) => {
  const r = parseClientMessage(JSON.stringify(raw))
  if (!r.ok) throw new Error(`预期合法，实际拒绝：${r.error}`)
  return r.msg
}
const bad = (raw: unknown) => {
  const r = parseClientMessage(typeof raw === 'string' ? raw : JSON.stringify(raw))
  if (r.ok) throw new Error('预期拒绝，实际通过')
  return r.error
}

describe('客户端消息解析', () => {
  it('hello 校验用户名格式', () => {
    expect(ok({ type: 'hello', username: 'Steve_01' })).toMatchObject({ username: 'Steve_01' })
    expect(bad({ type: 'hello', username: 'ab' })).toBe('bad_username')
    expect(bad({ type: 'hello', username: 'name with space' })).toBe('bad_username')
    expect(bad({ type: 'hello', username: 'x'.repeat(17) })).toBe('bad_username')
    expect(bad({ type: 'hello', username: '玩家' })).toBe('bad_username')
  })

  it('hello 的 viewDistance 被夹紧到 1..4', () => {
    expect(ok({ type: 'hello', username: 'aaa', viewDistance: 99 })).toMatchObject({ viewDistance: 4 })
    expect(ok({ type: 'hello', username: 'aaa', viewDistance: 0 })).toMatchObject({ viewDistance: 1 })
  })

  it('move 拒绝 NaN/Infinity 与越界坐标', () => {
    expect(ok({ type: 'move', x: 1, y: 64, z: 1, yaw: 0, pitch: 0 })).toMatchObject({ type: 'move', x: 1 })
    expect(bad({ type: 'move', x: 'NaN', y: 64, z: 1, yaw: 0, pitch: 0 })).toBe('bad_move')
    expect(bad({ type: 'move', x: 1, y: 9999, z: 1, yaw: 0, pitch: 0 })).toBe('move_out_of_range')
    expect(bad({ type: 'move', x: 99999, y: 64, z: 1, yaw: 0, pitch: 0 })).toBe('move_out_of_range')
  })

  it('chat 去控制字符、限长、拒绝空串', () => {
    expect(ok({ type: 'chat', text: '  你好\u0000世界  ' })).toMatchObject({ text: '你好世界' })
    expect(bad({ type: 'chat', text: '   ' })).toBe('empty_chat')
    expect(bad({ type: 'chat', text: 'x'.repeat(MAX_CHAT_LEN + 1) })).toBe('chat_too_long')
  })

  it('block_set 校验整数坐标与 ID 范围', () => {
    expect(ok({ type: 'block_set', x: 1, y: 64, z: 2, id: 3 })).toMatchObject({ id: 3 })
    expect(bad({ type: 'block_set', x: 1.5, y: 64, z: 2, id: 3 })).toBe('bad_block_set')
    // 1.18+ 世界高度 -64..319，允许范围留 1 格余量
    expect(bad({ type: 'block_set', x: 1, y: 321, z: 2, id: 3 })).toBe('block_out_of_range')
    expect(bad({ type: 'block_set', x: 1, y: -65, z: 2, id: 3 })).toBe('block_out_of_range')
    expect(bad({ type: 'block_set', x: 1, y: 64, z: 2, id: 999 })).toBe('bad_block_id')
  })

  it('viewporth 半径夹紧，未知类型被拒绝', () => {
    expect(ok({ type: 'viewport', radius: 9 })).toMatchObject({ radius: 4 })
    expect(bad({ type: 'nope' })).toBe('unknown_type')
  })

  it('chunk_request 校验整数区块坐标与范围', () => {
    expect(ok({ type: 'chunk_request', cx: -3, cz: 7 })).toMatchObject({ cx: -3, cz: 7 })
    expect(bad({ type: 'chunk_request', cx: 1.5, cz: 0 })).toBe('bad_chunk_request')
    expect(bad({ type: 'chunk_request', cx: 0 })).toBe('bad_chunk_request')
    expect(bad({ type: 'chunk_request', cx: 2001, cz: 0 })).toBe('chunk_out_of_range')
    expect(bad({ type: 'chunk_request', cx: 0, cz: -2001 })).toBe('chunk_out_of_range')
  })

  it('非 JSON、超长帧、数组与 null 被拒绝', () => {
    expect(bad('not json')).toBe('bad_json')
    expect(bad('x'.repeat(9000))).toBe('bad_frame')
    expect(bad('[]')).toBe('bad_message')
    expect(bad('null')).toBe('bad_message')
    expect(parseClientMessage(123 as unknown as string).ok).toBe(false)
  })
})

describe('聊天组件拍平', () => {
  it('字符串 / text / translate / extra 递归', () => {
    expect(flattenChat('hi')).toBe('hi')
    expect(flattenChat({ text: 'a', extra: [{ text: 'b' }, 'c'] })).toBe('abc')
    expect(flattenChat({ translate: 'multiplayer.player.joined' })).toBe('multiplayer.player.joined')
    expect(flattenChat([{ text: 'x' }, { text: 'y' }])).toBe('xy')
  })

  it('异常输入不抛错', () => {
    expect(flattenChat(null)).toBe('')
    expect(flattenChat(undefined)).toBe('')
    expect(flattenChat(42)).toBe('42')
  })
})

describe('真实方块 → 调色板映射', () => {
  it('常见方块映射到预期 ID', () => {
    expect(blockNameToPalette('air')).toBe(BLOCKS.AIR)
    expect(blockNameToPalette('cave_air')).toBe(BLOCKS.AIR)
    expect(blockNameToPalette('water')).toBe(BLOCKS.WATER)
    expect(blockNameToPalette('grass_block')).toBe(BLOCKS.GRASS)
    expect(blockNameToPalette('coarse_dirt')).toBe(BLOCKS.DIRT)
    expect(blockNameToPalette('oak_log')).toBe(BLOCKS.LOG)
    expect(blockNameToPalette('stripped_spruce_wood')).toBe(BLOCKS.LOG)
    expect(blockNameToPalette('oak_leaves')).toBe(BLOCKS.LEAVES)
    expect(blockNameToPalette('birch_planks')).toBe(BLOCKS.PLANKS)
    expect(blockNameToPalette('deepslate_iron_ore')).toBe(BLOCKS.IRON_ORE)
    expect(blockNameToPalette('andesite')).toBe(BLOCKS.STONE)
    expect(blockNameToPalette('snow_block')).toBe(BLOCKS.SNOW)
  })

  it('未知方块降级为石头而非空气（避免穿地）', () => {
    expect(blockNameToPalette('some_future_block')).toBe(BLOCKS.STONE)
  })
})
