# mc-java-web — 浏览器内加入 Minecraft Java 服务器的开源项目

## 定位与产品化要求（用户 2026-12-19 明确反馈，长期有效）

面向**任意服主/开发者**的通用开源产品（不是给个人定制的私有脚本）：浏览器打开网页即可进 MC Java 服务器，双后端形态——① VPS 上的 Node 网关（WS → TCP → MC），② 丢进 `plugins/` 即用的 Paper 插件中继。

- **零个人定制**：README/示例/配置默认值/测试脚本不得把个人 GitHub 主页、个人域名、某台特定服务器当唯一正确值；统一 `example.com` / `<your-server>` / `<your-domain>` 占位。作者信息只保留在 LICENSE 与仓库 About。
- **Quick Start 面向陌生人**：clone 后 5 分钟内跑起离线演示；四条路径：本地试玩 / 接入自有服务器 / 部署 VPS / Paper 插件零运维。需要 `CONTRIBUTING.md`、`CHANGELOG.md`、配置参考表、FAQ/排错、截图、免责声明（与 Mojang 无关）。
- **工作方式（用户明示）**：小增量推进，完成一件就 commit + push 再做下一件；单 turn 不开多线；优先把「线上可玩」最小闭环落地（空转零 commit 会被批）。
- 仍待去个人化的位置（已 grep 定位）：`paper-plugin/pom.xml` 的 groupId `io.github.gykf123`、Java 包名 `io/github/gykf123/mcwebrelay/**`、`plugin.yml` 的 author/website、README 行 20/211/223 的 `gykf123.github.io` 与 clone URL（LICENSE 作者一处保留）；`.cache/verify/restart-gw.mjs` 默认 `ALLOWED_ORIGIN` 里的 `https://gykf123.github.io` 也要清。
- **线上体验整改（高优先级）**：线上演示页曾纯黑、点「加入世界」卡 12 秒（`resolveGatewayUrl()` 落到占位 `wss://api.example.com`）必须可玩 + 开始页 Minecraft 风格视觉重做（`frontend/src/hud/hud.ts` `buildOverlay()`，约 114–205 行；`frontend/src/style.css` 已有 9-slice 面板/`.mc-button`/`.mc-input`）；`frontend/src/main.ts` 的 `join()`/`handleStatus()` 是加本地兜底模式的位置。
- **安全/伦理**：README 中「观察者幽灵实体：不受饥饿/反作弊影响」被用户定性为外挂，必须删。整改方向：具名可审计实体、默认只读（`allow-block-edit=false`）、`/mcweb` 会话列表/踢出/开权限、文档新增「权限与透明度」节。

## 仓库与 CI

- 仓库 `gykf123/mc-java-web`（public，main），本地 `/root/.nanobot/workspace/proj/mc-java-web`，git 身份 `gykf123 <gykf123@users.noreply.github.com>`。
- commit 线：`bc19e0b` → `cd3bfac`（E2E 脚本 + `window.__MCWEB__`）→ `362166f`（README 重写 + ACCEPTANCE/REPLICATION/BENCHMARK）→ `f915d6c` → **`1ec5b5f` fix(gateway): live 模式适配休眠服务器与 1.21.4 协议**（最新）。
- 两条工作流：`deploy-pages.yml`（构建期读仓库变量 `VITE_GATEWAY_URL`；`gh variable set VITE_GATEWAY_URL -R gykf123/mc-java-web`）与 `deploy-gateway.yml`（只在 `gateway/**`、`nginx/**`、`scripts/**`、`docker-compose.yml` 及自身变更时触发；纯 docs 提交不触发是预期）。`1ec5b5f` 之后的 Pages run 50479289348 success。
- 仓库变量 `VITE_GATEWAY_URL` 目前指向临时隧道（serveo，见下）；serveo 域名会轮换，换隧道后要用 `.cache/verify/publish-gateway-var.sh` 重设并触发 Pages。

## 架构与配置

