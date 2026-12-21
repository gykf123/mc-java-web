// 网格化 Web Worker：持有已加载区块的体素数据，在后台线程做面剔除与几何合并，
// 主线程只负责上传 GPU。跨区块邻居从 Worker 侧缓存读取，保证接缝不产生多余面。
import { CHUNK_SIZE, WORLD_HEIGHT, AIR } from '../world/blocks'
import { decodeChunkPayload } from '../world/chunk'
import { meshChunk, type MeshBuffers } from './mesher'
import { MeshQueue } from './meshQueue'

export interface WorkerChunkIn {
  type: 'chunk'
  cx: number
  cz: number
  cols: string
}

export interface WorkerRemoveIn {
  type: 'remove'
  cx: number
  cz: number
}

/** 单方块改动：只重建受影响区块（含跨区块边界的邻区块） */
export interface WorkerSetIn {
  type: 'set'
  x: number
  y: number
  z: number
  id: number
}

/** 重连时清空缓存，避免旧世界残留 */
export interface WorkerClearIn {
  type: 'clear'
}

export type WorkerIn = WorkerChunkIn | WorkerRemoveIn | WorkerSetIn | WorkerClearIn

export interface WorkerMeshOut {
  type: 'mesh'
  cx: number
  cz: number
  opaque: MeshBuffers
  water: MeshBuffers
  opaqueFaces: number
  waterFaces: number
}

export interface WorkerErrorOut {
  type: 'error'
  cx: number
  cz: number
  message: string
}

export type WorkerOut = WorkerMeshOut | WorkerErrorOut

const chunks = new Map<string, Uint8Array>()
const key = (cx: number, cz: number): string => `${cx},${cz}`

function getBlock(wx: number, wy: number, wz: number): number {
  if (wy < 0 || wy >= WORLD_HEIGHT) return AIR
  const cx = Math.floor(wx / CHUNK_SIZE)
  const cz = Math.floor(wz / CHUNK_SIZE)
  const c = chunks.get(key(cx, cz))
  if (!c) return AIR
  const lx = wx - cx * CHUNK_SIZE
  const lz = wz - cz * CHUNK_SIZE
  return c[(wy * CHUNK_SIZE + lx) * CHUNK_SIZE + lz]
}

// 重建请求统一走队列：去重 + 每轮 8ms 时间预算，避免一次性网格化上百个区块卡住主线程回包
const queue = new MeshQueue({ run: emit, budgetMs: 8 })

function emit(cx: number, cz: number): void {
  if (!chunks.has(key(cx, cz))) return
  const data = meshChunk(cx, cz, getBlock)
  const out: WorkerMeshOut = { type: 'mesh', ...data }
  const transfer: ArrayBuffer[] = []
  for (const b of [out.opaque, out.water]) {
    transfer.push(b.positions.buffer as ArrayBuffer, b.normals.buffer as ArrayBuffer, b.uvs.buffer as ArrayBuffer, b.colors.buffer as ArrayBuffer, b.indices.buffer as ArrayBuffer)
  }
  self.postMessage(out, { transfer })
}

self.onmessage = (ev: MessageEvent<WorkerIn>) => {
  const msg = ev.data
  if (msg.type === 'remove') {
    chunks.delete(key(msg.cx, msg.cz))
    return
  }
  if (msg.type === 'clear') {
    chunks.clear()
    queue.clear()
    return
  }
  if (msg.type === 'set') {
    if (msg.y < 0 || msg.y >= WORLD_HEIGHT) return
    const cx = Math.floor(msg.x / CHUNK_SIZE)
    const cz = Math.floor(msg.z / CHUNK_SIZE)
    const c = chunks.get(key(cx, cz))
    if (!c) return
    const lx = msg.x - cx * CHUNK_SIZE
    const lz = msg.z - cz * CHUNK_SIZE
    c[(msg.y * CHUNK_SIZE + lx) * CHUNK_SIZE + lz] = msg.id
    queue.push(cx, cz)
    // 位于区块边界时，邻区块的接缝面剔除结果也会变化
    if (lx === 0) queue.push(cx - 1, cz)
    if (lx === CHUNK_SIZE - 1) queue.push(cx + 1, cz)
    if (lz === 0) queue.push(cx, cz - 1)
    if (lz === CHUNK_SIZE - 1) queue.push(cx, cz + 1)
    return
  }
  if (msg.type !== 'chunk') return
  const data = decodeChunkPayload(msg.cols)
  if (!data) {
    const err: WorkerErrorOut = { type: 'error', cx: msg.cx, cz: msg.cz, message: 'bad_chunk_payload' }
    self.postMessage(err)
    return
  }
  chunks.set(key(msg.cx, msg.cz), data)
  // 自身与四个邻区块都需重建，邻接面的剔除结果才正确（队列去重，重复请求只算一次）
  queue.push(msg.cx, msg.cz)
  queue.push(msg.cx + 1, msg.cz)
  queue.push(msg.cx - 1, msg.cz)
  queue.push(msg.cx, msg.cz + 1)
  queue.push(msg.cx, msg.cz - 1)
}
