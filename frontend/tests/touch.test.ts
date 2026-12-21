// 触屏输入纯函数单测：摇杆向量映射与手势判定（不依赖 DOM）。
import { describe, expect, it } from 'vitest'
import {
  classifyGesture,
  stickVector,
  LONG_PRESS_MS,
  STICK_RADIUS,
  TAP_MAX_MOVE_PX,
  TAP_MAX_MS,
} from '../src/input/touch'

describe('stickVector（摇杆 → 移动向量）', () => {
  it('中心无输入', () => {
    expect(stickVector(0, 0)).toEqual({ fwd: 0, strafe: 0, mag: 0 })
  })

  it('死区内无输入', () => {
    const v = stickVector(0, -STICK_RADIUS * 0.1)
    expect(v.mag).toBe(0)
    expect(v.fwd).toBe(0)
    expect(v.strafe).toBe(0)
  })

  it('向上推（屏幕 dy<0）= 前进', () => {
    const v = stickVector(0, -STICK_RADIUS)
    expect(v.fwd).toBeCloseTo(1, 6)
    expect(v.strafe).toBeCloseTo(0, 6)
    expect(v.mag).toBeCloseTo(1, 6)
  })

  it('向下推 = 后退', () => {
    const v = stickVector(0, STICK_RADIUS)
    expect(v.fwd).toBeCloseTo(-1, 6)
  })

  it('向右推 = 右移', () => {
    const v = stickVector(STICK_RADIUS, 0)
    expect(v.strafe).toBeCloseTo(1, 6)
    expect(v.fwd).toBeCloseTo(0, 6)
  })

  it('超出半径被限制为满幅', () => {
    const v = stickVector(0, -STICK_RADIUS * 3)
    expect(v.mag).toBeCloseTo(1, 6)
    expect(v.fwd).toBeCloseTo(1, 6)
  })

  it('半推 = 半速（死区外线性重映射）', () => {
    const v = stickVector(0, -STICK_RADIUS * 0.5)
    expect(v.mag).toBeCloseTo((0.5 - 0.15) / 0.85, 6)
    expect(v.fwd).toBeCloseTo((0.5 - 0.15) / 0.85, 6)
  })

  it('斜向推：幅度为 1，分量归一化', () => {
    const v = stickVector(STICK_RADIUS, -STICK_RADIUS)
    expect(v.mag).toBeCloseTo(1, 6)
    expect(Math.hypot(v.fwd, v.strafe)).toBeCloseTo(1, 6)
    expect(v.fwd).toBeCloseTo(Math.SQRT1_2, 6)
    expect(v.strafe).toBeCloseTo(Math.SQRT1_2, 6)
  })
})

describe('classifyGesture（点按 / 长按 / 拖动）', () => {
  it('短按且未移动 = tap（挖掘）', () => {
    expect(classifyGesture(100, 0)).toBe('tap')
    expect(classifyGesture(TAP_MAX_MS, TAP_MAX_MOVE_PX)).toBe('tap')
  })

  it('长按未移动 = long（放置）', () => {
    expect(classifyGesture(LONG_PRESS_MS, 0)).toBe('long')
    expect(classifyGesture(1000, 3)).toBe('long')
  })

  it('位移超阈值 = drag（转视角，不触发方块操作）', () => {
    expect(classifyGesture(50, TAP_MAX_MOVE_PX + 1)).toBe('drag')
    expect(classifyGesture(1000, 200)).toBe('drag')
  })

  it('介于短按与长按之间且未移动 = none（不触发，避免误操作）', () => {
    expect(classifyGesture((TAP_MAX_MS + LONG_PRESS_MS) / 2, 0)).toBe('none')
  })
})
