# 架构设计 / Architecture

> 目标：用户在浏览器打开自有域名网页，输入服务器地址/端口与账号，即可像官方客户端一样进入 Minecraft Java 服务器。
> 文档状态：M1 调研选型。VPS / 域名 / 测试服务器由用户提供，未提供的分支明确标注「待用户提供」，不伪装。

---

## 1. 方案选型与取舍

### 1.1 为什么必须有后端网关
浏览器没有裸 TCP 能力，而 Minecraft Java 协议是 **TCP + RSA 加密 + zlib 压缩 + 变长分包**。
浏览器唯一能做的对外长连接是 WebSocket / WebRTC(DataChannel)。因此：

- 前端**不能直接**连 MC 服务器；
- 必须有一个能发起 TCP 的后端网关，完成登录握手、加密、压缩、编解码，再把协议事件转成 WebSocket 消息推给前端；
- 前端只负责渲染与输入，是「瘦客户端」。

### 1.2 四种备选方案对比

| 方案 | 前端 | 后端 | 优点 | 缺点 | 结论 |
|---|---|---|---|---|---|
| **A. Pages 前端 + VPS Node 网关**（主方案） | GitHub Pages 静态站 | VPS 上 Node + `minecraft-protocol` | 前端全球 CDN、免运维；网关只做协议桥接，职责单一 | 需要 VPS、域名、DNS、TLS | ✅ 采用 |
| **B. 全托管 VPS**（回退） | Nginx 同机托管静态站 | 同机 Node 网关 | 不依赖 Pages 自定义域；部署简单 | 静态资源无 CDN、带宽受 VPS 限制 | ⚠️ Pages 自定义域受限时回退 |
| **C. 离线演示模式**（无 VPS 分支） | 同 A | 网关内置世界 + 本地机器人，不连真实服务器 | 无需 VPS / 域名即可完整验收渲染与交互 | 不是真实服务器连接 | ✅ 作为默认可运行模式，显著标注 |
| **D. Paper 插件形态中继** | 同 A（同一套前端） | 插件 jar 放进 Paper `plugins/`，与服务端同进程 | 腐竹无需 VPS/额外部署，重启即完成；内网直读区块，无出站问题 | 仅适用于 Paper/Purpur 等价服务端（含插件体系） | ✅ 已实现（见第 9 节） |

**取舍**：主方案 A 保证真实连接能力；在 VPS 未就绪时，默认以 **C 离线演示模式** 运行，让前端/交互/HUD/性能可被真实验收，页面显著位置标注「非真实服务器连接」，**禁止伪装**。

### 1.3 VPS 资源需求（最低）
- CPU 1 核、内存 ≥512MB（网关侧 zlib 解压与协议解析走 `worker_threads`，避免阻塞事件循环）。
- 出站 TCP 到你目标 MC 服务器端口（默认 25565）必须可达。
- 防火墙仅开 22 / 80 / 443。

---

## 2. VPS 出站端口探测结论

> **待用户提供 VPS 后执行**。探测命令与判定标准先写在这里，凭据到位后填入实测结果。

```bash
# 在 VPS 上执行（DOMAIN / MC_HOST / MC_PORT 由用户提供）
nc -vz <MC_HOST> <MC_PORT>
curl -v telnet://<MC_HOST>:<MC_PORT>
```

判定：
- 两条命令任一能连上 → 出站可达，走真实 MC 连接模式。
- 都被拒绝 / 超时 → 商家封端口或限出站 → **降级为离线演示模式**，在 `docs/ARCHITECTURE.md` 与页面显著位置记录原因，禁止伪装真实连接。

| 项 | 值 | 状态 |
|---|---|---|
| MC_HOST | 待用户提供 | ⏳ |
| MC_PORT | 待用户提供（默认 25565） | ⏳ |
| VPS 出站 TCP 结论 | 未探测 | ⏳ 待 VPS |

---

## 3. 域名与 TLS 规划

> `DOMAIN` 由用户提供，仓库与代码里只用占位 `example.com`，真实值走 GitHub Actions Secrets / VPS `.env`。

