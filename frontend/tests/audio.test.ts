// 音效映射纯逻辑单测：材质分类、候选文件、变体选择与脚步节流
import { describe, expect, it } from 'vitest'
import { pickVariant, soundFiles, soundMaterial, DEFAULT_VOLUME } from '../src/render/audio'

describe('音效映射 audio', () => {
  it('方块材质分类对齐原版 sounds.json', () => {
    expect(soundMaterial(1)).toBe('stone')       // stone
    expect(soundMaterial(3)).toBe('grass')       // grass
    expect(soundMaterial(2)).toBe('grass')       // dirt
    expect(soundMaterial(4)).toBe('sand')        // sand
    expect(soundMaterial(6)).toBe('wood')        // log
    expect(soundMaterial(9)).toBe('glass')       // glass
    expect(soundMaterial(12)).toBe('gravel')     // gravel
    expect(soundMaterial(15)).toBe('snow')       // snow
    expect(soundMaterial(99)).toBe('stone')      // 未知兜底
  })

  it('step/break/place 生成 2 个变体，单文件类别返回 1 个', () => {
    expect(soundFiles('step', 'grass')).toEqual(['step_grass1.ogg', 'step_grass2.ogg'])
    expect(soundFiles('break', 'stone')).toEqual(['break_stone1.ogg', 'break_stone2.ogg'])
    expect(soundFiles('place', 'wood')).toEqual(['place_wood1.ogg', 'place_wood2.ogg'])
    expect(soundFiles('step', 'glass')).toEqual(['step_stone1.ogg', 'step_stone2.ogg'])
    expect(soundFiles('splash')).toEqual(['splash.ogg'])
    expect(soundFiles('hurt')).toEqual(['hurt.ogg'])
    expect(soundFiles('click')).toEqual(['click.ogg'])
  })

  it('变体选择与音高扰动落在合法区间', () => {
    const files = ['a.ogg', 'b.ogg']
    expect(pickVariant(files, () => 0).file).toBe('a.ogg')
    expect(pickVariant(files, () => 0.99).file).toBe('b.ogg')
    const v = pickVariant(files, () => 0.5)
    expect(v.rate).toBeGreaterThanOrEqual(0.94)
    expect(v.rate).toBeLessThanOrEqual(1.06)
  })

  it('默认音量合理', () => {
    expect(DEFAULT_VOLUME).toBeGreaterThan(0)
    expect(DEFAULT_VOLUME).toBeLessThanOrEqual(1)
  })
})
