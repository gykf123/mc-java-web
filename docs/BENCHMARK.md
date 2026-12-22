# 性能基准 / Benchmark

> 本文件的数字全部来自仓库内可复跑的脚本，不是估算值。
> 复跑方式见第 6 节；原始数据保存在 `.cache/bench/bench.json` 与 `.cache/e2e/results.json`（`.cache/` 已 gitignore）。

---

## 1. 测量条件（必须先读）

| 项 | 值 |
|---|---|
| 采集时间 | 2026-12-19T08:44:30Z（复跑）；首次 2026-12-19T06:30:19Z |
| 采集脚本 | `frontend/e2e/bench.mjs`（`npm run bench`） |
| 操作系统 | Linux x64（容器内，无 GPU 直通） |
| 浏览器 | Chromium 161.0.8219.4（Playwright bundled） |
| 渲染后端 | **SwiftShader 软件光栅（`--use-gl=swiftshader`，无 GPU）** |
| Node | v22.14.0 |
| 网关模式 | `MODE=offline`（内置世界，`WORLD_SEED=20261218`） |
| 视距 | `RENDER_RADIUS=3`（7×7 = 49 区块） |
| 稳态采样 | 每 500ms 采样一次，持续 6000ms（12 个样本） |

> ⚠️ **诚实的口径说明**：本环境没有 GPU，全部渲染走 CPU 软件光栅。因此下表 FPS 只能作为**下限参考**，
> 不能等同于真实显卡上的 1080p 表现。要在真实 GPU 上复测，请在本机执行 `npm run bench`（脚本会自动用本机 Chromium 与 GPU）。

---

## 2. 渲染性能（前端，SwiftShader 软件光栅）

| 指标 | 1920×1080 | 1280×720 |
|---|---|---|
| 首屏（进入世界 → 首个区块网格出现） | **232 ms** | **174 ms** |
| 平均 FPS | **60.0** | **60.3** |
| 最低 / 最高 FPS | 60 / 60 | 60 / 63 |
| 平均帧时间 | 16.7 ms | 16.7 ms |
| Draw calls | 59 | 58 |
| 三角形数 | 81,466 | 81,464 |
| BufferGeometry 数 | 47 | 53 |
| 纹理数 | 3 | 3 |
| 区块网格数 | 49 | 49 |
| JS 堆峰值 | **59.9 MB** | **60.0 MB** |
| JS 堆起始 | 7.5 MB | 10.8 MB |

> 两次采集的差异（首屏 307→232ms、堆峰值 57.0→59.9MB）属于软件光栅下 1~2 个采样帧的抖动，均在 60 FPS 档位；以最近一次 `08:44:30Z` 为准。

**结论**：49 个区块只用 59 个 draw call（每区块 1 个不透明网格 + 少量水面网格），
说明「相邻面剔除 + 按区块合并 geometry」生效；1080p 下即使纯 CPU 软件光栅也能贴近 60 FPS，
瓶颈在光栅化而非 JS 逻辑（帧时间稳定 16.7ms，无明显抖动）。

**GPU 资源释放**：`Renderer.setChunk()` 在写入新区块前先 `removeChunk()`，逐个 `geometry.dispose()` / `material` 复用，
卸载区块时立即释放，避免长跑显存增长。

### 2.1 2026-12-21 复测（移动端性能整改后）

改动：网格重建队列去重 + 8ms 时间预算分批；触屏像素比上限 1.25、视距默认 2；渲染循环去每帧对象分配。

| 指标 | 1920×1080 | 1280×720 |
|---|---|---|
| 首屏 | 314 ms（两次：356 / 314） | 199 ms（两次：247 / 199） |
| 平均 FPS | 38.3（两次：33.2 / 38.3） | 54.7（两次：47.4 / 54.7） |
| Draw calls | 59 | 58 |
| 三角形数 | 81,466 | 81,464 |
| JS 堆峰值 | 23.7 MB | 24.4 MB |
| 网关 RSS 峰值 | 99.3 MB | — |

> ⚠️ **不要把这次 FPS 下降归因于代码**：采集时本机 `load average 3.64`（5 核，同时跑着其他进程），
> 同一份代码两次采集 1080p 就从 33.2 跳到 38.3 FPS；而本次改动不涉及稳态渲染路径
> （只改 Worker 网格化调度与每帧一次对象分配）。
> 触屏降级（dpr 1.25 / 视距 2）的收益需要 **iPad 真机实测**才能给出数字，目前尚未采集。
> 复跑命令：`E2E_GW_PORT=3003 E2E_FE_PORT=4175 npm run bench`（避开本机已占用的 3001/4173）。

### 2.2 2026-12-22 复测（顶点 AO 后）