- 前端：Vite + TS + Three.js（自研 mesher，Web Worker 网格化，相邻面剔除 + 按区块合并 geometry）。
- Node 网关 `gateway/src/`：`config.ts` 默认 MODE=offline、GATEWAY_HOST=0.0.0.0、GATEWAY_PORT=3001、ALLOWED_ORIGIN 两条 localhost:5173（过滤 `*`）、MAX_SESSIONS=32、MAX_WS_PAYLOAD=8192、RATE_LIMIT_PER_SECOND=120、RENDER_RADIUS=3、WORLD_SEED=20261218、MC_VERSION=1.20.4（未提交改动里仍 1.20.4）；新增 `mcConnectTimeoutMs`（`MC_CONNECT_TIMEOUT_MS`，5s–180s，默认 60000）与 `debugUpstream`（`MC_DEBUG_UPSTREAM=1`）；`server.ts` 做 Origin 校验 403 + 令牌桶 + `/healthz` 并透传 `connectTimeoutMs`/`debugUpstream`。
- `liveMode.ts`（1ec5b5f + 未提交窗口修复）：可重连 `connect(s)`；`failHandshake()` 握手期断开/踢出/超时 → 3s 后重试（`maxRetries=2`），最终 `upstream_handshake_failed`；`ready` 门禁（未 ready 拒 move/chat/block_set，回 `not_ready`）；`hideErrors: !debugUpstream`；聊天文本走 `prismarine-nbt.simplify` + `prismarine-chat`（1.20.3+ `system_chat.content` / `kick_disconnect.reason` 是 anonymousNbt）。
- 应用层协议（`gateway/src/protocol/messages.ts`）：C→S `hello/move/chat/block_set/viewport/chunk_request/ping`；S→C `welcome/chunk/players/player_move/player_leave/entity_delta/chat/block_set/teleport/health/gamemode/error/pong`。用户名 `^[A-Za-z0-9_]{3,16}$`，聊天 ≤256 字符，单帧 ≤8192；`block_set` 坐标范围放宽为 `|x|,|z| ≤ 30000000`、`-64 ≤ y ≤ 320`。
- 1.21.4 写包字段（实测踩坑）：`position_look` 用 `flags`（位掩码，无 `onGround`）；`block_dig` status/location/face/sequence；`block_place` 需 `worldBorderHit`；`chat_message` 需 `signature/timestamp/salt/offset/acknowledged`，命令走 `chat_command{command}`；`minecraft-protocol@1.68.0` + `prismarine-chunk@1.41.0` 支持 1.20.4/1.21.4/1.21.5。
- 部署件齐备：`docker-compose.yml`、`nginx/mc.conf`（Origin 白名单 map、`/ws` 反代、HSTS、`/healthz`）、`.env.example`、`scripts/{probe-outbound,init-letsencrypt,render-nginx}.sh`。
- 文档：`docs/ARCHITECTURE.md`（方案 A/B/C/D、出站探测、DNS/TLS、跨域、第 9 节 Paper 插件 9.3/9.4 世界窗口约定）、`docs/ACCEPTANCE.md`、`docs/REPLICATION.md`（50 项，加权 81%→84%）、`docs/BENCHMARK.md`、`README.md`。

## 前端实现要点

- 规模：main.ts 447 / hud.ts 392 / controls.ts 462 / renderer.ts 441 / mesher.ts 203 / mesher.worker.ts 121 / client.ts 158 / atlas.ts 156 / style.css 477 行。
- 16 个方块 id 0–15、17 图集瓦片、HOTBAR `[3,2,1,10,8,9,6,4,15]`；`antialias:false`、NearestFilter 无 mipmap；程序化生成图集（仓库零二进制资源）；SVG 9-slice 做按钮。
- 世界尺寸硬编码：`frontend/src/world/blocks.ts` `WORLD_HEIGHT=128`、`chunk.ts` `decodeChunkPayload` 要求 chunk payload 长度恰为 `16*16*128=32768`（不符返回 `null`），前端忽略 `welcome.worldHeight/minY`。改世界高度必须同时改 `blocks.ts`/`chunk.ts`/mesher/worker/tests。
- 键位：WASD/空格/Shift 潜行/Ctrl 或 R 疾跑/1-9 与滚轮切栏/左键破坏右键放置（未锁定指针时首次左键先锁定）/T 或 Shift+/ 聊天/F3。
- 调试句柄 `window.__MCWEB__`：`controls`、`client`、`hud`、`renderer`、`worldReady`、`mode`、`chunkCount`、`getBlock(x,y,z)`、`breakBlock()`、`placeBlock()`、`locked`、`target`（没有 `welcome`/`stats`）。
- `frontend/src/net/client.ts` `resolveGatewayUrl()` 优先级：`?gateway=` > `VITE_GATEWAY_URL` > `wss://<当前主机>:3001`；构建 `base: './'`。
- 渲染缺口：6 面固定 shade，无平滑光照/阴影；天空为渐变球 + Fog 60~120 + 水下雾 2~24；无日月/昼夜/云/走路动画/手臂与手持模型/方块裂纹/粒子/音效。

