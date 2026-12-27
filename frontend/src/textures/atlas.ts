// 纹理图集：16px/格，16 列 × 4 行。
// 默认用程序化像素纹理（零外部依赖、离线可用）；官方原版 16x16 贴图图集
// （public/textures/atlas.png，取自 Minecraft Java 1.21.4 官方客户端原版贴图）加载成功后
// 由 loadAtlasTexture() 替换。采样统一 NearestFilter + 关闭 mipmap。
import * as THREE from 'three'
import { TILE_NAMES, type TileName } from '../world/blocks'
import { ATLAS_TILE_PX, ATLAS_COLS, ATLAS_ROWS } from './uv'

export { ATLAS_TILE_PX, ATLAS_COLS, ATLAS_ROWS, tileIndex, tileUV } from './uv'

/** 确定性伪随机，保证每次生成纹理一致 */
function hash2(x: number, y: number, seed: number): number {
  let h = x * 374761393 + y * 668265263 + seed * 2654435761
  h = (h ^ (h >>> 13)) * 1274126177
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

type RGBA = [number, number, number, number]
type Painter = (x: number, y: number, rnd: (x: number, y: number) => number) => RGBA

const shade = (r: number, g: number, b: number, d: number, a = 255): RGBA => [
  Math.max(0, Math.min(255, Math.round(r + d))),
  Math.max(0, Math.min(255, Math.round(g + d))),
  Math.max(0, Math.min(255, Math.round(b + d))),
  a,
]

const noiseTile = (r: number, g: number, b: number, amp: number, _seed: number): Painter => (x, y, rnd) => {
  const d = (rnd(x, y) - 0.5) * amp
  return shade(r, g, b, d)
}

const oreTile = (r: number, g: number, b: number, seed: number): Painter => (x, y, rnd) => {
  const base = shade(127, 127, 127, (rnd(x, y) - 0.5) * 24)
  return hash2(x, y, seed) > 0.78 ? shade(r, g, b, (rnd(x, y) - 0.5) * 18) : base
}

const PAINTERS: Partial<Record<TileName, Painter>> = {
  stone: noiseTile(127, 127, 127, 26, 1),
  dirt: noiseTile(134, 96, 67, 22, 2),
  grass_top: (x, y, rnd) => {
    const d = (rnd(x, y) - 0.5) * 34
    const edge = x === 0 || y === 0 ? -10 : 0
    return shade(106, 158, 63, d + edge)
  },
  grass_side: (x, y, rnd) => {
    const fringe = 3 + Math.floor(rnd(x, 99) * 2)
    if (y < fringe) return shade(106, 158, 63, (rnd(x, y) - 0.5) * 26)
    return shade(134, 96, 67, (rnd(x, y) - 0.5) * 22)
  },
  sand: noiseTile(219, 211, 160, 18, 4),
  water: (x, y, rnd) => {
    const wave = Math.sin((x + y * 0.6) * 0.9) * 8
    return shade(58, 108, 190, wave + (rnd(x, y) - 0.5) * 10, 168)
  },
  log_side: (x, y, rnd) => {
    const streak = Math.sin(x * 2.2) * 14
    return shade(107, 79, 42, streak + (rnd(x, y) - 0.5) * 12)
  },
  log_top: (x, y, rnd) => {
    const cx = x - 7.5
    const cy = y - 7.5
    const r = Math.sqrt(cx * cx + cy * cy)
    const ring = Math.sin(r * 2.6) * 16
    return shade(154, 120, 72, ring + (rnd(x, y) - 0.5) * 8)
  },
  leaves: (x, y, rnd) => {
    const r = rnd(x, y)
    if (r < 0.16) return [0, 0, 0, 0]
    return shade(74, 122, 42, (r - 0.5) * 46, 255)
  },
  planks: (x, y, rnd) => {
    const line = y % 4 === 0 ? -34 : y % 4 === 3 ? -12 : 0
    const seam = x === 0 ? -20 : 0
    return shade(163, 130, 79, line + seam + (rnd(x, y) - 0.5) * 12)
  },
  glass: (x, y) => {
    const border = x === 0 || y === 0 || x === 15 || y === 15
    if (border) return [200, 226, 234, 200]
    if ((x === 2 && y === 2) || (x === 3 && y === 3) || (x === 2 && y === 3)) return [255, 255, 255, 90]
    return [210, 235, 245, 34]
  },
  cobblestone: (x, y, rnd) => {
    const cell = hash2(Math.floor(x / 4), Math.floor(y / 4), 7)
    const d = (cell - 0.5) * 46 + (rnd(x, y) - 0.5) * 14
    return shade(122, 122, 122, d)
  },
  bedrock: (x, y, rnd) => {
    const d = (rnd(x, y) - 0.5) * 60
    return shade(70, 70, 74, d)
  },
  gravel: (x, y, rnd) => {
    const r = rnd(x, y)
    if (r > 0.7) return shade(126, 118, 110, (r - 0.7) * 60)
    return shade(150, 143, 135, (r - 0.5) * 44)
  },
  coal_ore: (x, y, rnd) => {
    const base = shade(127, 127, 127, (rnd(x, y) - 0.5) * 24)
    const ore = hash2(x, y, 21) > 0.78
    return ore ? shade(38, 38, 40, (rnd(x, y) - 0.5) * 16) : base
  },
  iron_ore: (x, y, rnd) => {
    const base = shade(127, 127, 127, (rnd(x, y) - 0.5) * 24)
    const ore = hash2(x, y, 33) > 0.78
    return ore ? shade(206, 168, 132, (rnd(x, y) - 0.5) * 18) : base
  },
  snow: noiseTile(240, 246, 250, 12, 9),
  deepslate: noiseTile(80, 80, 84, 22, 11),
  tuff: noiseTile(108, 109, 104, 26, 12),
  diorite: noiseTile(190, 190, 192, 30, 13),
  andesite: noiseTile(136, 136, 138, 26, 14),
  granite: noiseTile(154, 106, 90, 26, 15),
  copper_ore: oreTile(196, 116, 78, 41),
  lava: (x, y, rnd) => {
    const wave = Math.sin(x * 0.8 + y * 1.1) * 16
    return shade(214, 96, 22, wave + (rnd(x, y) - 0.5) * 18)
  },
  sandstone: (x, y, rnd) => {
    const band = y % 5 === 0 ? -18 : y % 5 === 4 ? -8 : 0
    return shade(216, 202, 152, band + (rnd(x, y) - 0.5) * 14)
  },
  clay: noiseTile(158, 164, 176, 14, 16),
  mossy_cobblestone: (x, y, rnd) => {
    const cell = hash2(Math.floor(x / 4), Math.floor(y / 4), 7)
    const d = (cell - 0.5) * 46 + (rnd(x, y) - 0.5) * 14
    if (hash2(x, y, 71) > 0.72) return shade(84, 122, 62, d * 0.6)
    return shade(122, 122, 122, d)
  },
  stone_bricks: (x, y, rnd) => {
    const row = Math.floor(y / 8)
    const seamY = y % 8 === 0 ? -30 : 0
    const seamX = (x + row * 8) % 16 === 0 ? -24 : 0
    return shade(124, 124, 126, seamY + seamX + (rnd(x, y) - 0.5) * 14)
  },
  ice: (x, y, rnd) => {
    const streak = Math.sin((x + y) * 0.7) * 14
    return shade(150, 196, 240, streak + (rnd(x, y) - 0.5) * 10, 200)
  },
  obsidian: noiseTile(24, 20, 38, 18, 17),
  gold_ore: oreTile(238, 200, 74, 53),
  diamond_ore: oreTile(96, 226, 220, 61),
  lapis_ore: oreTile(48, 86, 200, 67),
  redstone_ore: oreTile(214, 44, 34, 71),
  emerald_ore: oreTile(44, 208, 96, 73),
  bricks: (x, y, rnd) => {
    const row = Math.floor(y / 4)
    const seamY = y % 4 === 0 ? -26 : 0
    const seamX = (x + (row % 2) * 4) % 8 === 0 ? -22 : 0
    return shade(150, 82, 68, seamY + seamX + (rnd(x, y) - 0.5) * 14)
  },
  bookshelf: (x, y, rnd) => {
    const spine = Math.floor(x / 3)
    if (y < 2 || y > 13) return shade(163, 130, 79, y % 4 === 0 ? -26 : (rnd(x, y) - 0.5) * 12)
    const hue = hash2(spine, 0, 91)
    if (hue > 0.66) return shade(150, 70, 58, (rnd(x, y) - 0.5) * 22)
    if (hue > 0.33) return shade(70, 108, 150, (rnd(x, y) - 0.5) * 22)
    return shade(88, 120, 74, (rnd(x, y) - 0.5) * 22)
  },
  crafting_table_top: (x, y, rnd) => {
    const grid = x === 0 || y === 0 || x === 15 || y === 15 || x % 5 === 0 || y % 5 === 0
    return shade(166, 122, 76, grid ? -34 : (rnd(x, y) - 0.5) * 12)
  },
  crafting_table_side: (x, y, rnd) => {
    if (y < 3) return shade(150, 108, 68, (rnd(x, y) - 0.5) * 14)
    const tool = (x === 4 && y > 4 && y < 12) || (x === 11 && y > 6 && y < 11) ? -36 : 0
    return shade(168, 132, 84, tool + (rnd(x, y) - 0.5) * 12)
  },
  furnace_top: (x, y, rnd) => {
    const border = x === 0 || y === 0 || x === 15 || y === 15
    return shade(134, 134, 134, border ? -30 : (rnd(x, y) - 0.5) * 16)
  },
  furnace_side: (x, y, rnd) => {
    const border = x === 0 || y === 0 || x === 15 || y === 15
    if (x >= 3 && x <= 12 && y >= 8 && y <= 13) return shade(42, 42, 44, (rnd(x, y) - 0.5) * 10)
    return shade(134, 134, 134, border ? -26 : (rnd(x, y) - 0.5) * 16)
  },
  smooth_stone: (x, y, rnd) => {
    const border = x === 0 || y === 0 || x === 15 || y === 15
    return shade(160, 160, 162, border ? -14 : (rnd(x, y) - 0.5) * 8)
  },
  cracked_stone_bricks: (x, y, rnd) => {
    const row = Math.floor(y / 8)
    const seamY = y % 8 === 0 ? -30 : 0
    const seamX = (x + row * 8) % 16 === 0 ? -24 : 0
    const crack = hash2(x, y, 83) > 0.86 ? -26 : 0
    return shade(122, 122, 124, seamY + seamX + crack + (rnd(x, y) - 0.5) * 14)
  },
  chiseled_stone_bricks: (x, y, rnd) => {
    const border = x === 0 || y === 0 || x === 15 || y === 15
    const inner = x >= 4 && x <= 11 && y >= 4 && y <= 11 && (x === 4 || x === 11 || y === 4 || y === 11)
    return shade(122, 122, 124, border ? -30 : inner ? -22 : (rnd(x, y) - 0.5) * 12)
  },
  coarse_dirt: (x, y, rnd) => {
    const pebble = hash2(x, y, 87) > 0.82
    return shade(120, 86, 60, (pebble ? -26 : 0) + (rnd(x, y) - 0.5) * 34)
  },
  glowstone: (x, y, rnd) => {
    const bright = hash2(Math.floor(x / 2), Math.floor(y / 2), 89) > 0.55
    return shade(bright ? 246 : 176, bright ? 214 : 136, bright ? 126 : 64, (rnd(x, y) - 0.5) * 24)
  },
  netherrack: noiseTile(112, 50, 50, 30, 93),
  blackstone: noiseTile(46, 42, 48, 20, 95),
  calcite: (x, y, rnd) => {
    const streak = Math.sin(x * 0.8 + y * 0.4) * 10
    return shade(206, 206, 200, streak + (rnd(x, y) - 0.5) * 14)
  },
  white_wool: (x, y, rnd) => {
    const weave = ((x + y) % 2 === 0 ? 6 : -6) + (rnd(x, y) - 0.5) * 12
    return shade(234, 234, 232, weave)
  },
}

/** 扩充瓦片（官方 atlas.png 加载前的程序化回退）：按瓦片名取主色 + 噪声 */
const TILE_TINTS: Array<[RegExp, [number, number, number]]> = [
  [/^black_wool$/, [28, 28, 32]], [/^blue_wool$/, [52, 62, 160]], [/^brown_wool$/, [114, 74, 44]],
  [/^cyan_wool$/, [22, 140, 150]], [/^gray_wool$/, [66, 68, 72]], [/^green_wool$/, [84, 110, 28]],
  [/^light_blue_wool$/, [116, 168, 210]], [/^light_gray_wool$/, [150, 152, 152]], [/^lime_wool$/, [124, 190, 40]],
  [/^magenta_wool$/, [186, 72, 186]], [/^orange_wool$/, [224, 128, 32]], [/^pink_wool$/, [232, 146, 170]],
  [/^purple_wool$/, [128, 52, 168]], [/^red_wool$/, [168, 42, 38]], [/^yellow_wool$/, [232, 204, 56]],
  [/^white_wool$/, [234, 234, 232]],
  [/cherry_(planks|log)/, [214, 164, 152]], [/cherry_leaves/, [232, 168, 196]],
  [/spruce_(planks|log)/, [112, 84, 52]], [/spruce_leaves/, [66, 100, 62]],
  [/birch_(planks|log)/, [196, 180, 122]], [/birch_leaves/, [104, 140, 66]],
  [/jungle_(planks|log)/, [160, 116, 78]], [/jungle_leaves/, [74, 128, 42]],
  [/acacia_(planks|log)/, [168, 92, 50]], [/acacia_leaves/, [122, 148, 56]],
  [/dark_oak_(planks|log)/, [78, 52, 28]], [/dark_oak_leaves/, [62, 98, 38]],
  [/leaves/, [86, 128, 46]],
  [/red_sandstone/, [182, 102, 68]], [/red_sand$/, [190, 108, 62]],
  [/soul_sand/, [84, 66, 54]], [/soul_soil/, [78, 62, 50]],
  [/nether_brick|red_nether_brick/, [66, 30, 34]], [/nether_wart_block/, [126, 22, 24]],
  [/basalt/, [84, 86, 92]], [/end_stone/, [220, 224, 168]], [/purpur/, [172, 132, 172]],
  [/prismarine/, [98, 152, 146]], [/sea_lantern/, [172, 206, 196]], [/quartz/, [236, 230, 222]],
  [/amethyst/, [132, 92, 186]], [/terracotta/, [152, 96, 74]], [/packed_ice/, [142, 182, 238]],
  [/blue_ice/, [116, 168, 236]], [/mud/, [96, 78, 62]], [/moss_block/, [86, 124, 46]],
  [/dripstone/, [134, 108, 96]], [/hay_block/, [198, 164, 52]], [/pumpkin/, [216, 128, 28]],
  [/melon/, [126, 168, 44]], [/bone_block/, [228, 224, 200]], [/barrel/, [124, 92, 56]],
  [/smoker/, [104, 104, 104]], [/blast_furnace/, [96, 96, 100]], [/crying_obsidian/, [54, 24, 92]],
  [/short_grass|tall_grass|fern|seagrass/, [96, 150, 58]], [/dead_bush/, [140, 106, 62]],
  [/dandelion|sunflower/, [238, 208, 42]], [/poppy|rose_bush|tulip|wither_rose/, [204, 46, 40]],
  [/orchid|allium|bluet|cornflower|lily_of_the_valley|peony|lilac|pink_petals/, [148, 116, 204]],
  [/torchflower/, [232, 152, 44]], [/vine|bamboo|sugar_cane|cactus/, [104, 152, 60]],
  [/mushroom|fungus/, [164, 124, 92]], [/torch/, [232, 196, 84]],
]

function genericPainter(name: string): Painter {
  let rgb: [number, number, number] = [140, 140, 140]
  for (const [re, c] of TILE_TINTS) if (re.test(name)) { rgb = c; break }
  const amp = /wool|leaves|grass|fern|flower|tulip|poppy|bush/.test(name) ? 18 : 12
  return (x, y, rnd) => shade(rgb[0], rgb[1], rgb[2], (rnd(x, y) - 0.5) * amp)
}

/** 生成图集像素数据（RGBA），纯函数便于单测 */
export function buildAtlasPixels(): Uint8ClampedArray {
  const W = ATLAS_COLS * ATLAS_TILE_PX
  const H = ATLAS_ROWS * ATLAS_TILE_PX
  const out = new Uint8ClampedArray(W * H * 4)
  TILE_NAMES.forEach((name, i) => {
    const painter = PAINTERS[name] ?? genericPainter(name)
    const col = i % ATLAS_COLS
    const row = Math.floor(i / ATLAS_COLS)
    const rnd = (x: number, y: number) => hash2(x, y, i * 31 + 5)
    for (let y = 0; y < ATLAS_TILE_PX; y++) {
      for (let x = 0; x < ATLAS_TILE_PX; x++) {
        const [r, g, b, a] = painter(x, y, rnd)
        const px = (row * ATLAS_TILE_PX + y) * W + (col * ATLAS_TILE_PX + x)
        out[px * 4] = r
        out[px * 4 + 1] = g
        out[px * 4 + 2] = b
        out[px * 4 + 3] = a
      }
    }
  })
  return out
}

/** 创建 three 纹理：最近邻、无 mipmap，保持像素风 */
export function createAtlasTexture(): THREE.Texture {
  const W = ATLAS_COLS * ATLAS_TILE_PX
  const H = ATLAS_ROWS * ATLAS_TILE_PX
  const tex = new THREE.DataTexture(buildAtlasPixels(), W, H, THREE.RGBAFormat)
  tex.magFilter = THREE.NearestFilter
  tex.minFilter = THREE.NearestFilter
  tex.generateMipmaps = false
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

/** 官方原版贴图图集地址（Vite 会把 public/ 原样复制到 dist/，base 为相对路径） */
export const PACK_ATLAS_URL = './textures/atlas.png'

/**
 * 加载打包好的官方原版方块贴图图集。
 * 与 DataTexture 保持同一约定：flipY=false（图片第 0 行对应 v=0，见 uv.ts）、
 * 最近邻、无 mipmap、sRGB。加载失败返回 null，调用方保留程序化图集。
 */
export function loadAtlasTexture(url: string = PACK_ATLAS_URL): Promise<THREE.Texture | null> {
  return new Promise((resolve) => {
    new THREE.TextureLoader().load(
      url,
      (tex) => {
        tex.flipY = false
        tex.magFilter = THREE.NearestFilter
        tex.minFilter = THREE.NearestFilter
        tex.generateMipmaps = false
        tex.wrapS = THREE.ClampToEdgeWrapping
        tex.wrapT = THREE.ClampToEdgeWrapping
        tex.colorSpace = THREE.SRGBColorSpace
        tex.needsUpdate = true
        resolve(tex)
      },
      undefined,
      () => resolve(null),
    )
  })
}

// 裂纹贴图常量单独放 crackMeta.ts（无 three 依赖，单测可直接引用）
export { CRACK_TEXTURE_URL, CRACK_STAGES } from './crackMeta'
import { CRACK_TEXTURE_URL, CRACK_STAGES } from './crackMeta'

/**
 * 异步加载挖掘裂纹贴图。
 * repeat.x = 1/CRACK_STAGES 让整张 10 格贴图摊成「一格 = u∈[0,1]」，
 * 调用方只需设置 offset.x = stage / CRACK_STAGES 即可切到第 stage 格。
 * 加载失败返回 null（调用方静默不显示裂纹，绝不伪造）。
 */
export function createCrackTexture(url: string = CRACK_TEXTURE_URL): Promise<THREE.Texture | null> {
  return new Promise((resolve) => {
    new THREE.TextureLoader().load(
      url,
      (tex) => {
        tex.flipY = false
        tex.magFilter = THREE.NearestFilter
        tex.minFilter = THREE.NearestFilter
        tex.generateMipmaps = false
        tex.wrapS = THREE.ClampToEdgeWrapping
        tex.wrapT = THREE.ClampToEdgeWrapping
        tex.colorSpace = THREE.SRGBColorSpace
        tex.repeat.set(1 / CRACK_STAGES, 1)
        tex.needsUpdate = true
        resolve(tex)
      },
      undefined,
      () => resolve(null),
    )
  })
}

/** 供 HUD 用的 dataURL 图集（CSS background-position 取单格） */
export function atlasDataURL(): string {
  const W = ATLAS_COLS * ATLAS_TILE_PX
  const H = ATLAS_ROWS * ATLAS_TILE_PX
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  const img = ctx.createImageData(W, H)
  img.data.set(buildAtlasPixels())
  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL('image/png')
}
