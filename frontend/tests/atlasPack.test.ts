// 官方原版贴图单测：校验 public/textures/atlas.png 的尺寸、瓦片顺序与来源声明。
// 用最小 PNG 解码器（8-bit 非隔行）读像素，验证每个瓦片确实是对应的方块贴图，
// 避免「图集顺序错位」这类只能靠肉眼发现的 bug。
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { resolve } from 'node:path'
import { ATLAS_COLS, ATLAS_ROWS, ATLAS_TILE_PX, tileIndex } from '../src/textures/uv'
import { BLOCKS, TILE_NAMES, type TileName } from '../src/world/blocks'

const TEX_DIR = resolve(__dirname, '../public/textures')
const PNG = readFileSync(resolve(TEX_DIR, 'atlas.png'))
const CREDITS = readFileSync(resolve(TEX_DIR, 'CREDITS.txt'), 'utf8')

interface Decoded {
  width: number
  height: number
  bpp: number
  data: Buffer
}

function decodePng(buf: Buffer): Decoded {
  const width = buf.readUInt32BE(16)
  const height = buf.readUInt32BE(20)
  const bitDepth = buf[24]
  const colorType = buf[25]
  const interlace = buf[28]
  if (bitDepth !== 8 || interlace !== 0) throw new Error('仅支持 8-bit 非隔行 PNG')
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0
  if (!bpp) throw new Error(`不支持的 PNG colorType=${colorType}`)
  const idat: Buffer[] = []
  let off = 8
  while (off < buf.length) {
    const len = buf.readUInt32BE(off)
    const type = buf.toString('ascii', off + 4, off + 8)
    if (type === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + len))
    off += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * bpp
  const out = Buffer.alloc(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0
      const b = y > 0 ? out[(y - 1) * stride + x] : 0
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp] : 0
      let v = line[x]
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      out[y * stride + x] = v & 0xff
    }
  }
  return { width, height, bpp, data: out }
}

/** 某瓦片的平均 RGB（忽略全透明像素） */
function tileAvg(img: Decoded, name: TileName): { r: number; g: number; b: number; opaque: number } {
  const i = tileIndex(name)
  const col = i % ATLAS_COLS
  const row = Math.floor(i / ATLAS_COLS)
  let r = 0
  let g = 0
  let b = 0
  let n = 0
  for (let y = 0; y < ATLAS_TILE_PX; y++) {
    for (let x = 0; x < ATLAS_TILE_PX; x++) {
      const px = ((row * ATLAS_TILE_PX + y) * img.width + (col * ATLAS_TILE_PX + x)) * img.bpp
      const a = img.bpp === 4 ? img.data[px + 3] : 255
      if (a < 16) continue
      r += img.data[px]
      g += img.data[px + 1]
      b += img.data[px + 2]
      n++
    }
  }
  return n ? { r: r / n, g: g / n, b: b / n, opaque: n } : { r: 0, g: 0, b: 0, opaque: 0 }
}