## 真实链路验证（2026-12-19 已跑通，证据在 `.cache/`，不入库）

- 测试服 `jint.mcsh.gg` = `play.jint.cc.cd` :25565（MCServerHost，最大 20 人）：protocol **769 = MC 1.21.4**，离线模式任意用户名可进；**空闲休眠**，加入后约 30 秒唤醒，需 `MC_CONNECT_TIMEOUT_MS ≥ 60000` + 重试；装了 AuthMe 类登录插件，进服先在聊天框 `/register <密码> <密码>` 再 `/login <密码>` 才能移动/挖方块（凭据只放本地 env，禁止入库/写日志）。验证时动作克制：不破坏方块、不刷屏、正常断开。
- 本机 live 网关：`127.0.0.1:3002`（重启脚本 `.cache/verify/restart-gw.mjs [offline|live]`，live 带 `MC_HOST=jint.mcsh.gg MC_PORT=25565 MC_VERSION=1.21.4 MC_CONNECT_TIMEOUT_MS=90000`，日志 `.cache/run/gw-live.log`）。握手约 6s 进 play，60s 内 `chunks=213`。
- 线上 Pages 全流程 E2E `.cache/verify/live-pages.mjs` **6/6 PASS**（进入世界 3 区块 1890ms、画面非黑、WASD 移动、60fps、无 console 错误），产物 `.cache/e2e/live-pages.png|json`。
- 免费隧道是**临时后端**（无 VPS 时的替代）：**serveo 可用**（`.cache/verify/start-serveo.sh`，URL 写 `.cache/run/serveo-url.txt` 并拷到 `.cache/run/active-tunnel.txt`，pid 在 `.cache/run/serveo.pid`，日志 `.cache/run/serveo.log`）；pinggy 对浏览器 UA 的 WS 升级返回 200 + "Caution" HTML 插页（不可用）；localhost.run 免费层限速；cloudflared quick tunnel 429（二进制已下 `.cache/bin/cloudflared`）。README 须标注隧道为临时、域名会轮换；正式 VPS（Koyeb/Render/Fly 等免费层）仍未申领，VPS 凭据/域名 DNS/Pages 自定义域仍「待用户提供」。

## 落地（穿地）bug 与未提交改动

- 已修（未提交）：live 模式曾按 `LIVE_MIN_Y=-64` / 384 高编码区块，前端只认 128 高 → `decodeChunkPayload` 返回 null → 体素全空 → 玩家从 y≈73 穿地坠到 -82（`.cache/e2e/ground-check.json` 中 `onGround:false`、脚下恒 0）。修法：`liveMode.ts` 新增 `export const LIVE_WINDOW = { baseY: 0, height: WORLD_HEIGHT(128), minY: 0 }`，`welcome` 发 `worldHeight:128 / minY:0`，`blocksToVoxels(chunk, LIVE_WINDOW.minY, LIVE_WINDOW.height)`；`LIVE_WORLD` 改为 `{upstreamMinY:-64, upstreamHeight:384, minY:0, height:128, baseY:0, chunkSize, seaLevel}`（上游仍建 384 高 prismarine-chunk）。与 Paper 插件窗口约定（`baseY=0`、128 层）一致。
- `gateway/test/protocol.test.ts` 新增 describe「live 模式转发给前端的区块窗口」3 用例；`test/protocol.test.ts` y 越界断言改为 y=321 / y=-65。网关 `npx vitest run` **66/66 PASS**（5 文件），`npx tsc -p tsconfig.json` OK。
- 未提交文件（相对 `1ec5b5f`）：`gateway/src/modes/liveMode.ts`、`gateway/src/config.ts`、`gateway/src/protocol/messages.ts`、`gateway/src/server.ts`、`gateway/test/protocol.test.ts`（dist 已重编）。
- 待做：起前端 preview（`cd frontend && npx vite preview --host 127.0.0.1 --port 4173`）连 live 3002 跑 `.cache/verify/ground-check.mjs` 回归（期望 `STABLE`、`onGround:true`）→ 提交（如 `fix(gateway): live 模式只转发 0..127 区块窗口，修复穿地`）+ push。

## 测试与基准（2026-12-19 实测，非估算）

