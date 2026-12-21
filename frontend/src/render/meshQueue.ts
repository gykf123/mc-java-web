// 网格重建队列：把「区块到达 / 方块改动」触发的重建请求去重合并，并按时间预算分批执行。
// 背景：一个区块到达会连带 4 个邻区块重建，初始加载 49 区块 = 245 次网格化；
// 去重后每个区块只重建一次（49 次），iPad 上首屏卡顿显著下降。
// 纯逻辑，可在 Worker 与单测中运行。

export interface MeshQueueOptions {
  /** 处理单个区块的回调 */
  run: (cx: number, cz: number) => void
  /** 单次 flush 的时间预算（ms），超出后剩余任务留到下一轮 */
  budgetMs?: number
  /** 调度下一轮 flush（默认 setTimeout 0） */
  schedule?: (fn: () => void) => void
  /** 时钟（默认 performance.now） */
  now?: () => number
}

export class MeshQueue {
  private readonly pending = new Set<string>()
  private scheduled = false
  private readonly run: (cx: number, cz: number) => void
  private readonly budgetMs: number
  private readonly schedule: (fn: () => void) => void
  private readonly now: () => number

  constructor(opts: MeshQueueOptions) {
    this.run = opts.run
    this.budgetMs = opts.budgetMs ?? 8
    this.schedule = opts.schedule ?? ((fn) => setTimeout(fn, 0))
    this.now = opts.now ?? (() => performance.now())
  }

  /** 入队一个区块（重复入队自动去重）；首次入队时调度一次 flush */
  push(cx: number, cz: number): void {
    this.pending.add(`${cx},${cz}`)
    if (this.scheduled) return
    this.scheduled = true
    this.schedule(() => this.flush())
  }

  /** 执行队列：预算耗尽则把剩余任务留到下一轮 */
  flush(): void {
    this.scheduled = false
    const t0 = this.now()
    for (const k of this.pending) {
      this.pending.delete(k)
      const comma = k.indexOf(',')
      this.run(Number(k.slice(0, comma)), Number(k.slice(comma + 1)))
      if (this.now() - t0 >= this.budgetMs) break
    }
    if (this.pending.size > 0) {
      this.scheduled = true
      this.schedule(() => this.flush())
    }
  }

  get size(): number {
    return this.pending.size
  }

  clear(): void {
    this.pending.clear()
  }
}