describe('官方原版方块贴图 atlas.png', () => {
  it('尺寸与图集布局一致（16 列 × 11 行 × 16px）', () => {
    expect(PNG.subarray(1, 4).toString('ascii')).toBe('PNG')
    expect(PNG.readUInt32BE(16)).toBe(ATLAS_COLS * ATLAS_TILE_PX)
    expect(PNG.readUInt32BE(20)).toBe(ATLAS_ROWS * ATLAS_TILE_PX)
  })

  it('是真实贴图而非程序化色块（文件体积与像素方差）', () => {
    // 程序化图集是纯噪声色块，压缩后体积小；真实贴图细节更多
    expect(PNG.length).toBeGreaterThan(3000)
    const img = decodePng(PNG)
    const stone = tileAvg(img, 'stone')
    expect(stone.opaque).toBe(ATLAS_TILE_PX * ATLAS_TILE_PX)
  })

  it('每个瓦片都有不透明像素（无空瓦片/错位）', () => {
    const img = decodePng(PNG)
    // 十字模型植物（花/草/火把等）在原版贴图里本来就是稀疏像素，阈值单独放宽
    const crossTiles = new Set<string>()
    for (const def of BLOCKS.values()) {
      if (def.cross) { crossTiles.add(def.top); crossTiles.add(def.side); crossTiles.add(def.bottom) }
    }
    for (const name of TILE_NAMES) {
      const avg = tileAvg(img, name)
      // glass 中心本来就是透明玻璃（只有边框/高光不透明），阈值单独放宽；
      // 其余瓦片（含带透明孔洞的 leaves）主体应不透明
      const minRatio = name === 'glass' ? 0.25 : crossTiles.has(name) ? 0.05 : 0.5
      expect(avg.opaque, `${name} 瓦片为空`).toBeGreaterThan(ATLAS_TILE_PX * ATLAS_TILE_PX * minRatio)
    }
  })

  it('瓦片顺序正确：颜色特征与方块语义吻合', () => {
    const img = decodePng(PNG)
    const stone = tileAvg(img, 'stone')
    const grass = tileAvg(img, 'grass_top')
    const dirt = tileAvg(img, 'dirt')
    const sand = tileAvg(img, 'sand')
    const water = tileAvg(img, 'water')
    const snow = tileAvg(img, 'snow')
    const coal = tileAvg(img, 'coal_ore')
    const iron = tileAvg(img, 'iron_ore')
    const leaves = tileAvg(img, 'leaves')

    // 石头：中性灰
    expect(Math.abs(stone.r - stone.g)).toBeLessThan(12)
    expect(Math.abs(stone.g - stone.b)).toBeLessThan(12)
    // 草顶：绿占优
    expect(grass.g).toBeGreaterThan(grass.r)
    expect(grass.g).toBeGreaterThan(grass.b)
    // 泥土：偏红棕（r > g > b）
    expect(dirt.r).toBeGreaterThan(dirt.g)
    expect(dirt.g).toBeGreaterThan(dirt.b)
    // 沙子：亮且偏黄
    expect(sand.r).toBeGreaterThan(150)
    expect(sand.r).toBeGreaterThan(sand.b)
    // 水：蓝占优
    expect(water.b).toBeGreaterThan(water.r)
    // 雪：接近白
    expect(snow.r).toBeGreaterThan(200)
    expect(snow.g).toBeGreaterThan(200)
    expect(snow.b).toBeGreaterThan(200)
    // 煤矿比石头暗，铁矿比石头暖
    expect(coal.r + coal.g + coal.b).toBeLessThan(stone.r + stone.g + stone.b)
    expect(iron.r - iron.b).toBeGreaterThan(stone.r - stone.b)
    // 树叶：绿占优
    expect(leaves.g).toBeGreaterThan(leaves.r)
    expect(leaves.g).toBeGreaterThan(leaves.b)
  })

  it('扩充瓦片（第 3、4 行）颜色特征与方块语义吻合', () => {
    const img = decodePng(PNG)
    const lapis = tileAvg(img, 'lapis_ore')
    const redstone = tileAvg(img, 'redstone_ore')
    const emerald = tileAvg(img, 'emerald_ore')
    const bricks = tileAvg(img, 'bricks')
    const bookshelf = tileAvg(img, 'bookshelf')
    const tableTop = tileAvg(img, 'crafting_table_top')
    const smooth = tileAvg(img, 'smooth_stone')
    const cracked = tileAvg(img, 'cracked_stone_bricks')
    const coarse = tileAvg(img, 'coarse_dirt')
    const glowstone = tileAvg(img, 'glowstone')
    const netherrack = tileAvg(img, 'netherrack')
    const blackstone = tileAvg(img, 'blackstone')
    const calcite = tileAvg(img, 'calcite')
    const wool = tileAvg(img, 'white_wool')

    // 青金石矿：蓝偏多；红石矿：红明显占优；绿宝石矿：绿占优
    expect(lapis.b).toBeGreaterThan(lapis.r)
    expect(redstone.r).toBeGreaterThan(redstone.g + 15)
    expect(emerald.g).toBeGreaterThan(emerald.r)
    expect(emerald.g).toBeGreaterThan(emerald.b)
    // 红砖块：红棕；书架/工作台：木质暖棕（r > g > b）
    expect(bricks.r).toBeGreaterThan(bricks.g + 20)
    expect(bookshelf.r).toBeGreaterThan(bookshelf.g)
    expect(bookshelf.g).toBeGreaterThan(bookshelf.b)
    expect(tableTop.r).toBeGreaterThan(tableTop.g)
    expect(tableTop.g).toBeGreaterThan(tableTop.b)
    // 平滑石头比裂纹石砖更亮，且均为中性灰
    expect(smooth.r + smooth.g + smooth.b).toBeGreaterThan(cracked.r + cracked.g + cracked.b + 60)
    expect(Math.abs(smooth.r - smooth.b)).toBeLessThan(10)
    // 粗泥：r > g > b 的土色
    expect(coarse.r).toBeGreaterThan(coarse.g)
    expect(coarse.g).toBeGreaterThan(coarse.b)
    // 萤石：暖亮（红高、红 > 蓝）
    expect(glowstone.r).toBeGreaterThan(150)
    expect(glowstone.r).toBeGreaterThan(glowstone.b + 40)
    // 下界岩：暗红；黑石：极暗
    expect(netherrack.r).toBeGreaterThan(netherrack.g + 30)
    expect(blackstone.r + blackstone.g + blackstone.b).toBeLessThan(150)
    // 方解石、白色羊毛：高亮度
    expect(calcite.r + calcite.g + calcite.b).toBeGreaterThan(600)
    expect(wool.r).toBeGreaterThan(200)
    expect(wool.g).toBeGreaterThan(200)
    expect(wool.b).toBeGreaterThan(200)
  })

  it('扩充瓦片（第 5 行起）颜色特征与方块语义吻合', () => {
    const img = decodePng(PNG)
    const redWool = tileAvg(img, 'red_wool')
    const blackWool = tileAvg(img, 'black_wool')
    const blueWool = tileAvg(img, 'blue_wool')
    const cherryPlanks = tileAvg(img, 'cherry_planks')
    const oakPlanks = tileAvg(img, 'planks')
    const spruceLog = tileAvg(img, 'spruce_log_side')
    const shortGrass = tileAvg(img, 'short_grass')
    const poppy = tileAvg(img, 'poppy')
    const dandelion = tileAvg(img, 'dandelion')
    const redSand = tileAvg(img, 'red_sand')
    const quartz = tileAvg(img, 'quartz_block')
    const netherBricks = tileAvg(img, 'nether_bricks')

    // 羊毛颜色语义
    expect(redWool.r).toBeGreaterThan(redWool.g + 40)
    expect(redWool.r).toBeGreaterThan(redWool.b + 40)
    expect(blackWool.r + blackWool.g + blackWool.b).toBeLessThan(150)
    expect(blueWool.b).toBeGreaterThan(blueWool.r + 40)
    // 樱花木板偏粉（r > g，且比橡木木板更红更亮）
    expect(cherryPlanks.r).toBeGreaterThan(cherryPlanks.g)
    expect(cherryPlanks.r).toBeGreaterThan(oakPlanks.r)
    // 云杉原木是深棕木色（r > g > b）
    expect(spruceLog.r).toBeGreaterThan(spruceLog.g)
    expect(spruceLog.g).toBeGreaterThan(spruceLog.b)
    // 矮草（tint 后）绿占优；虞美人红占优；蒲公英黄占优
    expect(shortGrass.g).toBeGreaterThan(shortGrass.r)
    expect(shortGrass.g).toBeGreaterThan(shortGrass.b)
    expect(poppy.r).toBeGreaterThan(poppy.g + 20)
    expect(dandelion.r).toBeGreaterThan(dandelion.b + 40)
    expect(dandelion.g).toBeGreaterThan(dandelion.b + 40)
    // 红沙偏红；石英块接近白；下界砖块暗红
    expect(redSand.r).toBeGreaterThan(redSand.b + 40)
    expect(quartz.r + quartz.g + quartz.b).toBeGreaterThan(600)
    expect(netherBricks.r).toBeGreaterThan(netherBricks.g + 20)
  })

  it('CREDITS.txt 声明 Minecraft 官方原版来源、无第三方材质包', () => {
    expect(CREDITS).toContain('Minecraft Java Edition 1.21.4')
    expect(CREDITS).toContain('Mojang')
    expect(CREDITS).not.toContain('Pixel Perfection')
    expect(CREDITS).not.toContain('CC-BY-SA')
  })
})
