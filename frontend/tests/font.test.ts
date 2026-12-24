// 内置像素字体单测：校验 woff2 文件有效、许可文本齐全、样式里声明了 @font-face 并优先使用。
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const FONT_DIR = resolve(__dirname, '../src/assets/fonts')
const FONT = readFileSync(resolve(FONT_DIR, 'monocraft.woff2'))
const OFL = readFileSync(resolve(FONT_DIR, 'OFL.txt'), 'utf8')
const CSS = readFileSync(resolve(__dirname, '../src/style.css'), 'utf8')

describe('内置像素字体（Monocraft, SIL OFL 1.1）', () => {
  it('woff2 文件有效且体积合理（仅拉丁/符号子集）', () => {
    // WOFF2 魔数 "wOF2"
    expect(FONT.subarray(0, 4).toString('ascii')).toBe('wOF2')
    expect(FONT.length).toBeGreaterThan(2000)
    expect(FONT.length).toBeLessThan(64 * 1024)
  })

  it('附带 SIL OFL 1.1 许可文本', () => {
    expect(OFL).toContain('SIL OPEN FONT LICENSE')
    expect(OFL).toContain('Monocraft')
  })

  it('style.css 声明 @font-face 并把 Monocraft 放在像素字体栈首位', () => {
    expect(CSS).toMatch(/@font-face\s*{[^}]*font-family:\s*'Monocraft'/s)
    expect(CSS).toMatch(/url\('\.\/assets\/fonts\/monocraft\.woff2'\)/)
    expect(CSS).toMatch(/--font-pixel:\s*'Monocraft'/)
  })
})