| 记录 | 类型 | 指向 | 用途 |
|---|---|---|---|
| `mc.example.com` | CNAME | `<user>.github.io` | Pages 前端（自定义域，需 TXT 验证所有权） |
| `api.example.com` | A | VPS 公网 IP | 网关 WSS 入口（Nginx 反代） |

TLS：
- Pages 侧：自定义域自动签发 HTTPS。
- VPS 侧：Nginx + certbot 为 `api.example.com` 签 Let's Encrypt 证书；网关只走 WSS，不裸 WS。
- DNS 配置步骤与 Pages 自定义域绑定步骤写入根目录 `README.md`。

---

## 4. 部署拓扑

```
  [玩家浏览器]  https://mc.example.com
        │  渲染(Three.js) + 输入(WASD/鼠标锁定)
        │  wss://api.example.com  (跨域 WSS, 带 Origin 白名单)
        ▼
  ┌───────────────────── VPS ─────────────────────┐
  │  Nginx (443 TLS)                              │
  │    ├─ /         → 静态前端(回退方案B时)        │
  │    └─ /mc       → 反代 localhost:3001 的 WS   │
  │  Origin 校验：仅放行 https://mc.example.com    │
  │  ┌─────────────────────────────────────────┐  │
  │  │ Node 网关 (minecraft-protocol)          │  │
  │  │  - 每会话: WS <-> TCP 双端状态           │  │
  │  │  - worker_threads: zlib + 协议解析       │  │
  │  │  - 并发/内存上限, 流式区块转发           │  │
  │  └──────────────┬──────────────────────────┘  │
  └─────────────────┼─────────────────────────────┘
                    │ 出站 TCP 25565
                    ▼
         [Minecraft Java 服务器]  (或离线演示：内置世界+本地机器人)

  前端主发布：GitHub Actions → actions/deploy-pages → mc.example.com
```

---

## 5. 跨域方案（严格白名单）

- 前端在 `https://mc.example.com`，网关在 `wss://api.example.com`，属于跨域 WSS。
- **禁止** `Access-Control-Allow-Origin: *`。
- Nginx 配置 CORS 白名单仅允许 `https://mc.example.com`。
- 网关在 WebSocket 升级阶段校验 `Origin` 头，只放行白名单来源，其他来源直接拒绝（HTTP 403）。

```nginx
# nginx 片段（详见 nginx/mc.conf）
map $http_origin $allowed_origin {
    default "";
    "https://mc.example.com" "https://mc.example.com";
}
```

---

## 6. 协议与版本

- 使用 `minecraft-protocol` 处理登录、加密、压缩、编解码。
- 至少支持 1.20.x；README 维护「已验证版本矩阵」，不支持版本在登录前明确提示。
- 登录：离线（offline）模式为必须；正版 Microsoft 登录为高难度可选，且只在网关侧完成，token/密钥不进前端与仓库。

---

## 7. 凭据与零密钥原则

| 变量 | 用途 | 来源 |
|---|---|---|
| `VPS_HOST` / `VPS_USER` / `VPS_PORT` | SSH 部署 | GitHub Secrets / VPS `.env` |
| `VPS_SSH_KEY` | SSH 私钥 | GitHub Secrets（**绝不入库**） |
| `DOMAIN` | 域名 | GitHub Secrets / `.env` |
| `MC_HOST` / `MC_PORT` | 目标 MC 服务器 | VPS `.env` |

- `.env` 已在 `.gitignore`；仓库零密钥。
- 私钥/token/密码不出现在代码、README、commit message、日志或提示词。

---

## 8. 当前进度与阻塞

