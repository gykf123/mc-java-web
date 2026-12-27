import { describe, expect, it } from 'vitest'
import { parseClientMessage, MAX_CHAT_LEN } from '../src/protocol/messages.js'
import { flattenChat, LIVE_WINDOW, LIVE_WORLD } from '../src/modes/liveMode.js'
import { blockNameToPalette, blocksToVoxels } from '../src/world/liveChunk.js'
import { BLOCKS, CHUNK_SIZE, WORLD_HEIGHT } from '../src/world/blocks.js'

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
    expect(blockNameToPalette('coarse_dirt')).toBe(BLOCKS.COARSE_DIRT)
    expect(blockNameToPalette('oak_log')).toBe(BLOCKS.LOG)
    expect(blockNameToPalette('stripped_spruce_wood')).toBe(77)
    expect(blockNameToPalette('oak_leaves')).toBe(BLOCKS.LEAVES)
    expect(blockNameToPalette('birch_planks')).toBe(81)
    expect(blockNameToPalette('deepslate_iron_ore')).toBe(BLOCKS.IRON_ORE)
    expect(blockNameToPalette('andesite')).toBe(BLOCKS.ANDESITE)
    expect(blockNameToPalette('snow_block')).toBe(BLOCKS.SNOW)
    // 真实地形常见方块（1.21.4 实测调色板缺口修复）
    expect(blockNameToPalette('deepslate')).toBe(BLOCKS.DEEPSLATE)
    expect(blockNameToPalette('cobbled_deepslate')).toBe(BLOCKS.DEEPSLATE)
    expect(blockNameToPalette('tuff')).toBe(BLOCKS.TUFF)
    expect(blockNameToPalette('diorite')).toBe(BLOCKS.DIORITE)
    expect(blockNameToPalette('granite')).toBe(BLOCKS.GRANITE)
    expect(blockNameToPalette('copper_ore')).toBe(BLOCKS.COPPER_ORE)
    expect(blockNameToPalette('deepslate_diamond_ore')).toBe(BLOCKS.DIAMOND_ORE)
    expect(blockNameToPalette('deepslate_redstone_ore')).toBe(BLOCKS.REDSTONE_ORE)
    expect(blockNameToPalette('deepslate_lapis_ore')).toBe(BLOCKS.LAPIS_ORE)
    expect(blockNameToPalette('deepslate_emerald_ore')).toBe(BLOCKS.EMERALD_ORE)
    // 扩充的方块种类：每种都映射到自己的调色板 ID，不再降级成石头/深板岩
    expect(blockNameToPalette('lapis_ore')).toBe(BLOCKS.LAPIS_ORE)
    expect(blockNameToPalette('redstone_ore')).toBe(BLOCKS.REDSTONE_ORE)
    expect(blockNameToPalette('emerald_ore')).toBe(BLOCKS.EMERALD_ORE)
    expect(blockNameToPalette('bricks')).toBe(BLOCKS.BRICKS)
    expect(blockNameToPalette('bookshelf')).toBe(BLOCKS.BOOKSHELF)
    expect(blockNameToPalette('crafting_table')).toBe(BLOCKS.CRAFTING_TABLE)
    expect(blockNameToPalette('furnace')).toBe(BLOCKS.FURNACE)
    expect(blockNameToPalette('smooth_stone')).toBe(BLOCKS.SMOOTH_STONE)
    expect(blockNameToPalette('cracked_stone_bricks')).toBe(BLOCKS.CRACKED_STONE_BRICKS)
    expect(blockNameToPalette('chiseled_stone_bricks')).toBe(BLOCKS.CHISELED_STONE_BRICKS)
    expect(blockNameToPalette('glowstone')).toBe(BLOCKS.GLOWSTONE)
    expect(blockNameToPalette('netherrack')).toBe(BLOCKS.NETHERRACK)
    expect(blockNameToPalette('blackstone')).toBe(BLOCKS.BLACKSTONE)
    expect(blockNameToPalette('calcite')).toBe(BLOCKS.CALCITE)
    expect(blockNameToPalette('white_wool')).toBe(BLOCKS.WHITE_WOOL)
    expect(blockNameToPalette('red_wool')).toBe(108)
    expect(blockNameToPalette('mossy_stone_bricks')).toBe(BLOCKS.STONE_BRICKS)
    expect(blockNameToPalette('lava')).toBe(BLOCKS.LAVA)
    expect(blockNameToPalette('sandstone')).toBe(BLOCKS.SANDSTONE)
    expect(blockNameToPalette('clay')).toBe(BLOCKS.CLAY)
    expect(blockNameToPalette('mossy_cobblestone')).toBe(BLOCKS.MOSSY_COBBLESTONE)
    expect(blockNameToPalette('stone_bricks')).toBe(BLOCKS.STONE_BRICKS)
    expect(blockNameToPalette('ice')).toBe(BLOCKS.ICE)
    expect(blockNameToPalette('obsidian')).toBe(BLOCKS.OBSIDIAN)
    expect(blockNameToPalette('gold_ore')).toBe(BLOCKS.GOLD_ORE)
    expect(blockNameToPalette('diamond_ore')).toBe(BLOCKS.DIAMOND_ORE)
    // 植物改用十字模型渲染（不再是空气），真正无贴图的作物仍映射为空气
    expect(blockNameToPalette('short_grass')).toBe(110)
    expect(blockNameToPalette('pink_petals')).toBe(142)
    expect(blockNameToPalette('dandelion')).toBe(114)
    expect(blockNameToPalette('wheat')).toBe(BLOCKS.AIR)
    expect(blockNameToPalette('cobweb')).toBe(BLOCKS.AIR)
  })

  it('扩充方块（47..142）按材质与形状映射', () => {
    // 木材：每种木头有自己的原木/木板/树叶
    expect(blockNameToPalette('spruce_log')).toBe(77)
    expect(blockNameToPalette('stripped_cherry_log')).toBe(92)
    expect(blockNameToPalette('birch_planks')).toBe(81)
    expect(blockNameToPalette('dark_oak_leaves')).toBe(91)
    // 16 色羊毛 / 地毯 / 混凝土同色近似
    expect(blockNameToPalette('black_wool')).toBe(95)
    expect(blockNameToPalette('light_blue_carpet')).toBe(101)
    expect(blockNameToPalette('red_concrete')).toBe(108)
    expect(blockNameToPalette('white_stained_glass')).toBe(BLOCKS.GLASS)
    // 石材与建筑方块
    expect(blockNameToPalette('red_sand')).toBe(47)
    expect(blockNameToPalette('red_sandstone')).toBe(48)
    expect(blockNameToPalette('smooth_sandstone')).toBe(49)
    expect(blockNameToPalette('basalt')).toBe(52)
    expect(blockNameToPalette('soul_soil')).toBe(54)
    expect(blockNameToPalette('end_stone')).toBe(55)
    expect(blockNameToPalette('quartz_block')).toBe(61)
    expect(blockNameToPalette('packed_ice')).toBe(64)
    expect(blockNameToPalette('blue_ice')).toBe(65)
    expect(blockNameToPalette('nether_bricks')).toBe(66)
    expect(blockNameToPalette('red_nether_bricks')).toBe(67)
    expect(blockNameToPalette('hay_block')).toBe(69)
    expect(blockNameToPalette('pumpkin')).toBe(70)
    expect(blockNameToPalette('melon')).toBe(71)
    expect(blockNameToPalette('barrel')).toBe(73)
    expect(blockNameToPalette('smoker')).toBe(74)
    expect(blockNameToPalette('blast_furnace')).toBe(75)
    expect(blockNameToPalette('crying_obsidian')).toBe(76)
    // 楼梯/台阶/墙/栅栏/门：用对应材质完整方块近似，不再一律木板
    expect(blockNameToPalette('oak_stairs')).toBe(8)
    expect(blockNameToPalette('spruce_stairs')).toBe(78)
    expect(blockNameToPalette('stone_brick_stairs')).toBe(26)
    expect(blockNameToPalette('brick_slab')).toBe(34)
    expect(blockNameToPalette('sandstone_wall')).toBe(23)
    expect(blockNameToPalette('red_sandstone_stairs')).toBe(48)
    expect(blockNameToPalette('quartz_slab')).toBe(61)
    expect(blockNameToPalette('nether_brick_fence')).toBe(66)
    expect(blockNameToPalette('cobblestone_wall')).toBe(10)
    expect(blockNameToPalette('cherry_door')).toBe(93)
    expect(blockNameToPalette('deepslate_tile_stairs')).toBe(16)
    // 植物十字模型
    expect(blockNameToPalette('poppy')).toBe(115)
    expect(blockNameToPalette('sunflower')).toBe(128)
    expect(blockNameToPalette('torch')).toBe(138)
    expect(blockNameToPalette('cactus')).toBe(133)
    expect(blockNameToPalette('sugar_cane')).toBe(135)
    expect(blockNameToPalette('seagrass')).toBe(141)
    // 未知木材 / 未收录颜色仍走通配兜底
    expect(blockNameToPalette('mangrove_log')).toBe(6)
    expect(blockNameToPalette('mangrove_planks')).toBe(8)
    expect(blockNameToPalette('pale_oak_leaves')).toBe(7)
  })

  it('未知方块降级为石头而非空气（避免穿地）', () => {
    expect(blockNameToPalette('some_future_block')).toBe(BLOCKS.STONE)
  })
})

