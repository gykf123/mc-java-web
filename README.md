# Minecraft Java Web Client

> 在浏览器里加入 Minecraft Java 版服务器：Three.js 前端 + Node 协议网关 + Paper 插件中继 + GitHub Pages / VPS 部署。

**两种后端形态，同一套前端：**

| 形态 | 部署方式 | 适用场景 |
|---|---|---|
| **A. Node 网关（VPS）** | 浏览器 → `wss://api.<domain>` → Node 网关 → TCP → 任意 MC Java 服务器 | 任意服务器（含 Vanilla/Fabric/Forge/代理） |
| **B. Paper 插件中继** | jar 丢进 `plugins/` 重启即完成，无需 VPS、无需额外配置 | Paper / Purpur 系服务端，腐竹零运维 |

前端只负责渲染与输入，后端负责登录、加密、压缩、编解码。浏览器没有裸 TCP 能力，所以后端不可省略。

### 特性

- **浏览器即客户端**：WebGL2 渲染，区块网格化（相邻面剔除 + 按区块合并）在 Web Worker 中完成，图集纹理最近邻采样。
- **原版 16x16 方块贴图**：图集直接取自 Minecraft Java Edition 1.21.4 官方客户端原版贴图，观感与游戏内一致；可用 `tools/build-atlas.py` 从官方客户端 jar 重新生成（见[贴图来源与许可](#贴图来源与许可)）。
- **原版音效**：脚步 / 破坏 / 放置 / 水花 / 受伤 / UI 点击均取自 1.21.4 官方资产索引的 `.ogg`，按方块材质分类（Web Audio 解码 + 变体随机），按 `M` 静音；`tools/build-sounds.py` 可复现生成。
- **昼夜循环 / 云层 / 粒子**：网关解析服务器 `update_time` 驱动天空色、方块亮度与日月位置（离线模式本地推进并标注）；原版风格 2D 像素云随昼夜漂移变暗；破坏碎屑 / 落地尘土 / 入水水花粒子。
- **生物模型与皮肤**：live 模式解析 1.21.4 `spawn_entity` 与实体移动包，按实体类型渲染人形 / 四足 / 鸡 / 蜘蛛 / 苦力怕 / 通用盒子并显示中文名牌，四肢随移动摆动；真人玩家套用官方默认 Steve 皮肤（64×64 标准 UV，加载失败回退纯色）。
- **F3 调试面板**：显示坐标 / 区块坐标 / 朝向 / 当前 biome / 目标方块 id 与名称，方便核对客户端渲染与服务器实际地形是否一致（live 与 paper 两种模式的 biome 都来自服务器真实数据）。
- **贴近原版的操作**：WASD / 空格跳 / Shift 潜行 / 鼠标锁定 / 滚轮切物品栏；HUD 含准星、血条、饥饿、快捷栏、手持物。
- **背包界面（E 键）**：半透明遮罩 + 原版风格面板，展示盔甲 4 格 / 副手 / 主背包 27 格 / 快捷栏 9 格与光标手持物品；
  左键拿起放下与合并、右键分半/放一个、Shift+左键快速移动、数字键 1-9 换槽、Q 丢弃、双击收集；
  点击经网关翻译成 `window_click`（带 `stateId` + 预测的 `changedSlots` / `cursorItem`）发给服务端，
  真实服务器与离线演示模式共用同一套预测逻辑（`gateway/src/world/inventory.ts`）。
- **挖掘有进度与裂纹**：按住左键按方块硬度累积进度（石头 1.5s、黑曜石 50s、基岩不可破坏），播放 10 级破坏裂纹，满格才真正破坏。
- **触屏可玩（iPad / 平板）**：`pointer: coarse` 自动启用（或 URL 加 `?touch=1` 强制）：左侧虚拟摇杆移动、右侧滑动转视角、点按挖掘 / 长按放置、跳 / 潜 / 聊 / 背包按钮、点选快捷栏。
- **为移动设备调过的性能**：网格重建请求去重合并 + 8ms 时间预算分批（初始 49 区块的 245 次网格化降到 77 次）；触屏设备像素比上限 1.25、默认视距 2（可用 `?dpr=` 覆盖）。
- **快捷栏与背包来自服务器真实背包**：快捷栏与背包（主背包 / 盔甲 / 副手 / 光标）完全由服务端 `window_items` / `set_slot` / `set_cursor_item` / `set_player_inventory` 等协议包驱动，服务器没给物品就显示空手；只有离线演示模式才显示并标注「演示物品」。
- **两种后端形态**：VPS 上的 Node 协议网关（任意 MC 服务器），或 Paper 插件中继（jar 丢进 `plugins/` 即完成）。
- **离线演示模式**：没有 VPS 也能在 5 分钟内跑起来，页面显著标注「非真实服务器连接」。
- **安全默认**：Origin 严格白名单（禁止 `*`）、令牌桶限速、会话上限、单帧上限；Paper 插件默认只读。
- **仓库零密钥**：所有凭据只从环境变量 / GitHub Secrets 读取。

> 本项目与 Mojang / Microsoft 无关，未获得其认可或赞助。详见文末[免责声明](#免责声明)。

---

## 访问地址

| 入口 | 地址 | 状态 |
|---|---|---|
| 前端（GitHub Pages） | `https://mc.<your-domain>`（自定义域待绑定；未绑定前可临时用 Pages 默认地址 `https://<github-user>.github.io/<repo>/`） | 🟡 Pages 流水线已发布，自定义域 ⏳ 待域名 |
| 网关（WSS） | `wss://api.example.com`（A 记录待接入） | 🟡 真实链路已用 Cloudflare 命名隧道（`wss://<tunnel-host>/ws` → 本机网关 3001）验证通过：真实 1.21.4 服务器进服、聊天、`/register` 登录、移动、挖掘放置；VPS + 自定义域部署 ⏳ 待用户提供 |
| Paper 插件中继 | 由插件在服务器控制台打印体验链接 | ✅ 已在真实 Paper 1.20.4 验证：WS 集成 12/12、前端端到端 PASS（本地临时实例，验收后已停止） |
| 本地离线演示 | `http://localhost:5173` | ✅ 可运行，页面显著标注「非真实服务器连接」 |

> **诚实说明**：VPS 与自定义域名 DNS 仍**待用户提供**（真实链路已用免费 Cloudflare 命名隧道 + 本机网关验证，见上表）。
> 离线演示模式是完整可玩的（不是占位页面），但与真实服务器无关，页面上有明确标注。

---

## 架构

```
   玩家浏览器  https://mc.example.com  (GitHub Pages 静态托管)
        │
        │  渲染 Three.js + 输入(WASD / 鼠标锁定 / 滚轮)
        │
        ├── wss://api.example.com ──────────────┐
        │   跨域 WSS，Origin 严格白名单          │
        │                                        ▼
        │                        ┌──────────────────────────────┐
        │                        │ VPS · Nginx (443 TLS)        │
        │                        │  /ws → 反代 127.0.0.1:3001   │
        │                        │  Origin 校验 + HSTS          │
        │                        │ ┌──────────────────────────┐ │
        │                        │ │ Node 网关                 │ │
        │                        │ │ 每会话 = WS ⇄ TCP 双端    │ │
        │                        │ │ 令牌桶限速 / 会话上限      │ │
        │                        │ │ 区块流式转发不堆积         │ │
        │                        │ └───────────┬──────────────┘ │
        │                        └─────────────┼────────────────┘
        │                                      │ 出站 TCP 25565
        │                                      ▼
        │                          [Minecraft Java 服务器]
        │
        └── ws://<mc-host>:8081 ─────────────────┐
            (Paper 插件形态，可挂 Nginx TLS)     ▼
                                    ┌──────────────────────────┐
                                    │ Paper 进程内 McWebRelay   │
                                    │  WS 中继 ⇄ 内嵌协议客户端  │
                                    └──────────────────────────┘

  无 VPS 时：网关内置世界 + 本地机器人 → 离线演示模式（页面标注）
```

完整设计（方案对比、出站探测、DNS/TLS、跨域、插件章节）见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

---

## 当前进度

- [x] **M1** 调研选型与架构文档（方案 A/B/C/D、出站探测判定、DNS/TLS 规划、跨域白名单）
- [x] **M2** 骨架：Vite+TS 前端、Node 网关、Nginx、Docker Compose、两条 GitHub Actions
- [x] **M3** 最小链路：WS → 网关 → 内置世界 → 屏幕出方块（离线演示模式）
- [x] **M4** 增量迭代：移动 / 地形 / 挖掘放置 / 聊天 / 多人实体 / HUD / 性能 / 手动重连
- [x] **M5** 测试与文档：单测 138 项（前端 75 + 网关 63）、E2E 19 项、基准、验收清单、复刻清单
- [x] **M6** Paper 插件形态中继（源码 + 可构建 jar + 控制台体验链接）
- [x] **M7** Paper 插件真实服务端运行时验收：本地 Paper 1.20.4 (build 499) 加载 jar，控制台打印体验链接；WS 集成 12/12、前端直连端到端 PASS
- [x] **M8** 真实服务器链路验收：Cloudflare 命名隧道（`wss://<tunnel-host>/ws`）→ 本机 Node 网关 → 真实 1.21.4 离线模式服务器，进服 / 聊天 / `/register` + `/login` / 移动 / 挖掘放置全部通过；iPad Safari 真机可玩
- [ ] **M9** 自有 VPS + 自定义域名（`mc.` / `api.`）部署验收 ⏳ 待用户提供（VPS 凭据、域名 DNS）

---

## Paper 插件中继（腐竹最快路径）

### 构建

需要 JDK 17+ 与 Maven 3.9+：

```bash
mvn -f paper-plugin/pom.xml package
# 产物：paper-plugin/target/McWebRelay-0.1.0.jar
# 中央仓库慢时用仓库内 settings（本地仓库固定到 .cache/m2）：
mvn -s tools/maven-settings.xml -f paper-plugin/pom.xml package
```

`paper-api` 与 `gson` 为 `provided`（服务端自带），`Java-WebSocket` 已 shade 进 jar。

### 安装

1. 把 `McWebRelay-0.1.0.jar` 拷到 Paper 服务器的 `plugins/` 目录；
2. 重启服务器；
3. 控制台会打印醒目横幅与**可点击的在线体验链接**（含前端地址 + 中继 WS 地址）；
4. 把链接发给玩家，打开网页、输入昵称即可进服。

无需 VPS、无需装 Node、无需改服务端配置。

### 配置（`plugins/McWebRelay/config.yml`，首次启动自动生成）

| 键 | 默认值 | 说明 |
|---|---|---|
| `enabled` | `true` | 是否启用中继 |
| `bind-address` | `0.0.0.0` | 监听网卡；挂 Nginx 时建议 `127.0.0.1` |
| `port` | `8081` | 插件 WS 端口 |
| `public-host` | `mc.example.com` | 只用于拼装体验链接 |
| `public-port` | `8081` | 经 Nginx + TLS 时改 `443` |
| `public-frontend-url` | 空（回退 `https://mc.example.com`） | 部署自己的前端后必改 |
| `allowed-origins` | `http://localhost:5173`、`http://127.0.0.1:5173` | Origin 精确白名单，**禁止通配**，空 Origin 拒绝 |
| `max-sessions` | `8` | 并发浏览器会话上限 |
| `rate-limit-per-second` | `60` | 单会话令牌桶 |
| `render-radius` | `3` | 区块下发半径（1–8） |
| `base-y` | `0` | 区块窗口基座，**保持 0**（前端世界 128 层从 y=0 起） |
| `chunk-interval-ticks` | `4` | 每 N tick 给每会话发一块 |
| `allow-block-edit` | `false` | 是否允许浏览器会话挖/放方块，**默认只读** |
| `notice` | 中继模式说明 | 前端 HUD 公告条文案 |

运维命令：`/mcweb <link|status|reload>`（权限 `mcwebrelay.admin`，默认 OP）。

### 限制（诚实说明）

- 仅 Paper / Purpur / 兼容 Bukkit 插件的服务端可用；Vanilla、Fabric、Forge、Velocity/BungeeCord 请用方案 A。
- 需要服务端额外开放一个端口给中继；单端口托管商需自行把中继反代到 443 的子路径。
- 中继为**纯协议中继**：插件在进程内向 `127.0.0.1:<server-port>` 发起真实 TCP 登录，服务端看到的是具名真实玩家（进玩家列表、受服务端权限与反作弊约束）。因此：
  - 服务端 `online-mode=true` 时无法用离线登录，插件会明确报错并提示改用方案 A（正版登录）；
  - 每个浏览器会话占用一个真实玩家名额，受 `max-sessions` 与服务器 `max-players` 双重限制；
  - 浏览器会话的移动/挖掘仍受服务端校验，AuthMe 一类登录插件同样要求先 `/register` + `/login`。
- 方块编辑默认关闭（`allow-block-edit: false`），需服主显式开启。
- 设计细节见 `docs/ARCHITECTURE.md` 第 9 节。

---

## 已验证版本矩阵

| MC 版本 | 协议号 | 状态 |
|---|---|---|
| 1.20.1 | 763 | 🟡 `minecraft-data` 有映射，未单独实测 |
| 1.20.4 | 765 | ✅ 网关默认版本，离线演示与集成测试通过 |
| 1.21.4 | 769 | ✅ 真实 1.21.4 离线模式服务器实测进服（空闲休眠型，需 `MC_CONNECT_TIMEOUT_MS=60000` 与重试） |
| 1.21.5 | 770 | 🟡 `minecraft-data@3.120.0` 有映射，未单独实测 |
| 其他版本 | — | 登录阶段报错并回传 `error`，不会静默失败 |

不支持的版本会在登录阶段明确报错并回传 `error` 消息到前端，不会静默失败。

---

## 协议（前端 ⇄ 网关，应用层 JSON）

**C → S**：`hello` · `move` · `chat` · `block_set` · `viewport` · `chunk_request` · `ping`
**S → C**：`welcome` · `chunk` · `players` · `player_move` · `player_leave` · `entity_delta` · `chat` · `block_set` · `teleport` · `health` · `gamemode` · `error` · `pong`

约束：用户名 `^[A-Za-z0-9_]{3,16}$`，聊天 ≤256 字符，单帧 ≤8192 字节，令牌桶限速，Origin 白名单。

前端通过 `welcome.mode` 区分后端形态（`offline` / `live` / `paper`），其余逻辑完全复用。

---

## Quick Start

四条路径，按需选一条。

### 路径 1：本地试玩（离线演示，5 分钟，无需 VPS）

```bash
# 终端 A：网关（Node ≥22）
cd gateway && npm install && npm run dev

# 终端 B：前端
cd frontend && npm install && npm run dev
```

浏览器打开 `http://localhost:5173`，输入任意昵称即可进入内置世界。
页面显著标注「非真实服务器连接 · 离线演示模式」。

### 路径 2：接入你自己的 MC 服务器（本地网关）

```bash
cd gateway
MODE=live MC_HOST=<your-server> MC_PORT=25565 MC_VERSION=1.20.4 \
ALLOWED_ORIGIN=http://localhost:5173 npm run dev
```

- 服务器空闲休眠时把 `MC_CONNECT_TIMEOUT_MS` 调到 `60000` 以上。
- 服务器装了 AuthMe 一类登录插件时，进服后在聊天框 `/register <密码> <密码>` 再 `/login <密码>`。
- 版本支持见下方[已验证版本矩阵](#已验证版本矩阵)。

### 路径 3：部署到 VPS（公网可访问）

见下方[DNS 与部署步骤](#dns-与部署步骤待用户提供域名后执行)。

### 路径 4：Paper 插件零运维（腐竹最快路径）

把 `McWebRelay-0.1.0.jar` 丢进 Paper 服务器的 `plugins/` 目录并重启，
控制台会打印可点击的在线体验链接。详见[Paper 插件中继](#paper-插件中继腐竹最快路径)。

---

## 配置参考（网关环境变量）

| 变量 | 默认值 | 说明 |
|---|---|---|
| `MODE` | `offline` | `offline` 离线演示 / `live` 连接真实服务器 |
| `GATEWAY_HOST` | `0.0.0.0` | 监听地址；生产建议 `127.0.0.1` 由 Nginx 反代 |
| `GATEWAY_PORT` | `3001` | 监听端口 |
| `ALLOWED_ORIGIN` | `http://localhost:5173,http://127.0.0.1:5173` | 逗号分隔的 Origin 白名单，**禁止 `*`** |
| `MAX_SESSIONS` | `32` | 并发会话上限 |
| `MAX_WS_PAYLOAD` | `8192` | 单帧字节上限 |
| `RATE_LIMIT_PER_SECOND` | `120` | 单会话令牌桶速率 |
| `RENDER_RADIUS` | `3` | 区块下发半径（1–4） |
| `MC_HOST` | 空 | 目标 MC 服务器地址（`live` 必填） |
| `MC_PORT` | `25565` | 目标 MC 服务器端口 |
| `MC_VERSION` | `1.20.4` | 目标服务器版本 |
| `MC_CONNECT_TIMEOUT_MS` | `60000` | 上游连接超时（休眠服务器需 ≥60000） |
| `MC_DEBUG_UPSTREAM` | 关 | 打印上游原始错误（仅排障） |
| `WORLD_SEED` | `20261218` | 离线演示世界种子 |

Paper 插件的配置项见[插件配置表](#配置pluginsmcwebrelayconfigyml首次启动自动生成)。

---

## FAQ / 排错

**Q：页面一直停在「连接中」？**
A：先确认网关在跑（`curl http://localhost:3001/health`），再确认前端用的 WS 地址与网关一致；
跨域时检查 `ALLOWED_ORIGIN` 是否包含前端页面的完整 Origin（协议 + 域名 + 端口）。

**Q：连真实服务器报版本不支持？**
A：看[已验证版本矩阵](#已验证版本矩阵)，把 `MC_VERSION` 改成服务器实际版本；
不支持的版本会在登录阶段明确报错并回传 `error`，不会静默失败。

**Q：服务器显示休眠 / 连接超时？**
A：空闲休眠的托管服务器需要先唤醒，把 `MC_CONNECT_TIMEOUT_MS` 设为 `60000` 以上并重试。

**Q：进服后不能动、不能挖方块？**
A：服务器装了 AuthMe 一类登录插件，先在聊天框 `/register <密码> <密码>` 再 `/login <密码>`。

**Q：Paper 插件连不上？**
A：检查 `plugins/McWebRelay/config.yml` 的 `allowed-origins` 是否包含你打开的前端地址；
`public-frontend-url` 只影响控制台打印的链接，不影响连接。

**Q：VPS 连不上 MC 服务器？**
A：先跑 `bash scripts/probe-outbound.sh` 探测出站 TCP；若商家封端口，改用离线演示模式或 Paper 插件形态。

**Q：渲染出来的地形 / 方块和服务器实际不一致？**
A：按 F3 看坐标、区块坐标与 biome，再用 `node gateway/scripts/verify-chunk-decode.mjs` 抽查同一位置的真实方块 id。
若 id 对得上但外观不同，多半是该方块名未覆盖被降级为石头（见[方块覆盖与降级策略](#方块覆盖与降级策略)）；
花 / 草 / 火把等植物已用十字交叉模型渲染，农作物与洞穴藤蔓类仍映射为空气。

---

## 测试

```bash
cd frontend && npx vitest run && npx tsc --noEmit   # 120 项单测 + 类型检查
cd frontend && npm run e2e                          # Playwright 端到端（键鼠，含背包界面）
cd frontend && npm run e2e:touch                    # 触屏端到端 15 项（CDP 真实 touch 事件）
cd frontend && npm run bench                        # 1080p 性能基准
cd gateway  && npm test                             # 107 项（含集成测试与背包点击预测）
mvn -s tools/maven-settings.xml -f paper-plugin/pom.xml package  # 插件构建
```

最近一次结果（2026-12-22）：

| 测试 | 结果 |
|---|---|
| 前端单测 | 120/120 通过（18 文件） |
| 前端类型检查 | exit 0 |
| 网关单测 + 集成 | 107/107 通过（8 文件） |
| E2E | 19/19 通过（首屏 446ms / 49 区块 / W 前进 2.6 格 / 按住挖掘显示裂纹 / 挖掘放置 / 聊天回环 / F3 / Tab 玩家列表 / 零异常） |
| 触屏 E2E | 15/15 通过（`?touch=1` + CDP touch：摇杆前进 2.86 格 / 滑动转视角 25° / 点按挖掘 / 长按放置 / 跳跃 / 聊天按钮 / 零异常） |
| 性能基准 | 1080p 首屏 314ms、38.3 FPS、59 draw calls、JS 堆峰值 23.7MB、网关 RSS 99.3MB（SwiftShader 软光栅 + 本机 load 3.6，波动大，仅作下限参考） |
| Paper 插件构建 | BUILD SUCCESS，`McWebRelay-0.1.0.jar` (237 KB) |
| Paper 插件真实服务端运行 | ✅ Paper 1.20.4 (build 499) 加载 jar，控制台打印体验链接；`test-paper-relay.mjs` 12/12 PASS；`paper-frontend.mjs`（进入→移动→挖掘→放置→聊天）PASS |

> 基准环境**无 GPU**，走 SwiftShader 软件光栅，FPS 只能作下限参考。详见 [`docs/BENCHMARK.md`](docs/BENCHMARK.md)。

---

## DNS 与部署步骤（待用户提供域名后执行）

### 1. DNS

| 记录 | 类型 | 值 | 用途 |
|---|---|---|---|
| `mc.<your-domain>` | CNAME | `<github-user>.github.io` | Pages 前端（另加 GitHub 提示的 `_github-pages-challenge` TXT 验证） |
| `api.example.com` | A | VPS 公网 IP | 网关 WSS 入口 |

### 2. 前端（GitHub Pages）

`.github/workflows/deploy-pages.yml` 构建 `frontend/` 并用 `actions/deploy-pages` 发布。
仓库 Settings → Pages → Custom domain 填 `mc.example.com`，勾选 Enforce HTTPS。

### 3. 网关（VPS）

```bash
# VPS 上
git clone https://github.com/example/mc-java-web.git && cd mc-java-web
cp .env.example .env && vim .env       # 填 MC_HOST / MC_PORT / DOMAIN / ALLOWED_ORIGIN
bash scripts/probe-outbound.sh         # 先探测出站 TCP 是否可达
bash scripts/init-letsencrypt.sh       # certbot 为 api.<domain> 签证书
bash scripts/render-nginx.sh           # 用真实域名渲染 nginx/mc.conf
docker compose up -d --build
```

`docker-compose.yml` 里网关端口绑 `127.0.0.1:3001`，只经 Nginx 反代暴露；防火墙只开 22/80/443。
CI 侧 `.github/workflows/deploy-gateway.yml` 用 Secrets（`VPS_HOST`/`VPS_USER`/`VPS_PORT`/`VPS_SSH_KEY`/`DOMAIN`）SSH 执行部署；缺 Secrets 时 preflight 检测后跳过并输出 warning。

### 3.1 备选：Cloudflare 命名隧道（免证书、免开 80/443）

不想折腾证书或服务器没开放端口时，用 Cloudflare Tunnel 把网关暴露成 `wss://<tunnel-host>/ws`：

1. Cloudflare Zero Trust → Networks → Tunnels 新建隧道，复制 token；
2. Public Hostname 里把子域指向 `http://gateway:3001`（走 compose 内网，WebSocket 无需额外配置）；
3. VPS 的 `.env` 填 `TUNNEL_TOKEN=...`，执行 `docker compose --profile tunnel up -d --build`；
4. 前端构建期把 `VITE_GATEWAY_URL` 设为 `wss://<tunnel-host>/ws`。

隧道只负责转发，`ALLOWED_ORIGIN` 仍需包含前端来源（如 `https://mc.example.com`）。

### 4. 回退路径

若 Pages 自定义域不可用或受限，前端改由 VPS Nginx 同机托管（`nginx/mc.conf` 已预留静态根），并在本 README 记录原因。

---

## 安全

- **仓库零密钥**：私钥 / token / 密码只从环境变量或 GitHub Secrets 读取，`.env` 已在 `.gitignore`。
- 跨域 WSS 严格白名单（`map $http_origin` + 网关升级阶段校验），**禁止 `Access-Control-Allow-Origin: *`**。
- 防火墙只开 22/80/443；网关内部端口只绑 localhost。
- 会话上限、单帧上限、令牌桶限速、Origin 空值拒绝。

---

## 贴图来源与许可

前端方块图集 `frontend/public/textures/atlas.png`（256x176，16 列 x 11 行，每格 16x16，共 163 槽位）
直接取自 **Minecraft Java Edition 1.21.4 官方客户端** `assets/minecraft/textures/block/*.png`，
为 Mojang Studios / Microsoft 的原版美术资产；不使用任何第三方材质包。

- 163 个槽位逐一对应原版同名方块贴图（映射见 `tools/build-atlas.py` 的 `MAP` 与 `CREDITS.txt`）。
- `grass_top` / 各种 `*_leaves` / `short_grass` / `tall_grass` / `fern` / `vine` / `water` 在原版中是灰度 tint 贴图，合成时按游戏内默认 biome 色乘算；`water` / `lava` / `seagrass` 等动画条取第 1 帧。
- 图集可复现：`python3 tools/build-atlas.py`（需 Python 3 + Pillow；默认下载官方 1.21.4 客户端 jar 并校验 SHA-1，缓存到 `.cache/texpack/`；`--jar <路径>` 复用本地官方客户端 jar 离线生成）。
- 图集槽位顺序必须与 `frontend/src/world/blocks.ts` 的 `TILE_NAMES` 一致，`frontend/tests/atlasPack.test.ts` 会校验图集尺寸、槽位数量与透明通道。
- 音效 `frontend/public/sounds/*.ogg`（27 个，约 212KB）同源取自官方资产索引 19，按 `sounds.json` 事件映射挑选，由 `tools/build-sounds.py` 复现生成；按 `M` 静音。
- 来源与逐格映射见 `frontend/public/textures/CREDITS.txt`（随构建产物一起发布）。
- 界面像素字体为 [Monocraft](https://github.com/IdreesInc/Monocraft)（SIL Open Font License 1.1），
  仅内置拉丁/符号子集 `frontend/src/assets/fonts/monocraft.woff2`（约 3.7KB，`tools/build-font.py` 可复现，
  许可文本 `frontend/src/assets/fonts/OFL.txt`）；中文回退系统字体。Minecraft 官方字体（Mojangles）
  受版权保护，不随本仓库分发。

---

## 方块覆盖与降级策略

网关把服务端区块调色板里的方块名映射到前端渲染 id（`gateway/src/world/liveChunk.ts`），
目前覆盖 **143 种方块（id 0..142）**，分三级映射：精确表 → 材质/形状规则 → 通配兜底。

- **地形 / 石材**：石头、花岗岩、闪长岩、安山岩、深板岩、凝灰岩、方解石、滴水石、玄武岩、黑石、末地石、
  紫珀块、海晶石、海晶灯、苔藓块、泥巴、泥砖、陶瓦、浮冰、蓝冰、下界岩、下界砖块、红色下界砖块、下界疣块、
  灵魂沙 / 灵魂土、红沙 / 红砂岩、平滑砂岩、石英块、紫水晶块、雪、冰、黏土、砂砾等。
- **矿石**：煤 / 铁 / 铜 / 金 / 钻石 / 青金石 / 红石 / 绿宝石（含 `deepslate_*_ore` 深层变种）、下界金矿、下界石英矿、远古残骸。
- **木材（7 种）**：橡木 / 云杉 / 白桦 / 丛林 / 金合欢 / 深色橡木 / 樱花，各有原木、木板、树叶独立贴图；
  `stripped_*`、`*_wood`、`*_hyphae` 归到对应原木，红树 / 苍白橡木 / 绯红 / 诡异等未收录木材回退橡木。
- **建筑与功能方块**：工作台、熔炉、烟熏炉、高炉、书架、木桶、干草块、南瓜、西瓜、骨块、萤石、红砖块、
  石砖（含裂纹 / 雕纹 / 苔石砖）、平滑石头、玻璃、黑曜石 / 哭泣的黑曜石、基岩、刷怪笼外的常见装饰方块等。
- **16 色羊毛**（46、95..109）：`*_wool` / `*_carpet` / `*_concrete` / `*_concrete_powder` 按颜色映射到同色羊毛；
  `*_stained_glass` → 玻璃，`*_terracotta` → 陶瓦（近似）。
- **植物（十字交叉模型，id 110..142）**：矮草 / 高草 / 蕨 / 枯灌木 / 蒲公英 / 虞美人 / 兰花 / 绒球葱 / 蓝花美耳草 /
  4 色郁金香 / 滨菊 / 矢车菊 / 铃兰 / 凋零玫瑰 / 火把花 / 向日葵 / 丁香 / 玫瑰丛 / 牡丹 / 藤蔓 / 竹子 / 甘蔗 /
  蘑菇 / 火把 / 绯红菌 / 诡异菌 / 海草 / 粉红色花簇，仙人掌为完整方块贴图。
- **形状近似**：楼梯 / 台阶 / 墙 / 栅栏 / 栅栏门 / 门 / 活板门 / 告示牌按材质映射到对应完整方块
  （如 `spruce_stairs` → 云杉木板、`stone_brick_stairs` → 石砖、`quartz_slab` → 石英块），不再一律木板。
- **仍映射为空气**：空气 / 洞穴空气、蜘蛛网，以及没有对应贴图的农作物与藤蔓类（小麦、胡萝卜、马铃薯、甜菜根、
  瓜茎、下界疣、甜浆果丛、洞穴藤蔓、睡莲、海带等）。
- **未覆盖的方块名不会报错**，降级为石头（id 1）渲染，避免出现「空气墙」影响碰撞判断。
- 核对方法：`node gateway/scripts/verify-chunk-decode.mjs <host> <port> <version> <username>`
  会连真实服务器、解码区块、打印 biome 与抽查列的真实方块 id；游戏内按 F3 可对照坐标 / 区块 / biome。

---

## 文档

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — 架构、方案选型、DNS/TLS、跨域、Paper 插件
- [`docs/BENCHMARK.md`](docs/BENCHMARK.md) — 性能基准（渲染 / 网关资源 / 复跑方法）
- [`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md) — 验收清单（逐项状态与证据）
- [`docs/REPLICATION.md`](docs/REPLICATION.md) — 视觉与交互复刻对照清单（含完成度计算）
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — 贡献指南
- [`CHANGELOG.md`](CHANGELOG.md) — 变更日志

## 免责声明

本项目是独立的第三方开源项目，与 Mojang Studios、Microsoft 及其关联公司**无关**，
未获得其认可、赞助或授权。Minecraft 是 Mojang Studios 的商标。

本项目前端方块图集与交互音效取自 Minecraft Java Edition 官方客户端的原版资产（版权归 Mojang Studios / Microsoft 所有，见[贴图来源与许可](#贴图来源与许可)），
不含官方代码；使用者需自行确保对这些资产及目标服务器的连接符合相应规则与所在地区的法律。

## License

[MIT](LICENSE)