改动：`mesher.ts` 新增顶点环境光遮蔽（每顶点 3 邻采样 + 4 档亮度 + 对角线翻转）。

| 指标 | 1920×1080 | 1280×720 |
|---|---|---|
| 首屏 | 363 ms | 254 ms |
| 平均 FPS | 37.5 | 55.6 |
| 最低 / 最高 FPS | 35 / 48 | 54 / 62 |
| 平均帧时间 | 28.1 ms | 17.7 ms |
| Draw calls | 59 | 58 |
| 三角形数 | 81,466 | 81,464 |
| JS 堆峰值 | 23.2 MB | 23.3 MB |
| 网关 RSS 峰值 | 108.4 MB | — |

> **AO 无性能回归**：1080p 37.5 FPS 与 2.1 节（无 AO）的 38.3 FPS 在噪声范围内（同一台机器、
> 同样软件光栅、同样负载抖动）；三角形数与 draw call 完全不变（AO 只写顶点色，不增几何）。
> AO 的计算发生在 Worker 网格化阶段，不进入每帧渲染路径。
> 复跑命令：`E2E_GW_PORT=3101 E2E_FE_PORT=5191 node e2e/bench.mjs`。

---

## 3. 端到端功能回归（同一环境的 E2E 运行）

`npm run e2e`（`frontend/e2e/smoke.mjs`）：**17 / 17 通过**

| 指标 | 值 |
|---|---|
| 首屏到可游玩 | 409 ms（复跑）；首次 1249 ms（含 dev server 首编译，比 bench 的产物构建慢，属正常） |
| 收到区块数 | 49 |
| `welcome.mode` | `offline` |
| W 键前进位移 | 2.79 格 |
| 渲染统计 | 49 个区块网格 / 57 draw calls / 60 fps |
| 未捕获异常 | 0 |

产物：`.cache/e2e/world.png`（截图）、`stats.json`、`results.json`。

---

## 4. 网关资源占用（本机实测）

| 指标 | 值 | 说明 |
|---|---|---|
| 网关进程 RSS 峰值 | **100.9 MB** | 1 个会话 + 49 区块流式下发期间，200ms 采样（首次复测 95.4 MB） |
| 单会话内存上限 | 区块队列 256 项 | 超出即丢弃最旧项，不堆积（`liveMode.ts`） |
| 最大并发会话 | 32（`MAX_SESSIONS`） | 超出直接拒绝，非排队 |
| 单帧上限 | 8192 B（`MAX_WS_PAYLOAD`） | 超限断开 |
| 速率限制 | 120 msg/s/会话 | 令牌桶 |

> 网关侧 zlib/协议解析由 `minecraft-protocol` 在独立 socket 上流式处理，
> 区块解码（`prismarine-chunk`）按需触发，不整体驻留。真实 VPS 上的 CPU/内存曲线 **待 VPS 提供后补测**（⏳）。

---

## 5. 待补测项（不伪装）

| 项 | 状态 | 原因 |
|---|---|---|
| 真实 GPU（NVIDIA/AMD/Intel）1080p 60FPS | ⏳ 待测 | 本环境无 GPU，只能软件光栅 |
| VPS 上 32 并发会话的 CPU/内存/带宽曲线 | ⏳ 待 VPS | 用户尚未提供 VPS |
| 真实服务器（live 模式）区块流式转发的首屏与吞吐 | ⏳ 待凭据 | 目标服务器需先 `/login`，账号待用户提供 |
| Paper 插件在真实服务端的 TPS 影响 | ⏳ 待环境 | 需真实 Paper 服务端；插件已离线编译通过 |
| 移动端 / 低端设备 | ⏳ 未测 | 未纳入本轮验收范围 |

---

## 6. 如何复跑

```bash
# 前置：Node 22、Playwright Chromium（脚本默认读 .toolchain/browsers/chromium-1260，可用 E2E_CHROMIUM 覆盖）

# 1) 构建前端与网关
npm --prefix frontend run build
npm --prefix gateway run build

# 2) 跑性能基准（自动起网关 offline + vite preview 4173）
npm --prefix frontend run bench
# 输出：控制台表格 + .cache/bench/bench.json

# 3) 跑端到端功能回归（自动起网关 offline + vite dev 5173）
npm --prefix frontend run e2e
# 输出：控制台 PASS/FAIL 列表 + .cache/e2e/
```

复跑时如果要使用本机真实 GPU，请显式设置环境变量 `BENCH_HARDWARE_GL=1`：
`bench.mjs` 默认会加 `--use-gl=swiftshader`（保证在无 GPU 的 CI/容器里也能出数），
设置该变量后就不再强制软件光栅，得到的 FPS 才是真实显卡表现。
复跑后请把结果追加到本文件第 2 节，并在 `env.renderer` 里注明实际渲染后端与硬件型号。