// 回归：网关曾把 384 高（minY=-64）的负载直接发给前端，而前端体素缓存定长 16*128*16，
// 长度不符被整体丢弃 → 地形全空、玩家从 y≈73 穿地。窗口必须恒为 y=0..127。
describe('live 模式转发给前端的区块窗口', () => {
  it('窗口恒为 0..127，与前端 WORLD_HEIGHT 对齐', () => {
    expect(LIVE_WINDOW.minY).toBe(0)
    expect(LIVE_WINDOW.baseY).toBe(0)
    expect(LIVE_WINDOW.height).toBe(WORLD_HEIGHT)
    expect(LIVE_WORLD.minY).toBe(0)
    expect(LIVE_WORLD.height).toBe(WORLD_HEIGHT)
  })

  it('上游仍保留 1.20+ 的 -64..320 窗口，仅转发时裁剪', () => {
    expect(LIVE_WORLD.upstreamMinY).toBe(-64)
    expect(LIVE_WORLD.upstreamHeight).toBe(384)
  })

  it('blocksToVoxels 按转发窗口输出，长度等于前端 CHUNK_VOLUME', () => {
    // 假区块：y<0 与 y>=128 的方块都不应出现在输出里；y=5 放方块，验证索引按 (y-minY) 平移
    const chunk = {
      load() {},
      getBlockStateId(pos: { x: number; y: number; z: number }): number {
        // stateId 1 代表任意非空气方块；registry 未命中时按石头映射
        if ((pos.y === 5 && pos.x === 0 && pos.z === 0) || pos.y === -3 || pos.y === 200) return 1
        return 0
      },
    }
    const voxels = blocksToVoxels(chunk, LIVE_WINDOW.minY, LIVE_WINDOW.height, '1.20.4')
    expect(voxels.length).toBe(CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT)
    // y=5 的方块落在输出第 5 层（若误用 minY=-64 会落到第 69 层）
    expect(voxels[(5 * CHUNK_SIZE + 0) * CHUNK_SIZE + 0]).not.toBe(0)
    expect(voxels[(69 * CHUNK_SIZE + 0) * CHUNK_SIZE + 0]).toBe(0)
    // 仅 1 格非空气，窗口外（y=-3 / y=200）不写入
    expect(voxels.reduce((n, v) => n + (v !== 0 ? 1 : 0), 0)).toBe(1)
  })
})
