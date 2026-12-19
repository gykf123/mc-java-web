# mc-java-web — 浏览器内加入 Minecraft Java 服务器的开源项目

## 定位

面向**任意服主/开发者**的通用开源产品（不是给个人定制的私有脚本）：浏览器打开网页即可进入 MC Java 服务器，双后端形态——① VPS 上的 Node 网关（WS → TCP → MC），② 丢进 `plugins/` 即用的 Paper 插件中继。

仓库 `gykf123/mc-java-web`（public，main），本地 `/root/.nanobot/workspace/proj/mc-java-web`，git 身份 `gykf123 <gykf123@users.noreply.github.com>`。
HEAD `f915d6c` 已 push；此前 `362166f`（README 重写 + ACCEPTANCE/REPLICATION/BENCHMARK）→ `cd3bfac`（E2E 脚本 + `window.__MCWEB__` 句柄）→ `bc19e0b`。
CI：`f915d6c` 两条工作流均 success（run 50469754169 Pages、50469754145 Gateway；Gateway 无 Secrets 时 preflight 跳过部署）。

## 产品化整改要求（用户 2026-12-19 明确反馈，高优先级）

- **零个人定制**：README/示例/配置默认值/测试脚本不得把个人 GitHub 主页、个人域名、某台特定服务器当作唯一正确值；统一 `example.com` / `<your-server>` / `<your-domain>` 占位。作者信息只保留在 LICENSE 与仓库 About 各一处。
- **Quick Start 面向陌生人**：clone 后 5 分钟内跑起离线演示，再按步骤接自有服务器。四条路径：本地试玩 / 接入自有服务器 / 部署 VPS / Paper 插件零运维。
- **开源产品要素**：一句话定位 + 特性列表 + 徽章 + 截图/GIF + Quick Start + 配置参考表 + FAQ/排错 + `CONTRIBUTING.md` + `CHANGELOG.md` + LICENSE + 免责声明（与 Mojang 无关）。
- 仍待去个人化的位置（已 grep 定位）：`paper-plugin/pom.xml` 的 groupId `io.github.gykf123`、Java 包名 `io/github/gykf123/mcwebrelay/**`、`plugin.yml` 的 author/website、README 行 20/211/223 的 `gykf123.github.io` 与 clone URL（LICENSE 作者一处保留）。

## 架构与配置

- 前端：Vite + TS + Three.js（自研 mesher，Web Worker 网格化，相邻面剔除 + 按区块合并 geometry）。
- Node 网关 `gateway/src/`：`config.ts` 默认 MODE=offline、GATEWAY_HOST=0.0.0.0、GATEWAY_PORT=3001、ALLOWED_ORIGIN 两条 localhost:5173（过滤 `*`）、MAX_SESSIONS=32、MAX_WS_PAYLOAD=8192、RATE_LIMIT_PER_SECOND=120、RENDER_RADIUS=3、WORLD_SEED=20261218、MC_VERSION=1.20.4；`server.ts` 做 Origin 校验 403 + 令牌桶 + `/healthz`；`liveMode.ts` 区块队列 256，`chunk_request` 只回 `chunk_unavailable`，不伪造。
- 应用层协议（`gateway/src/protocol/messages.ts`）：C→S `hello/move/chat/block_set/viewport/chunk_request/ping`；S→C `welcome/chunk/players/player_move/player_leave/entity_delta/chat/block_set/teleport/health/gamemode/error/pong`。用户名 `^[A-Za-z0-9_]{3,16}$`，聊天 ≤256 字符，单帧 ≤8192。
- 部署件齐备：`docker-compose.yml`、`nginx/mc.conf`（Origin 白名单 map、`/ws` 反代、HSTS、`/healthz`、其余 404）、`.env.example`、`scripts/{probe-outbound,init-letsencrypt,render-nginx}.sh`、`.github/workflows/{deploy-pages,deploy-gateway}.yml`。
- `deploy-gateway.yml` 只在 `gateway/**`、`nginx/**`、`scripts/**`、`docker-compose.yml` 及自身变更时触发——纯 docs 提交不触发是预期行为，不是 bug。
- 文档：`docs/ARCHITECTURE.md`（方案 A/B/C/D、出站探测、DNS/TLS、跨域、第 9 节 Paper 插件）、`docs/ACCEPTANCE.md`、`docs/REPLICATION.md`（50 项，加权完成度 81%→84%）、`docs/BENCHMARK.md`、重写后的 `README.md`。

## 前端实现要点

- 规模：main.ts 447 / hud.ts 392 / controls.ts 462 / renderer.ts 441 / mesher.ts 203 / mesher.worker.ts 121 / client.ts 158 / atlas.ts 156 / style.css 477 行。
- 16 个方块 id 0–15、17 图集瓦片、HOTBAR `[3,2,1,10,8,9,6,4,15]`；`antialias:false`、NearestFilter 无 mipmap；程序化生成图集（仓库零二进制资源）；SVG 9-slice `border-image` 做按钮，SVG mask 做心/饥饿图标。
- 键位：WASD/空格/Shift 潜行/Ctrl 或 R 疾跑/1-9 与滚轮切栏/左键破坏右键放置（未锁定指针时首次左键先锁定）/T 或 Shift+/ 聊天/F3。
- 调试句柄 `window.__MCWEB__`：`controls`、`client`、`hud`、`renderer`、`worldReady`、`mode`、`chunkCount`、`getBlock(x,y,z)`、`breakBlock()`、`placeBlock()`、`locked`、`target`（**没有** `welcome`/`stats` 字段）。
- 渲染缺口（REPLICATION 用）：6 面固定 shade，**无平滑光照/阴影**；天空为渐变球 + Fog 60~120 + 水下雾 2~24；**无日月/昼夜/云/走路动画/手臂与手持模型/方块裂纹/粒子/音效**。

