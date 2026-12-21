// 网格重建队列单测：去重合并、时间预算分批、clear 丢弃待办。
import { describe, expect, it } from 'vitest'
import { MeshQueue } from '../src/render/meshQueue'

/** 手动驱动的调度器：记录待执行回调，由测试决定何时跑 */
function manualScheduler() {
  const tasks: Array<() => void> = []
  return {
    schedule: (fn: () => void) => {
      tasks.push(fn)
    },
    runNext: () => {
      const fn = tasks.shift()
      fn?.()
    },
    get pending() {
      return tasks.length
    },
  }
}

describe('MeshQueue', () => {
  it('同一区块重复入队只重建一次', () => {
    const s = manualScheduler()
    const seen: string[] = []
    const q = new MeshQueue({ run: (cx, cz) => seen.push(`${cx},${cz}`), schedule: s.schedule })
    q.push(0, 0)
    q.push(0, 0)
    q.push(0, 0)
    expect(q.size).toBe(1)
    s.runNext()
    expect(seen).toEqual(['0,0'])
  })

  it('只调度一次 flush，即使多次入队', () => {
    const s = manualScheduler()
    const q = new MeshQueue({ run: () => {}, schedule: s.schedule })
    q.push(0, 0)
    q.push(1, 0)
    q.push(-1, 0)
    expect(s.pending).toBe(1)
    s.runNext()
    expect(s.pending).toBe(0)
  })

  it('初始 49 区块 × 5 邻接请求去重后只重建 77 次', () => {
    const s = manualScheduler()
    const seen = new Set<string>()
    const q = new MeshQueue({ run: (cx, cz) => seen.add(`${cx},${cz}`), schedule: s.schedule, budgetMs: 1e9 })
    for (let cx = -3; cx <= 3; cx++) {
      for (let cz = -3; cz <= 3; cz++) {
        q.push(cx, cz)
        q.push(cx + 1, cz)
        q.push(cx - 1, cz)
        q.push(cx, cz + 1)
        q.push(cx, cz - 1)
      }
    }
    s.runNext()
    // 7x7 区块 + 四边邻接 = 9x9 去掉 4 个角 = 77 个不同区块，远少于 245 次请求
    expect(seen.size).toBe(77)
  })

  it('超出时间预算时剩余任务留到下一轮', () => {
    const s = manualScheduler()
    let clock = 0
    const seen: string[] = []
    const q = new MeshQueue({
      run: (cx, cz) => {
        seen.push(`${cx},${cz}`)
        clock += 5 // 每个区块耗时 5ms
      },
      schedule: s.schedule,
      now: () => clock,
      budgetMs: 8,
    })
    q.push(0, 0)
    q.push(1, 0)
    q.push(2, 0)
    q.push(3, 0)
    s.runNext()
    // 5ms 后未超预算 → 跑第二个（10ms ≥ 8ms）→ 停
    expect(seen).toEqual(['0,0', '1,0'])
    expect(q.size).toBe(2)
    expect(s.pending).toBe(1)
    s.runNext()
    expect(seen).toEqual(['0,0', '1,0', '2,0', '3,0'])
    expect(q.size).toBe(0)
  })

  it('clear 丢弃待办任务', () => {
    const s = manualScheduler()
    const seen: string[] = []
    const q = new MeshQueue({ run: (cx, cz) => seen.push(`${cx},${cz}`), schedule: s.schedule })
    q.push(0, 0)
    q.push(1, 1)
    q.clear()
    expect(q.size).toBe(0)
    s.runNext()
    expect(seen).toEqual([])
  })

  it('负坐标正确解析', () => {
    const s = manualScheduler()
    const seen: string[] = []
    const q = new MeshQueue({ run: (cx, cz) => seen.push(`${cx},${cz}`), schedule: s.schedule })
    q.push(-12, -34)
    s.runNext()
    expect(seen).toEqual(['-12,-34'])
  })
})