- ✅ M1 选型完成：主方案 A + 回退 B + 离线演示 C + Paper 插件中继 D。
- ✅ 网关核心（离线演示/真实服务器双模式、Origin 白名单、令牌桶限速、chunk_request）。
- ✅ 前端渲染骨架（Three.js、Worker 网格化、控制、HUD）。
- ✅ Nginx / Docker compose / 两条 Actions / VPS 运维脚本。
- ✅ Paper 插件形态中继（源码 + 可构建 jar，见第 9 节）。
- ✅ Paper 插件**真实服务端运行时验收**：本地 Paper 1.20.4 (build 499) 加载 `McWebRelay-0.1.0.jar`，控制台打印中继端点与体验链接；WS 集成测试 12/12 PASS，前端（Vite dev）经 `?gateway=ws://127.0.0.1:8081` 直连插件完成 进入世界 → 移动 → 挖掘 → 放置 → 聊天（`PAPER-FRONTEND-PASS`，截图 `.cache/paper-test/frontend.png`）。
- ✅ Paper 插件**纯协议中继**：插件进程内真实 TCP 登录，服务端日志出现具名玩家 `joined the game` / `logged in with entity id`；重跑 `scripts/test-paper-relay.mjs` 12/12 PASS，日志协议异常计数 0。
- ✅ **真实服务器链路验收**：Cloudflare 命名隧道 `wss://<tunnel-host>/ws` → 本机 Node 网关 3001 → 真实 1.21.4 离线模式服务器（protocol 769），进服 / 聊天 / `/register` + `/login` / 移动 / 挖掘放置均通过；iPad Safari 真机可玩。
- ✅ 快捷栏完全由服务器背包协议驱动（`window_items` / `set_slot` / `set_cursor_item`），无硬编码物品。
- ⏳ 待用户提供：自有 VPS 凭据、域名与 DNS 接入 → `mc.<domain>` / `api.<domain>` 部署分支暂停（真实链路已用免费隧道验证）。
- ⏳ 待观测：插件对真实 Paper 服务端 TPS 的影响（仅本地 1 会话、view-distance=4 下验证，未做多会话压测）。

---

## 9. Paper 插件形态中继（方案 D）

### 9.1 形态与部署

形态：「纯协议中继」——插件在进程内用一套手写的 MC 协议客户端，通过 TCP 向 `127.0.0.1:<server-port>`
发起真实的 MC 登录（handshake → login → configuration → play），服务端看到的是一个真实登录的具名玩家
（在服务器列表/在线人数/权限插件里与普通客户端一致）。浏览器侧只连插件的 WebSocket 端点，前端无需改动。

安全默认不变：`allow-block-edit: false`（浏览器会话默认只读），Origin 精确白名单、令牌桶限速、会话上限全部保留。

> **实现状态（已完成）**：纯协议中继已实现并在本地真实 Paper 1.20.4 (build 499) 上验证通过
> （`scripts/test-paper-relay.mjs` 12/12 PASS，`frontend/e2e/paper-frontend.mjs` PASS，服务端日志无协议异常）。
> 下文描述的是已落地的实现；验证记录见 §9.7。

架构：

```
浏览器 https://mc.example.com
  │  wss://<服务器域名或 IP>:<relay-port>  (前面可由 Nginx 终止 TLS)
  ▼
Paper 进程
  └─ McWebRelayPlugin (onEnable)
       ├─ WS 中继端点（Origin 白名单 / 限流 / 会话上限）
       └─ 每会话：内嵌 MC 协议客户端 ── TCP 127.0.0.1:<server-port> ──▶ 本服
                                  （真实具名玩家登录，走原版登录/加密/压缩）
```

插件侧包结构（`paper-plugin/src/main/java/dev/mcweb/relay/`）：

```
Paper 进程
  ├─ McWebRelayPlugin (onEnable：建 RelayServer，打印体验链接，/mcweb 命令)
  ├─ net/RelayServer  (org.java_websocket，内嵌端口，默认 8081；Origin 白名单/限流/会话上限)
  │    └─ net/RelaySession (每浏览器一条 WS：应用层 JSON 协议 ↔ 上游 MC 包)
  ├─ mc/McClient     (每会话一条 TCP 到 127.0.0.1:<server-port>：帧编解码 + zlib + 登录状态机)
  ├─ mc/VarInt、mc/Nbt  (手写 VarInt/帧/字符串/NBT 最小实现)
  ├─ world/ChunkCodec、world/PaletteMapper (真实 map_chunk → 128 高窗口 RLE+base64)
  └─ ServerBridge (轻量：供 /mcweb 状态与广播辅助，不再承担协议职责)
```