## Paper 插件形态（`paper-plugin/`）

- 构建：`JAVA_HOME=$PWD/.toolchain/jdk-21.0.13.1+2 mvn -o -q -s tools/maven-settings.xml -f paper-plugin/pom.xml package` → `paper-plugin/target/McWebRelay-0.1.0.jar`（236,973 B）。
- `plugin.yml`：version 0.1.0、`api-version: '1.20'`、命令 `/mcweb <link|status|reload>`、权限 `mcwebrelay.admin` 默认 op。
- `config.yml` 键：enabled / bind-address / port(8081) / public-host / public-port / public-frontend-url / allowed-origins / max-sessions(8) / rate-limit-per-second(60) / render-radius(3) / base-y(0) / chunk-interval-ticks(4) / notice。
- 启动日志打印「McWebRelay 浏览器中继已启动 / WebSocket 端点 / 在线体验链接 `https://mc.example.com?gateway=ws%3A%2F%2Fmc.example.com%3A8081` / 放行来源 / 最大会话」，拒绝非白名单 Origin。
- 插件帧格式（与网关不同）：chunk 为 `{type:'chunk', cx, cz, cols: base64(RLE)}`；welcome 含 `mode:'paper'`、`version`、`seed`、`chunkSize`、`worldHeight:128`、`baseY:0`、`player:{name,x,y,z}`。move 33ms 节流；未 hello 返回 `not_ready`；`move` 越界 `move_out_of_range`、`block_set` 越界 `block_out_of_range`。前端 `welcome.mode==='paper'` 时复用同一协议。
- 真实服务端验证已达成：本地 Paper 1.20.4（git-Paper-499）加载 jar，`scripts/test-paper-relay.mjs` 12/12 PASS，`frontend/e2e/paper-frontend.mjs` → `PAPER-FRONTEND-PASS`。临时实例已关闭。
- 前端直连 Paper 的 E2E 陷阱：低头 89° 时放置位落在玩家身体会被 `overlapsPlayer` 拦；必须 `controls.setPose` 移到空旷处、等 `onGround`、用 pitch 15~55 斜看地表（`hit.ny===1`）才能成功 `block_set`。

## 测试与基准（2026-12-19 实测，非估算）

- 前端 `npx vitest run` 35 项（chunk 7 / uv 6 / controls 13 / mesher 9）+ `npx tsc --noEmit` exit 0；网关 `npm test` 63 项（integration 20 / protocol 12 / world-gen 10 / security 11 / world 10）+ `npm run build` OK。
- 离线 E2E `frontend/e2e/smoke.mjs` 17/17 PASS：首屏 409ms、49 区块、W 前进 2.79 格、射线命中 `8,72,11 id=3`、破坏/放置 0→3、聊天回环、49 网格/57 draw calls、60.0 fps、零 pageerror。
- 基准 `frontend/e2e/bench.mjs`（SwiftShader，无 GPU）：1080p 首屏 232ms、60.0 FPS、59 draw calls、81466 三角形、47 geometry、JS 堆峰值 59.9MB；720p 174ms / 60.3 FPS；网关 RSS 峰值 100.9MB。产物 `.cache/bench/bench.json`。默认 `--use-gl=swiftshader`，`BENCH_HARDWARE_GL=1` 才用真实 GPU。
- `.cache/` 已 gitignore（含 `paper-test/`、bench/e2e 产物），不入库。

## 真实测试服

`jint.mcsh.gg` = `play.jint.cc.cd` :25565（MCServerHost，最大 20 人）。
- 2026-12-19 最新探测：protocol **769 = MC 1.21.4**，online 0/20，MOTD `Asleep — join to start the server`；TCP 246~385ms，`mc.ping` 823~2183ms。更早一次记录为 775，未复现。
- **空闲休眠**：加入后约 30 秒唤醒，连接/握手超时须 ≥60s 并重试。
- 离线模式，任意用户名可进；装了 AuthMe 类登录插件，进服后先在聊天框 `/register <密码> <密码>` 再 `/login <密码>`，之后才能移动/挖方块。凭据只放 `.env` 或环境变量。
- 网关已确认支持 1.21.4：`minecraft-protocol@1.68.0` 的 supportedVersions 含 1.21.4/1.21.5/1.20.4，`minecraft-data` 有 1.21.4（protocol 769，dataVersion 4189），`prismarine-chunk@1.41.0` 可 `prismarineChunk('1.21.4')`。
- 验证时动作克制：不破坏方块、不刷屏、不大量发包，测完正常断开。

## 未完成 / 待外部条件

- 真实链路「前端 → WSS → 网关 → TCP → 真实服」**尚未跑通**，不得声称通过。`mc.createClient` 探针 `webprobe` 在 `[+0.7s] TCP connected` 后 `[+6.2s] END chunks=0`，未收到 login；首探因 `hideErrors:true` 吞掉了原因，需用 `hideErrors:false` 抓 `error/end/close/kick_disconnect` 再决定重试策略。
- 免费 VPS 未申领（cloudflared 下载可达但未下载），临时邮箱未注册；VPS 凭据、域名 DNS、Pages 自定义域、AuthMe 账号仍「待用户提供」，文档用 `example.com` 占位。
- Paper 插件对真实服务端 TPS 的影响保留 ⏳。
