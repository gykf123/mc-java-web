// Minecraft Java 官方默认皮肤（Steve）64x64 标准布局的第一层 UV 区域（单位：像素）。
// 供 renderer 把 6 个面切成独立子纹理贴到盒子人各部位；纯数据模块，便于单测校验不越界。
// 布局参考官方客户端 assets/minecraft/textures/entity/player/wide/steve.png。

export type SkinPart = 'head' | 'body' | 'arm' | 'leg'
export type SkinFace = 'left' | 'right' | 'top' | 'bottom' | 'front' | 'back'

export interface FaceRect {
  x: number
  y: number
  w: number
  h: number
}

/** 皮肤贴图边长（像素） */
export const SKIN_SIZE = 64

/** 每个部位 6 个面在 64x64 皮肤图上的矩形区域（按 BoxGeometry 材质顺序排列） */
export const STEVE_UV: Record<SkinPart, Record<SkinFace, FaceRect>> = {
  head: {
    top: { x: 8, y: 0, w: 8, h: 8 },
    bottom: { x: 16, y: 0, w: 8, h: 8 },
    right: { x: 0, y: 8, w: 8, h: 8 },
    front: { x: 8, y: 8, w: 8, h: 8 },
    left: { x: 16, y: 8, w: 8, h: 8 },
    back: { x: 24, y: 8, w: 8, h: 8 },
  },
  body: {
    top: { x: 20, y: 16, w: 8, h: 4 },
    bottom: { x: 28, y: 16, w: 8, h: 4 },
    right: { x: 16, y: 20, w: 4, h: 12 },
    front: { x: 20, y: 20, w: 8, h: 12 },
    left: { x: 28, y: 20, w: 4, h: 12 },
    back: { x: 32, y: 20, w: 8, h: 12 },
  },
  arm: {
    top: { x: 44, y: 16, w: 4, h: 4 },
    bottom: { x: 48, y: 16, w: 4, h: 4 },
    right: { x: 40, y: 20, w: 4, h: 12 },
    front: { x: 44, y: 20, w: 4, h: 12 },
    left: { x: 48, y: 20, w: 4, h: 12 },
    back: { x: 52, y: 20, w: 4, h: 12 },
  },
  leg: {
    top: { x: 4, y: 16, w: 4, h: 4 },
    bottom: { x: 8, y: 16, w: 4, h: 4 },
    right: { x: 0, y: 20, w: 4, h: 12 },
    front: { x: 4, y: 20, w: 4, h: 12 },
    left: { x: 8, y: 20, w: 4, h: 12 },
    back: { x: 12, y: 20, w: 4, h: 12 },
  },
}

/** BoxGeometry 的材质顺序：+x, -x, +y, -y, +z, -z；角色朝 +Z，因此 +x 是角色左侧 */
export const BOX_FACE_ORDER: SkinFace[] = ['left', 'right', 'top', 'bottom', 'front', 'back']

/** 面矩形转 Three.js 纹理 offset / repeat（约定 flipY=false：图像第 0 行对应 v=0） */
export function faceToUv(rect: FaceRect): { offsetX: number; offsetY: number; repeatX: number; repeatY: number } {
  return {
    offsetX: rect.x / SKIN_SIZE,
    offsetY: rect.y / SKIN_SIZE,
    repeatX: rect.w / SKIN_SIZE,
    repeatY: rect.h / SKIN_SIZE,
  }
}

/**
 * 规范化服务器下发的皮肤 URL：只接受 http/https，http 升级为 https（避免混合内容被拦），
 * 其他协议 / 空值一律丢弃（调用方回退默认皮肤）。
 */
export function normalizeSkinUrl(url?: string | null): string | undefined {
  if (!url) return undefined
  const u = url.trim()
  if (!/^https?:\/\/\S+$/i.test(u)) return undefined
  return u.replace(/^http:\/\//i, 'https://')
}