数据流（每个浏览器会话）：
- 浏览器 `hello` → 建上游 TCP、握手（`protocol = 765`（1.20.4）、`next = 2`）、`login_start(username)` → 收到 `compress` 后启用 zlib → 回 `login_acknowledged` →
  configuration 阶段：忽略 `registry_data`，回 `finish_configuration`，回显 `keep_alive` → 进入 play。
- 上游 `map_chunk` / `chunk_batch_start|finished` / `block_change` / `multi_block_change` / `unload_chunk` → 转成前端已有的 `chunk` / `block_set` JSON 帧。
- 浏览器 `move` → `position_look`；`chat`（`/` 开头走 `chat_command`，否则 `chat_message`）；`block_set` → `block_dig` + `block_place`（只读时回 `error: read_only`）。
- 上游 `system_chat` / `player_chat` → `chat` 帧；`update_health` → `health`；`login`/`respawn` → `welcome.gamemode` 等。

限制：WS 端点本身仍受 `allowed-origins`、`max-sessions`、令牌桶限制；`allow-block-edit=false` 时浏览器只能看与聊天。

腐竹只需：
1. 把 `McWebRelay-0.1.0.jar` 拷到 Paper 服务器的 `plugins/` 目录；
2. 重启服务器（或 `/reload confirm`，不推荐重载）；
3. 控制台会打印醒目的横幅与可点击的「在线体验链接」（含前端 URL + 中继 WS 地址）；
4. 玩家打开该链接、输入昵称即可加入。

无需 VPS 网关、无需修改服务端配置文件、无需在服务器上装 Node。

### 9.2 构建

```bash
# 需要一个 JDK 17+ 与 Maven 3.9+
mvn -f paper-plugin/pom.xml package
# 产物：paper-plugin/target/McWebRelay-0.1.0.jar
# 若默认中央仓库访问慢，可用仓库内 settings（本地仓库固定到项目 .cache/m2）：
mvn -s tools/maven-settings.xml -f paper-plugin/pom.xml package
```

- `paper-api` 与 `gson` 为 `provided`（由 Paper 服务端提供）；
- `Java-WebSocket` 被 shade 进 jar（Paper 插件类加载器看不到第三方库）；
- `pom.xml` 的仓库为 `https://repo.papermc.io/repository/maven-public/`（聚合仓库，含 snapshots）。

### 9.3 配置（`plugins/McWebRelay/config.yml`，首次启动生成）

| 键 | 默认（`config.yml` 出厂值） | 说明 |
|---|---|---|
| `enabled` | `true` | 是否启用中继 |
| `bind-address` | `0.0.0.0` | 监听网卡；前面挂 Nginx 时建议改 `127.0.0.1` |
| `port` | `8081` | 插件监听的 WS 端口（仅需对内网/反代开放） |
| `public-host` | `mc.example.com` | 印在体验链接里的对外主机名（Nginx 反代入口） |
| `public-port` | `8081` | 印在体验链接里的对外端口（经 Nginx + TLS 时改 `443`） |
| `public-frontend-url` | 空（回退 `https://mc.example.com`） | 体验链接的前端地址，部署自己的前端后必改 |
| `allowed-origins` | `http://localhost:5173`、`http://127.0.0.1:5173` | 前端 Origin 精确白名单，**禁止通配**；留空回退到这两条本地来源 |
| `max-sessions` | `8` | 最大并发浏览器会话 |
| `rate-limit-per-second` | `60` | 单会话令牌桶速率 |
| `render-radius` | `3` | 区块推送基准视距（1–8） |
| `base-y` | `0` | 区块窗口基座；与前端 128 高/0 起点对齐，**保持 0** |
| `chunk-interval-ticks` | `4` | 每多少 tick 给每会话发一块（主线程编码，避免卡 TPS） |
| `notice` | 中继模式说明文本 | 展示在 HUD 公告条 |
| `allow-block-edit` | `false` | 是否允许浏览器会话挖/放方块。**默认只读**，服主显式开启后才生效 |

### 9.4 与 Node 网关协议的兼容性