- 前端 `npx vitest run` 35 项（chunk 7 / uv 6 / controls 13 / mesher 9）+ `npx tsc --noEmit` exit 0；网关 `npm test` 66 项（integration 20 / protocol 15 / world-gen 10 / security 11 / world 10）。
- 离线 E2E `frontend/e2e/smoke.mjs` 17/17 PASS：首屏 409ms、49 区块、W 前进 2.79 格、射线命中 `8,72,11 id=3`、破坏/放置 0→3、聊天回环、49 网格/57 draw calls、60.0 fps、零 pageerror。
- 基准 `frontend/e2e/bench.mjs`（SwiftShader 无 GPU）：1080p 首屏 232ms、60.0 FPS、59 draw calls、81466 三角形、47 geometry、JS 堆峰值 59.9MB；720p 174ms / 60.3 FPS；网关 RSS 峰值 100.9MB。产物 `.cache/bench/bench.json`。`BENCH_HARDWARE_GL=1` 才用真实 GPU。
- `.cache/` 已 gitignore，不入库。

## Paper 插件形态（`paper-plugin/`）

- **架构已改判（用户原话：「这个改法还是插件里的玩家，而不是插件作为中继，玩家真实链接」）**：插件是**纯协议中继**——WS ↔ 内嵌 MC 协议客户端 ↔ 真实 TCP 登录 `127.0.0.1:<server-port>`（handshake/login/play 离线模式），服务端看到的就是真实玩家连接；区块/移动/挖放/聊天原始包能透传就不解析；可评估 MCProtocolLib（GeyserMC，支持 1.20.x/1.21.x）；保留 Origin 白名单/限流/会话上限/`/mcweb` 管理；文档删除所有「幽灵实体/观察者」表述，统一写「中继玩家即真实玩家」「同一套协议转发内核」。**先改 `docs/ARCHITECTURE.md` 第 9 节再动 Java 代码。**
- 现状：Java 代码仍是旧的「观察者会话 + ServerBridge/ChunkCodec」形态（`RelaySession.java`、`ServerBridge.java`、`net/RelayServer.java`、`net/Protocol.java`、`world/ChunkCodec.java`、`world/PaletteMapper.java`、`McWebRelayPlugin.java`、`RelayConfig.java`），待按上述重写；旧形态曾验证（Paper 1.20.4 build 499 加载 jar、`scripts/test-paper-relay.mjs` 12/12、`frontend/e2e/paper-frontend.mjs` PASS），重写后须重测。
- 构建：`JAVA_HOME=$PWD/.toolchain/jdk-21.0.13.1+2 mvn -o -q -s tools/maven-settings.xml -f paper-plugin/pom.xml package` → `paper-plugin/target/McWebRelay-0.1.0.jar`。
- 旧实现的常量与配置（重写时沿用世界窗口约定）：`Protocol.BASE_Y=0`、`WORLD_HEIGHT=128`、`minY=0`；`plugin.yml` version 0.1.0、`api-version: '1.20'`、命令 `/mcweb <link|status|reload>`、权限 `mcwebrelay.admin` 默认 op；`config.yml` 键：enabled / bind-address / port(8081) / public-host / public-port / public-frontend-url / allowed-origins / max-sessions(8) / rate-limit-per-second(60) / render-radius(3) / base-y(0) / chunk-interval-ticks(4) / notice；启动日志打印 WebSocket 端点与「在线体验链接 `https://mc.example.com?gateway=ws%3A%2F%2Fmc.example.com%3A8081`」。
- 前端直连 Paper 的 E2E 陷阱：低头 89° 时放置位落在玩家身体会被 `overlapsPlayer` 拦；必须 `controls.setPose` 移到空旷处、等 `onGround`、用 pitch 15~55 斜看地表（`hit.ny===1`）才能成功 `block_set`。
- 旧形态的插件帧格式（chunk 为 `{type:'chunk', cx, cz, cols: base64(RLE)}`、welcome 带 `mode:'paper'`）与网关协议不同；重写为透传后需重新定义前端侧的 paper 模式协议并同步 `welcome.mode==='paper'` 分支。

## 其它待办（顺序）

1. 落地 bug 回归 + 提交推送（见上）。
2. 去个人化（groupId/包名/plugin.yml/README/脚本默认值）。
3. 补 CONTRIBUTING.md、FAQ/排错、配置参考表、四条 Quick Start、免责声明；版本矩阵更正为 1.21.4 = protocol 769（README 现写 775 需改）。
4. 前端本地兜底模式 + 开始页视觉重做。
5. Paper 插件纯协议中继重写（先改 ARCHITECTURE.md 第 9 节）+ 插件安全整改（具名会话、默认只读、`/mcweb` 会话管理）。
6. 正式 VPS 部署（免费层或用户提供）替换 serveo 临时隧道。
