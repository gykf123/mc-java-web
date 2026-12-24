// 官方默认皮肤 UV 映射单测
import { describe, expect, it } from 'vitest'
import { BOX_FACE_ORDER, SKIN_SIZE, STEVE_UV, faceToUv, normalizeSkinUrl } from '../src/render/skin'

describe('官方 Steve 皮肤 UV', () => {
  it('所有面都在 64x64 范围内且不越界', () => {
    for (const part of Object.keys(STEVE_UV) as (keyof typeof STEVE_UV)[]) {
      for (const face of BOX_FACE_ORDER) {
        const r = STEVE_UV[part][face]
        expect(r.w).toBeGreaterThan(0)
        expect(r.h).toBeGreaterThan(0)
        expect(r.x).toBeGreaterThanOrEqual(0)
        expect(r.y).toBeGreaterThanOrEqual(0)
        expect(r.x + r.w).toBeLessThanOrEqual(SKIN_SIZE)
        expect(r.y + r.h).toBeLessThanOrEqual(SKIN_SIZE)
      }
    }
  })

  it('头/身/四肢的尺寸比例符合原版（8/8/4 像素宽）', () => {
    expect(STEVE_UV.head.front.w).toBe(8)
    expect(STEVE_UV.head.front.h).toBe(8)
    expect(STEVE_UV.body.front.w).toBe(8)
    expect(STEVE_UV.body.front.h).toBe(12)
    expect(STEVE_UV.arm.front.w).toBe(4)
    expect(STEVE_UV.arm.front.h).toBe(12)
    expect(STEVE_UV.leg.front.w).toBe(4)
    expect(STEVE_UV.leg.front.h).toBe(12)
  })

  it('UV 换算结果在 [0,1] 区间内', () => {
    for (const part of Object.keys(STEVE_UV) as (keyof typeof STEVE_UV)[]) {
      for (const face of BOX_FACE_ORDER) {
        const uv = faceToUv(STEVE_UV[part][face])
        for (const v of [uv.offsetX, uv.offsetY, uv.repeatX, uv.repeatY]) {
          expect(v).toBeGreaterThanOrEqual(0)
          expect(v).toBeLessThanOrEqual(1)
        }
        expect(uv.offsetX + uv.repeatX).toBeLessThanOrEqual(1.0001)
        expect(uv.offsetY + uv.repeatY).toBeLessThanOrEqual(1.0001)
      }
    }
  })
})

describe('normalizeSkinUrl', () => {
  it('http 升级为 https，https 原样保留', () => {
    expect(normalizeSkinUrl('http://textures.minecraft.net/texture/abc')).toBe('https://textures.minecraft.net/texture/abc')
    expect(normalizeSkinUrl('https://textures.minecraft.net/texture/abc')).toBe('https://textures.minecraft.net/texture/abc')
  })

  it('非法协议 / 空值 / 含空白一律丢弃', () => {
    expect(normalizeSkinUrl(undefined)).toBeUndefined()
    expect(normalizeSkinUrl('')).toBeUndefined()
    expect(normalizeSkinUrl('javascript:alert(1)')).toBeUndefined()
    expect(normalizeSkinUrl('data:image/png;base64,xxx')).toBeUndefined()
    expect(normalizeSkinUrl('ftp://example.com/a.png')).toBeUndefined()
    expect(normalizeSkinUrl('https://a b/c')).toBeUndefined()
  })
})