插件复用同一套应用层 JSON 协议（`hello/move/chat/block_set/viewport/chunk_request/ping` 与 `welcome/chunk/players/player_move/player_leave/chat/block_set/teleport/health/gamemode/error/pong`），前端无需区分后端形态，只看 `welcome.mode === 'paper'`。

两处差异（诚实说明）：
- `welcome` 额外带 `baseY`/`fullHeight`；`baseY` 默认 0，使前端坐标 == 世界坐标；世界 y<0 的深层不发送。
- 纯协议中继后浏览器会话在服务端就是一个真实登录的离线模式玩家（用户名由浏览器 `hello` 决定），
  因此占用服务端玩家名额，并受服务端自身规则（AuthMe 等登录插件、白名单、权限）约束——
  这正是预期行为：服主可用服务端插件正常管理这些连接。

### 9.5 安全约束

- WS 升级阶段校验 `Origin`，不匹配直接关闭（1008）；空 Origin 也拒绝。
- 超过 `max-sessions` 拒绝（1013）；单帧 ≤ 8192 字节；令牌桶限速。
- **默认只读**：`allow-block-edit` 出厂 `false`，浏览器会话的 `block_set` 一律回 `error: read_only`，不修改世界；服主理解风险后才显式开启。
- 仅有 `/mcweb <link|status|reload>` 一个运维命令，权限 `mcwebrelay.admin` 默认 OP。
- 默认只监听所有网卡；生产建议把 `port` 绑到内网或仅用防火墙放行反代入口。

### 9.6 权限与透明度

- 浏览器会话在服务端**不是**隐身实体，不存在「绕过反作弊/饥饿」的设计目标；它就是一个受中继约束的普通连接。
- 会话上限与限速对每个浏览器会话独立生效，超限拒绝。
- 中继动作仅限协议允许的移动/视角/聊天；方块编辑默认关闭。
- 文档与配置中不提供任何规避服务端规则的能力；服主可随时用 `/mcweb status` 查看会话数并停用插件。

### 9.7 限制与诚实说明

- **仅 Paper / Purpur / 兼容 Bukkit 插件的服务端**可用。Vanilla、Fabric、Forge、Velocity/BungeeCord 代理无插件体系，需使用方案 A 的 Node 网关。
- 需要服务端能接受额外监听端口（`port`）；若托管商只给单端口，需要把中继端口反向代理到同一 443 的不同路径（当前 Nginx 配置按独立端口/域名，需按部署环境调整）。
- 运行时验证已在本地真实 Paper 1.20.4 (build 499) 完成（离线模式 `online-mode=false`、`port=25599`、`view-distance=4`、`plugins/McWebRelay-0.1.0.jar`）：
  - 控制台启动日志打印中继 WebSocket 端点与醒目的「在线体验链接」；
  - 纯协议中继：插件在进程内向 `127.0.0.1:25599` 发起真实 TCP 登录，服务端日志出现该具名玩家进服记录（不再是「幽灵实体」）；
  - `scripts/test-paper-relay.mjs` 连 `ws://127.0.0.1:8081`：Origin 拒绝、握手、`welcome.mode=paper`、真实区块流（11 块）、`move` 广播与越界拒绝、聊天经 Paper 广播回环、未 `hello` 返回 `not_ready`、`block_set` 越界返回 `block_out_of_range` —— **12/12 PASS**；
  - `frontend/e2e/paper-frontend.mjs`（Chromium + SwiftShader，`?gateway=ws://127.0.0.1:8081`）：`mode=paper`、≥11 区块、挖掘后目标方块 `afterBreak=0`、放置后 `afterPlace=3`、聊天可见、零 pageerror —— **PAPER-FRONTEND-PASS**；
  - 服务端 `logs/latest.log` 中「协议异常 / 未知 NBT / 解析失败」计数为 0。
- 未验证项：多会话并发下插件对服务端 TPS 的影响、真实公网 TLS 反代（需域名/VPS）、`online-mode=true` 服务端（离线登录会被拒，插件会明确报错并提示改用方案 A）。
- 测试资源说明：本地 Paper 服务端为临时验证实例（`online-mode=false`，`view-distance=4`），验收后已停止；未对真实玩家服务器做破坏性测试。

