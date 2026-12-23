// 第一人称手臂与手持方块：几何体构建 + 纯逻辑动画（不依赖 DOM，可单测）。
// 渲染接入在 renderer.ts（独立 handScene，清深度后叠加渲染，避免手臂穿墙）。
import * as THREE from 'three'
import { tileUV } from '../textures/uv'
import type { TileName } from '../world/blocks'

export interface BlockTiles {
  top: TileName
  side: TileName
  bottom: TileName
}

/** BoxGeometry 的面顺序：+X, -X, +Y, -Y, +Z, -Z，每面 4 个顶点 */
const FACE_ORDER: readonly ('side' | 'top' | 'bottom')[] = ['side', 'side', 'top', 'bottom', 'side', 'side']

/**
 * 构建一个立方体，六个面分别映射到图集中对应瓦片的 UV。
 * 用于第一人称手持方块（以及后续可能的掉落物/展示框）。
 */
export function buildBlockGeometry(size: number, tiles: BlockTiles): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(size, size, size)
  const uv = g.getAttribute('uv') as THREE.BufferAttribute
  for (let f = 0; f < 6; f++) {
    const [u0, v0, u1, v1] = tileUV(tiles[FACE_ORDER[f]])
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i
      // BoxGeometry 每面 UV 为 (0,1) (1,1) (0,0) (1,0)
      const u = uv.getX(idx)
      const v = uv.getY(idx)
      uv.setXY(idx, u > 0.5 ? u1 : u0, v > 0.5 ? v1 : v0)
    }
  }
  uv.needsUpdate = true
  return g
}

/** 一帧的手臂/视角晃动输出（单位：格 / 弧度） */
export interface HandPose {
  /** 视角水平晃动偏移（沿相机右方向） */
  bobX: number
  /** 视角垂直晃动偏移（沿相机上方向） */
  bobY: number
  /** 视角滚转（弧度） */
  roll: number
  /** 挥动进度 0..1；1 表示静止 */
  swing: number
}

/** 挥动一次（手臂/方块）的时长，秒。原版约 0.25s */
export const SWING_DURATION = 0.25

/**
 * 手臂动画状态机：挥动进度 + 走路晃动。
 * 纯逻辑，不持有 three 对象，便于单元测试。
 */
export class HandAnimator {
  private swingT = 1
  private bobPhase = 0
  private bobAmount = 0

  /** 触发一次挥动（挖掘/放置/攻击） */
  swing(): void {
    this.swingT = 0
  }

  get isSwinging(): boolean {
    return this.swingT < 1
  }

  /** 当前走路晃动幅度 0..1（诊断/测试用） */
  get bobStrength(): number {
    return this.bobAmount
  }

  /**
   * 推进动画。
   * @param dt 帧间隔（秒）
   * @param speed 水平移动速度（m/s）
   * @param onGround 是否着地
   * @param sneaking 是否潜行（潜行时不晃）
   * @param _breaking 是否正在挖掘（持续挥动，预留）
   */
  update(dt: number, speed: number, onGround: boolean, sneaking: boolean, _breaking: boolean): HandPose {
    if (this.swingT < 1) {
      this.swingT = Math.min(1, this.swingT + dt / SWING_DURATION)
    }
    // 走路晃动：速度越快幅度越大；空中/潜行不晃
    const target = onGround && !sneaking ? Math.min(1, speed / 4.317) : 0
    this.bobAmount += (target - this.bobAmount) * Math.min(1, dt * 8)
    if (this.bobAmount > 0.001) {
      // 步频随速度提高：行走约 6 rad/s，疾跑更快
      this.bobPhase += dt * (6 + speed * 1.6)
    }
    const amp = this.bobAmount
    return {
      bobX: Math.cos(this.bobPhase) * 0.035 * amp,
      bobY: Math.abs(Math.sin(this.bobPhase)) * 0.05 * amp,
      roll: Math.cos(this.bobPhase) * 0.012 * amp,
      swing: this.swingT,
    }
  }
}

/** 挥动曲线：0→1→0 的正弦包络，用于手臂/方块位移 */
export function swingCurve(swing: number): number {
  if (swing >= 1) return 0
  return Math.sin(swing * Math.PI)
}
