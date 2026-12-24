// 玩家皮肤 URL 解析单测
import { describe, expect, it } from 'vitest'
import { parseSkinUrl } from '../src/protocol/skin.js'

const b64 = (obj: unknown): string => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64')

describe('parseSkinUrl', () => {
  it('从 textures 属性解出皮肤 URL 并升级为 https', () => {
    const value = b64({ textures: { SKIN: { url: 'http://textures.minecraft.net/texture/abc123' } } })
    expect(parseSkinUrl([{ name: 'textures', value }])).toBe('https://textures.minecraft.net/texture/abc123')
  })

  it('保留已有 https 链接', () => {
    const value = b64({ textures: { SKIN: { url: 'https://textures.minecraft.net/texture/def456' } } })
    expect(parseSkinUrl([{ name: 'textures', value }])).toBe('https://textures.minecraft.net/texture/def456')
  })

  it('缺失属性 / 无 textures / 非法 base64 / 非 http 链接都返回 undefined', () => {
    expect(parseSkinUrl(undefined)).toBeUndefined()
    expect(parseSkinUrl([])).toBeUndefined()
    expect(parseSkinUrl([{ name: 'other', value: b64({ textures: { SKIN: { url: 'https://x' } } }) }])).toBeUndefined()
    expect(parseSkinUrl([{ name: 'textures', value: '!!!not-base64!!!' }])).toBeUndefined()
    expect(parseSkinUrl([{ name: 'textures', value: b64({ textures: {} }) }])).toBeUndefined()
    expect(parseSkinUrl([{ name: 'textures', value: b64({ textures: { SKIN: { url: 'javascript:alert(1)' } } }) }])).toBeUndefined()
  })

  it('忽略没有 SKIN 只有 CAPE 的属性', () => {
    const value = b64({ textures: { CAPE: { url: 'http://textures.minecraft.net/texture/cape' } } })
    expect(parseSkinUrl([{ name: 'textures', value }])).toBeUndefined()
  })
})
