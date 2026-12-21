# mc-java-web — 浏览器内加入 Minecraft Java 服务器的开源项目

## 定位与产品化要求（用户 2026-12-19 明确反馈，长期有效）

面向**任意服主/开发者**的通用开源产品（不是给个人定制的私有脚本）：浏览器打开网页即可进 MC Java 服务器，双后端形态——① VPS 上的 Node 网关（WS → TCP → MC），② 丢进 `plugins/` 即用的 Paper 插件中继。

- **零个人定制**：README/示例/配置默认值/测试脚本不得把个人 GitHub 主页、个人域名、某台特定服务器当唯一正确值；统一 `example.com` / `<your-server>` / `<your-domain>` 占位。作者信息只保留在 LICENSE 与仓库 About。
- **Quick Start 面向陌生人**：clone 后 5 分钟内跑起离线演示；四条路径：本地试玩 / 接入自有服务器 / 部署 VPS / Paper 插件零运维。需要 `CONTRIBUTING.md`、`CHANGELOG.md`、配置参考表、FAQ/排错、截图、免责声明（与 Mojang 无关）。
- **工作方式（用户明示）**：小增量推进，完成一件就 commit + push 再做下一件；单 turn 不开多线；优先把「线上可玩」最小闭环落地（空转零 commit 会被批）。
- 仍待去个人化的位置（已 grep 定位）：README 行 20/211/223 的 `gykf123.github.io` 与 clone URL（LICENSE 作者一处保留）；`.cache/verify/start-gw-3001.mjs` 默认 `ALLOWED_ORIGIN` 里的 `https://gykf123.github.io` 也要清。**Paper 插件侧已完成去个人化**（commit `0e2a248`）：groupId `dev.mcweb`、包路径 `dev/mcweb/relay/**`、`plugin.yml` `authors: [mc-web contributors]`、website `https://github.com/example/mc-java-web`、主类 `dev.mcweb.relay.McWebRelayPlugin`。
- **开始页视觉（2026-12-20 已修复并上线，commit `c263107`）**：线上黑底+默认表单的**根因是 `frontend/src/style.css` 从未被入口引入**（构建产物 `dist/index.html` 没有 `<link rel=stylesheet>`）→ `main.ts` 顶部加 `import './style.css'`。同时重做开始页：像素泥土材质背景+天光、30px 石质渐变立体标题、`.badges`（`Java 1.20.x / 1.21.x`）、`#join-progress` 扫描进度条（`setJoinStatus` 文本以 `…` 结尾时显示，报错/隐藏 overlay 时收起）、错误提示红边黑底块、页脚三行、520px 移动端断点；`hud.ts` 新增 `joinProgress` 字段。线上实测（`.cache/verify/pages-startshot.mjs` → `.cache/e2e/pages-startpage.png|json`）：http 200、`cssLoaded=1`、`titleSize=30px`、9-slice `border-image` 生效、零页面错误。**仍待**：`resolveGatewayUrl()` 落到占位 `wss://api.example.com` 时点「加入世界」会卡 12 秒，需加本地兜底/明确报错（`main.ts` 的 `join()`/`handleStatus()`）。
- **安全/伦理（已落地，commit `562b158`）**：README 中「观察者幽灵实体：不受饥饿/反作弊影响」被用户定性为外挂，已删。整改已做：Paper 插件新增 `allow-block-edit`（默认 false，`block_set` 回 `error: read_only`）、`notice` 文案改诚实描述、`docs/ARCHITECTURE.md` 9.1 加「现状（诚实标注）」+ 目标纯协议中继图、9.5/9.7 明确默认只读与权限透明度、README 架构图与限制段同步。仍待：`/mcweb` 会话列表/踢出/开权限。

## 仓库与 CI

- 仓库 `gykf123/mc-java-web`（public，main），本地 `/root/.nanobot/workspace/proj/mc-java-web`，git 身份 `gykf123 <gykf123@users.noreply.github.com>`。
- commit 线：`bc19e0b` → `cd3bfac`（E2E 脚本 + `window.__MCWEB__`）→ `362166f`（README 重写 + ACCEPTANCE/REPLICATION/BENCHMARK）→ `f915d6c` → `1ec5b5f` fix(gateway): live 模式适配休眠服务器与 1.21.4 协议 → `73ed3b4` fix(gateway): live 模式只转发 0..127 区块窗口 → `801ecfd` fix(frontend): 区块未加载时冻结物理并在嵌入时脱困 → `0e2a248` Paper 包名去个人化 → `c263107` fix(frontend): 引入 style.css 并重做开始页视觉（Pages run 50612640083 success）→ `562b158` feat(paper-plugin): 默认只读 allow-block-edit → `a57b106` docs: 产品化 README + CONTRIBUTING + CHANGELOG → `53664a5` docs(paper-plugin): ARCHITECTURE §9 改写为纯协议中继目标形态 → **`285de78` feat(inventory): 快捷栏完全由服务器背包协议驱动，移除前端硬编码物品**（最新，已推送，工作区干净）。
- 两条工作流：`deploy-pages.yml`（构建期读仓库变量 `VITE_GATEWAY_URL`；`gh variable set VITE_GATEWAY_URL -R gykf123/mc-java-web`）与 `deploy-gateway.yml`（只在 `gateway/**`、`nginx/**`、`scripts/**`、`docker-compose.yml` 及自身变更时触发；纯 docs 提交不触发是预期）。`1ec5b5f` 之后的 Pages run 50479289348 success。
- 仓库变量 `VITE_GATEWAY_URL` 目前指向已失效的 serveo 隧道（`wss://7996b6d99b75cd12-119-45-193-49.serveousercontent.com/ws`）；换后端后用 `.cache/verify/publish-gateway-var.sh`（读 `.cache/run/active-tunnel.txt`）重设变量并触发 `deploy-pages.yml`。**用户 2026-12-20 明令：不要再修 serveo 隧道**，必须注册免费托管（Koyeb/Fly.io/Render，需支持 WebSocket + 长驻进程）拿稳定 wss。

## 架构与配置

- 前端：Vite + TS + Three.js（自研 mesher，Web Worker 网格化，相邻面剔除 + 按区块合并 geometry）。
- Node 网关 `gateway/src/`：`config.ts` 默认 MODE=offline、GATEWAY_HOST=0.0.0.0、GATEWAY_PORT=3001、ALLOWED_ORIGIN 两条 localhost:5173（过滤 `*`）、MAX_SESSIONS=32、MAX_WS_PAYLOAD=8192、RATE_LIMIT_PER_SECOND=120、RENDER_RADIUS=3、WORLD_SEED=20261218、MC_VERSION=1.20.4（未提交改动里仍 1.20.4）；新增 `mcConnectTimeoutMs`（`MC_CONNECT_TIMEOUT_MS`，5s–180s，默认 60000）与 `debugUpstream`（`MC_DEBUG_UPSTREAM=1`）；`server.ts` 做 Origin 校验 403 + 令牌桶 + `/healthz` 并透传 `connectTimeoutMs`/`debugUpstream`。
- `liveMode.ts`（1ec5b5f + 未提交窗口修复）：可重连 `connect(s)`；`failHandshake()` 握手期断开/踢出/超时 → 3s 后重试（`maxRetries=2`），最终 `upstream_handshake_failed`；`ready` 门禁（未 ready 拒 move/chat/block_set，回 `not_ready`）；`hideErrors: !debugUpstream`；聊天文本走 `prismarine-nbt.simplify` + `prismarine-chat`（1.20.3+ `system_chat.content` / `kick_disconnect.reason` 是 anonymousNbt）。
- `liveMode.ts` 时序关键点（查 spawn/传送问题时必看）：`state` 初值 `{x:0.5,y:64,z:0.5,yaw:0,pitch:0}`（:92）；`login` 回调（:126-149）只发 `welcome`（含 `player: s.state`）**不更新位置**；`position` 事件（:156-160）才 `Object.assign(s.state,…)` 并转发 `teleport`；`map_chunk` → `enqueueChunk`（队列上限 256）→ `drain`（`setImmediate` 逐块，`new Chunk({minY:-64, worldHeight:384})`）；`move` 限流 50ms 发 `position_look{flags}`；`chat` 限流 500ms（`/` 开头走 `chat_command`）；`block_set` id=0 发两次 `block_dig` 否则 `block_place`；握手失败 `failHandshake` 重试 1 次、退避 3s。
- 应用层协议（`gateway/src/protocol/messages.ts`）：C→S `hello/move/chat/block_set/viewport/chunk_request/ping`；S→C `welcome/chunk/players/player_move/player_leave/entity_delta/chat/block_set/teleport/health/gamemode/error/pong`。用户名 `^[A-Za-z0-9_]{3,16}$`，聊天 ≤256 字符，单帧 ≤8192；`block_set` 坐标范围放宽为 `|x|,|z| ≤ 30000000`、`-64 ≤ y ≤ 320`。
- 1.21.4 写包字段（实测踩坑）：`position_look` 用 `flags`（位掩码，无 `onGround`）；`block_dig` status/location/face/sequence；`block_place` 需 `worldBorderHit`；`chat_message` 需 `signature/timestamp/salt/offset/acknowledged`，命令走 `chat_command{command}`；`minecraft-protocol@1.68.0` + `prismarine-chunk@1.41.0` 支持 1.20.4/1.21.4/1.21.5。
- 部署件齐备：`docker-compose.yml`、`nginx/mc.conf`（Origin 白名单 map、`/ws` 反代、HSTS、`/healthz`）、`.env.example`、`scripts/{probe-outbound,init-letsencrypt,render-nginx}.sh`。
- 文档：`docs/ARCHITECTURE.md`（方案 A/B/C/D、出站探测、DNS/TLS、跨域、第 9 节 Paper 插件 9.3/9.4 世界窗口约定）、`docs/ACCEPTANCE.md`、`docs/REPLICATION.md`（50 项，加权 81%→84%）、`docs/BENCHMARK.md`、`README.md`。

## 前端实现要点

- 规模：main.ts 447 / hud.ts 392 / controls.ts 462 / renderer.ts 441 / mesher.ts 203 / mesher.worker.ts 121 / client.ts 158 / atlas.ts 156 / style.css 477 行。
- 16 个方块 id 0–15、17 图集瓦片；**前端不再有硬编码快捷栏常量**（旧 `HOTBAR` 已于 `285de78` 删除），快捷栏完全由网关 `inventory` 消息驱动；`antialias:false`、NearestFilter 无 mipmap；程序化生成图集（仓库零二进制资源）；SVG 9-slice 做按钮。
- 世界尺寸硬编码：`frontend/src/world/blocks.ts` `WORLD_HEIGHT=128`、`chunk.ts` `decodeChunkPayload` 要求 chunk payload 长度恰为 `16*16*128=32768`（不符返回 `null`），前端忽略 `welcome.worldHeight/minY`。改世界高度必须同时改 `blocks.ts`/`chunk.ts`/mesher/worker/tests。
- 键位：WASD/空格/Shift 潜行/Ctrl 或 R 疾跑/1-9 与滚轮切栏/左键破坏右键放置（未锁定指针时首次左键先锁定）/T 或 Shift+/ 聊天/F3。
- 调试句柄 `window.__MCWEB__`：`controls`、`client`、`hud`、`renderer`、`worldReady`、`mode`、`chunkCount`、`getBlock(x,y,z)`、`breakBlock()`、`placeBlock()`、`locked`、`target`，以及只读诊断字段 `teleportCount/lastTeleport/welcomeAt/spawnAt/embedded`（不含凭据，可保留）。
- `frontend/src/net/client.ts` `resolveGatewayUrl()` 优先级：`?gateway=` > `VITE_GATEWAY_URL` > `wss://<当前主机>:3001`；构建 `base: './'`。
- 渲染缺口：6 面固定 shade，无平滑光照/阴影；天空为渐变球 + Fog 60~120 + 水下雾 2~24；无日月/昼夜/云/走路动画/手臂与手持模型/方块裂纹/粒子/音效。

## 快捷栏/背包（真实数据驱动，commit `285de78`，2026-12-21）

用户最愤怒的一条是「快捷栏是编的」——前端曾硬编码一套新手物品，而真实服务器根本没发物资。原则：**快捷栏完全来自服务器背包协议包，服务器没发就显示空手**；creative/演示模式可显式标注「演示物品」。

- 网关：`gateway/src/world/items.ts`（`createItemCodec(version)` 解 Slot→ItemStack，`blockIdOf`/`isBlock`，中文 `LABELS`，经 `blockNameToPalette`（在 `liveChunk.ts`）映射方块 id）；`gateway/src/world/hotbar.ts`（纯逻辑：`HOTBAR_SIZE=9`、容器槽 36–44、玩家索引 0–8、`containerSlotToHotbar`/`playerSlotToHotbar`/`setHotbarSlot`/`toInventorySlots`/`normalizeSelectedSlot`/`emptyHotbar`）。
- 1.21.4 背包槽位：`window_items` 容器槽 0 输出 / 1–4 合成 / 5–8 盔甲 / 9–35 主背包 / 36–44 快捷栏 / 45 副手；`set_player_inventory{slotId}` 是 1.21.2+ 玩家索引：0–8 快捷栏 / 9–35 主背包 / 36–39 盔甲 / 40 副手；`held_item_slot{slot}`。Slot 为 1.20.5+ 组件格式（`itemCount` varint 开头）。
- 应用层：S→C `inventory{source:'live'|'demo', selected, slots: InventorySlot[]}`（非方块无 `blockId`），C→S `select_slot{index}`（校验 0–8，网关写 `held_item_slot{slotId}`，带 try/catch）。
- liveMode：监听 `window_items`/`set_slot`/`set_player_inventory`/`held_item_slot`，login 成功先发全空 inventory；`retriesLeft` 默认 4。offlineMode 发 `DEMO_HOTBAR` + `source:'demo'`。
- 前端：`hud.ts` 的 `setInventory`/`resetInventory`/`selectedItem`/`itemIcon`/`setHeld`（空手隐藏 held，非方块用 label/首字），`hotbar-tag` 仅 demo 显示；`main.ts` 放置用 `hud.selectedItem?.blockId`（空手 toast 拒绝）；`controls.selectHotbar(index)`；`style.css` 加 `.hotbar-tag`/`.slot-count`/`.slot-glyph`。
- 验证：gateway vitest 75/75（6 文件，含新增 `gateway/test/hotbar.test.ts` 9 例）、frontend vitest 35/35（4 文件）、tsc 均通过；真实服 `node .cache/verify/ws-inventory.mjs` 结果 OK（welcome live 1.21.4，inventory source=live 九槽全空，chunks=20，45.1s）。**未验证**：注册后有物品时快捷栏是否正确显示。

## 真实链路验证（2026-12-19 已跑通，证据在 `.cache/`，不入库）

- 测试服 `jint.mcsh.gg` = `play.jint.cc.cd` :25565（MCServerHost，最大 20 人）：protocol **769 = MC 1.21.4**，离线模式任意用户名可进；**空闲休眠**，加入后约 30 秒唤醒，需 `MC_CONNECT_TIMEOUT_MS ≥ 60000` + 重试；装了 AuthMe 类登录插件，进服先在聊天框 `/register <密码> <密码>` 再 `/login <密码>` 才能移动/挖方块（凭据只放本地 env，禁止入库/写日志）。验证时动作克制：不破坏方块、不刷屏、正常断开。
- 本机 live 网关：`127.0.0.1:3001`（`gateway/dist/index.js`，启动脚本 `.cache/verify/start-gw-3001.mjs`，日志 `.cache/run/gw-3001.log`；`ALLOWED_ORIGIN` 含 `https://gykf123.github.io`、`http://127.0.0.1:4173` 等；target `jint.mcsh.gg:25565`）。前端 `vite preview` 在 `127.0.0.1:4173`。握手约 6s 进 play，60s 内 `chunks=213`（区块是渐进到的：0→2→9→44→213，约 11s 才满）。
- 线上 Pages 全流程 E2E `.cache/verify/live-pages.mjs` **曾 6/6 PASS**（进入世界 3 区块 1890ms、画面非黑、WASD 移动、60fps、无 console 错误，产物 `.cache/e2e/live-pages.png|json`）；**但结果依赖隧道存活**——serveo 换址/断线后复跑退化为 4/6~5/6（`worldReady=true` 而 `chunkCount=0`，或整页 502），`diag-online2.mjs` 曾得 `{ready:false,chunks:0,mode:'offline'}`，`tunnel-ua-check.mjs` 证明 502 与 UA 无关（Node 直连同样 502）。结论：**线上链路能否稳定验证取决于后端是否固定**，不是前端协议问题。
- 免费隧道是**临时后端**（无 VPS 时的替代，**2026-12-20 用户明令不再修**）：**serveo 可用但寿命 < 一次 E2E**（`.cache/verify/start-serveo.sh` + `serveo-watchdog.sh`，URL 写 `.cache/run/serveo-url.txt` 并拷到 `.cache/run/active-tunnel.txt`，pid 在 `.cache/run/serveo.pid`，日志 `.cache/run/serveo.log`）；pinggy 对浏览器 UA 的 WS 升级返回 200 + "Caution" HTML 插页（不可用）；localhost.run 免费层限速；cloudflared quick tunnel 持续 429（二进制已下 `.cache/bin/cloudflared`，脚本 `.cache/verify/start-cf.sh`）。**结论：必须用免费托管（Koyeb/Fly.io/Render）拿稳定 wss**；VPS 凭据/域名 DNS/Pages 自定义域仍「待用户提供」。

## 稳定 wss 后端：已用用户 CF 命名隧道解决（2026-12-21）

结论：**已不再阻塞**。用户提供 Cloudflare 账号 API Token（见 `CREDENTIALS.md`，只读、绝不打印）后，建了**第二个命名隧道 `mcweb-gateway`**（id `2f92126d-7ef8-455b-adf1-6a66b6f8e856`），ingress `mcgw.fesui67.de5.net → http://127.0.0.1:3001`，替代 serveo/pinggy 这类一次性隧道。

- 运行方式：`cloudflared tunnel run --token <token>`（token 在 `.cache/run/cf-tunnel-token.txt`，0600；二进制 `.cache/bin/cloudflared`，可读 `TUNNEL_TOKEN`），常驻必须 `setsid nohup … </dev/null &`，并写进 `/root/.nanobot/workspace/start-mc-gateway.sh`（幂等：`MODE=live GATEWAY_PORT=3001 ALLOWED_ORIGIN=… MAX_SESSIONS=4 RENDER_RADIUS=4 MC_HOST=… MC_VERSION=1.21.4 MC_CONNECT_TIMEOUT_MS=90000 node gateway/dist/index.js` + 隧道）。
- 清理隧道**只能** `pkill -f "<REPO>/.cache/bin/cloudflared"`；**绝不动 `mcagent-console` 隧道与 8765 控制台端口**。
- CF API 脚本 `.cache/verify/cf.sh`；Node 直接 fetch CF API 需 `NODE_TLS_REJECT_UNAUTHORIZED=0`。
- 用户自有 VPS 只有 **64MB 内存，跑不了 Node 网关**，主网关留在本机 + 隧道；VPS 只可评估轻量辅助用途。
- 免费托管路线仍归档为已判死（不必重试）：HF AWS WAF、Render hCaptcha、Back4app Cloudflare、Northflank 验证脚本加载失败、Koyeb/Deno 超时、clawcloud 解析失败、Zeabur 关停、Fly.io altcha PoW + 无免费层需绑卡、alwaysdata 强制信用卡；GitHub Codespaces 能跑网关但端口转发注册不上。

## 早期免费后端调研（2026-12-20，已被上一节取代，仅作参考）

目标：给 Pages 前端一个长期稳定的 `wss://` 网关，替掉死掉的 serveo 隧道（**用户明令不再修隧道**）。至今**尚未拿到**，仍是最大阻塞点。

- 免费隧道路线已基本判死：serveo 寿命 10–12 分钟且换址；pinggy 对浏览器 UA 返回插页；cloudflared quick tunnel 持续 429；localhost.run 限速。结论：隧道不能当稳定后端。
- 免费托管注册（Chromium 实测，headless 环境过不了人机验证是通病）：Hugging Face `/join` 被 AWS WAF 挡（"Let's confirm you are human"）；Render 注册页 hCaptcha（invisible checkbox）；Back4app 点 Continue with email 后 Cloudflare "Just a moment..."；Northflank 提交后报 "Security check could not load"（字段 email/username/password 可填，但验证脚本加载不出）；Koyeb `app.koyeb.com/auth/signup` 与 Deno dash 超时；clawcloud 域名解析失败；Zeabur 公告 2026-12-31 关停；**Fly.io 已实测判死**：`https://fly.io/app/sign-up` 200 且无 hCaptcha/reCAPTCHA/Turnstile，但有隐藏字段 `altcha` + `pow_ms`（工作量证明），表单字段 `user[name]`/`user[email]`/`_csrf_token`，官方「Let your agent do it」指引要求 `fly auth signup` 打印待批准链接在浏览器里批准，且**无免费层需绑卡** → 跳过；alwaysdata 注册强制 PayZen 信用卡表单 → 跳过。**结论：免费途径已穷尽，待用户提供 VPS/域名。** mail.tm 临时邮箱可用（`createMailbox/inbox/readMessage`，域名 `euploading.com`）。
- **GitHub Codespaces 可当临时宿主但不能当公网后端**：`gh` 已登录 gykf123、token 含 `codespace` scope、账号 plan=free，`gh codespace create --repo gykf123/mc-java-web --branch main --machine basicLinux32gb --idle-timeout 240m` 可用（Node v24.22.2，2C/8G）。在 codespace 内 `npm ci && npm run build` 成功，网关可用 `setsid env MODE=live … node dist/index.js > ~/gw.log 2>&1 < /dev/null &` 保活（SSH 断开 5s 后 pid 仍存活、`0.0.0.0:3001` LISTEN）。但**端口转发注册不上**：`gh codespace ports` 返回空、`gh codespace ports visibility 3001:public` 404 "error getting tunnel port"、`gh api user/codespaces/<cs>/ports` GET/POST 均 404、`https://<cs>-3001.app.github.dev/healthz` 404、githubpreview.dev 000 —— 疑似必须经 VS Code/agent 隧道才注册端口，性价比低，暂不投入。容器内无 systemd（`systemd-run` 报未启动 systemd）、无 tmux/screen，`sudo` 可用；`gh codespace ssh -c <cs> -- 'bash -s' < script.sh` 可跑脚本，但**不能同时用 stdin 传 token**；codespace 内 `gh` 未登录。
- 换后端后固定流程：`.cache/verify/publish-gateway-var.sh` 更新仓库变量 `VITE_GATEWAY_URL` → 触发 `deploy-pages.yml` → `.cache/verify/live-pages.mjs` 实测线上进世界收到区块。

## 区块窗口与「落地/嵌入方块」问题

- **已修复并提交 `73ed3b4`**：live 模式曾按 `LIVE_MIN_Y=-64` / 384 高编码区块，前端只认 128 高 → `decodeChunkPayload` 返回 null → 体素全空 → 玩家从 y≈73 穿地坠到 -82。修法：`liveMode.ts` 新增 `export const LIVE_WINDOW = { baseY: 0, height: WORLD_HEIGHT(128), minY: 0 }`（:63），`welcome` 发 `worldHeight:128 / minY:0`，`blocksToVoxels(chunk, LIVE_WINDOW.minY, LIVE_WINDOW.height, version)`；`LIVE_WORLD` 为 `{upstreamMinY:-64, upstreamHeight:384, minY:0, height:128, baseY:0, chunkSize, seaLevel}`（上游仍建 384 高 prismarine-chunk）。与 Paper 插件窗口约定（`baseY=0`、128 层）一致。`gateway/test/protocol.test.ts` 加「live 模式转发给前端的区块窗口」3 用例，y 越界断言改 y=321 / y=-65 → 网关 vitest 66/66 PASS。
- **已修复并验证（commit `801ecfd`）**：根因是**时序**——服务器 `teleport`（y=70）先到，区块 4.4s 后才到，期间前端无地形自由下落到 67.78 被未加载地形挡住 → `embedded=true`（5/7 帧）。不是映射错误，是「区块未到仍跑物理」。修法：① `controls.ts` 新增 `isEmbedded()`（= `collidesAt(pose)`）与 `unstick(maxLift=4)`（向上找空位并 `setPose`，只抬不下）；② `main.ts` 的 `chunk` 分支在 `voxels.set` 后若 `isEmbedded()` 则 `unstick()`；③ `main.ts` 的 `update()` 中玩家所在区块未加载时冻结 `ctrl.update(dt)`（模块级 `freezeSince`，最多冻结 5000ms，加载后归零）。验证：timeline 探针 `embedded` 0/9 帧、y 稳定 70；ground 探针 `yStable=true grounded=true hasFloor=true notEmbedded=true => STABLE`。
- 修复前基线证据（timeline 探针 80 采样）：welcome@4104ms、首个 teleport@4419ms（y=70）、末帧 y=67.783 onGround=true chunks=37 embedded=true。
- 相关探针脚本（`.cache/verify/`，已 gitignore）：`timeline.mjs`（先 `waitForFunction(worldReady)` 再按 `SAMPLE_MS` 默认 300ms 采样，输出 `timeline.json`/`timeline.png`）、`run-timeline-live.mjs`（拼页面 URL + `GATEWAY_PORT`）、`run-ground-live.mjs`、`ground-check.mjs`（判定：末 3 帧 y 波动 <0.01 + `onGround` + 脚下方块 SOLID + 脚所在格非 SOLID）、`diag-blocks.mjs`、`diag-online.mjs`/`diag-online2.mjs`、`start-paper.mjs`。

## 测试与基准（2026-12-19 实测，非估算）

- 前端 `npx vitest run` 35 项（chunk 7 / uv 6 / controls 13 / mesher 9）+ `npx tsc --noEmit` exit 0；网关 `npm test` 当时 66 项（integration 20 / protocol 15 / world-gen 10 / security 11 / world 10），加 `hotbar.test.ts` 后为 **75 项（6 文件）全过**。
- 离线 E2E `frontend/e2e/smoke.mjs` 17/17 PASS：首屏 409ms、49 区块、W 前进 2.79 格、射线命中 `8,72,11 id=3`、破坏/放置 0→3、聊天回环、49 网格/57 draw calls、60.0 fps、零 pageerror。**flaky 已修**：放置方块前改 `waitForFunction` 等射线目标变化、放置后等 `getBlock` 变化（最多 3s），之后连续 3 次 17/17 全过。
- 基准 `frontend/e2e/bench.mjs`（SwiftShader 无 GPU）：1080p 首屏 232ms、60.0 FPS、59 draw calls、81466 三角形、47 geometry、JS 堆峰值 59.9MB；720p 174ms / 60.3 FPS；网关 RSS 峰值 100.9MB。产物 `.cache/bench/bench.json`。`BENCH_HARDWARE_GL=1` 才用真实 GPU。
- `.cache/` 已 gitignore，不入库。

## Paper 插件形态（`paper-plugin/`）

- **架构已改判（用户原话：「这个改法还是插件里的玩家，而不是插件作为中继，玩家真实链接」）**：插件是**纯协议中继**——WS ↔ 内嵌 MC 协议客户端 ↔ 真实 TCP 登录 `127.0.0.1:<server-port>`（handshake/login/play 离线模式），服务端看到的就是真实玩家连接；区块/移动/挖放/聊天原始包能透传就不解析；可评估 MCProtocolLib（GeyserMC，支持 1.20.x/1.21.x）；保留 Origin 白名单/限流/会话上限/`/mcweb` 管理；文档删除所有「幽灵实体/观察者」表述，统一写「中继玩家即真实玩家」「同一套协议转发内核」。**先改 `docs/ARCHITECTURE.md` 第 9 节再动 Java 代码。**
- 现状（2026-12-21 已通读源码，未改动）：Java 代码仍是旧的「观察者会话 + ServerBridge/ChunkCodec」形态，待重写。文件与职责：`McWebRelayPlugin`（onEnable/onDisable/`/mcweb link|status|reload`/printBanner）、`net/RelayServer`（继承 java_websocket `WebSocketServer`；onOpen 校验 Origin→1008、超限→1013；主线程 `drainChunkQueues` 每 `chunk-interval-ticks` 发一块）、`net/RelaySession`（约 474 行，JSON 帧分发 hello/move/chat/block_set/viewport/chunk_request/ping，直接读 `ChunkSnapshot`）、`net/Protocol`（PROTOCOL_VERSION=1、CHUNK_SIZE=16、WORLD_HEIGHT=128、SEA_LEVEL=62、BASE_Y=0、MAX_FRAME_BYTES=8192、MOVE_INTERVAL_MS=33、CHAT_INTERVAL_MS=300）、`ServerBridge`（BlockBreak/BlockPlace/AsyncPlayerChat 事件）、`world/ChunkCodec`（体素 `(y*16+x)*16+z`，RLE `[id,run≤255]`，base64）、`world/PaletteMapper`（0..15）。旧形态曾验证（Paper 1.20.4 build 499 加载 jar、`scripts/test-paper-relay.mjs` 12/12、`frontend/e2e/paper-frontend.mjs` PASS），重写后须重测。旧实现**无 inventory 消息**，重写时需同步。
- 重写目标包结构：新增 `mc/McClient`（每会话内嵌协议客户端：handshake 765/next=2 → login_start → compress → login_acknowledged → configuration finish → play 循环）、`mc/VarInt`、`mc/Nbt`；`RelaySession` 改为 JSON 帧 ↔ 上游 MC 包转发（map_chunk/chunk_batch_*/block_change/multi_block_change/unload_chunk/system_chat/player_chat/update_health/login/respawn → 前端 `chunk`/`block_set`/`chat`/`health`/`welcome`/`teleport`/`gamemode`），`move`→`position_look`，`chat` 走 `chat_command`/`chat_message`，`block_set`→`block_dig`+`block_place`（只读时回 `error: read_only`）；参考 `gateway/src/modes/liveMode.ts`（`LIVE_WINDOW` baseY=0/height=128、`blocksToVoxels`、stateId→名字→调色板带缓存）。
- 本地 Paper 测试环境 `.cache/paper-test`：Paper **1.20.4 build 499**、`online-mode=false`、port **25599**、`view-distance=4`，已有 `plugins/McWebRelay-0.1.0.jar`；默认**无 Java 进程在跑**，需手动启动。协议数据源：`gateway/node_modules/minecraft-data/.../pc/1.20.3/protocol.json`（1.20.4 目录无 protocol，协议号同为 765）。
- 构建：`JAVA_HOME=$PWD/.toolchain/jdk-21.0.13.1+2 mvn -o -q -s tools/maven-settings.xml -f paper-plugin/pom.xml package` → `paper-plugin/target/McWebRelay-0.1.0.jar`。**离线构建姿势（实测）**：`mvn -q -B -o -Dmaven.repo.local=$PWD/.cache/m2 -DskipTests package`；首次需 `find .cache/m2 -name "_remote.repositories" -delete` 清掉仓库来源标记，否则离线解析失败（默认 `~/.m2` 不可访问且镜子缺 paper-api）。
- 旧实现的常量与配置（重写时沿用世界窗口约定）：`Protocol.BASE_Y=0`、`WORLD_HEIGHT=128`、`minY=0`；`plugin.yml` version 0.1.0、`api-version: '1.20'`、命令 `/mcweb <link|status|reload>`、权限 `mcwebrelay.admin` 默认 op；`config.yml` 键：enabled / bind-address / port(8081) / public-host / public-port / public-frontend-url / allowed-origins / max-sessions(8) / rate-limit-per-second(60) / render-radius(3) / base-y(0) / chunk-interval-ticks(4) / notice；启动日志打印 WebSocket 端点与「在线体验链接 `https://mc.example.com?gateway=ws%3A%2F%2Fmc.example.com%3A8081`」。
- 前端直连 Paper 的 E2E 陷阱：低头 89° 时放置位落在玩家身体会被 `overlapsPlayer` 拦；必须 `controls.setPose` 移到空旷处、等 `onGround`、用 pitch 15~55 斜看地表（`hit.ny===1`）才能成功 `block_set`。
- 旧形态的插件帧格式（chunk 为 `{type:'chunk', cx, cz, cols: base64(RLE)}`、welcome 带 `mode:'paper'`）与网关协议不同；重写为透传后需重新定义前端侧的 paper 模式协议并同步 `welcome.mode==='paper'` 分支。

## 其它待办（顺序，2026-12-21 更新）

1. ~~嵌入方块 bug~~（`801ecfd`）、~~Paper 包名去个人化~~（`0e2a248`）、~~开始页视觉~~（`c263107`）、~~Paper 只读安全~~（`562b158`）、~~产品化 README~~（`a57b106`）、~~真实快捷栏~~（`285de78`）。
2. **当前主线**：Paper 插件纯协议中继重写（§9 文档已改好，动 Java）。
3. 真机体验整改剩余项：触屏适配（左侧虚拟摇杆、右侧滑动转视角、点按/长按区分挖掘与放置、跳跃/潜行按钮、聊天按钮唤起软键盘、快捷栏点选，`pointer: coarse` 自动启用，横竖屏自适应）→ iPad 性能（默认视距降 2–3、mesh 合并/重建频率、draw call、避免每帧大对象分配，给出 iPad 实测 FPS）→ 真实 16×16 开源贴图 atlas（禁 Mojang 官方素材，README 注来源与许可）→ 出生地形核对（F3 面板坐标/区块/biome，抽查真实方块 id）。
4. 文档债：README / CHANGELOG / `docs/ACCEPTANCE.md` 未补「快捷栏完全由服务器背包协议驱动」说明；README 仍写「VPS/域名/DNS/Pages 自定义域待用户提供」与 M8 未勾（README:36/89/203/286、ACCEPTANCE:119），需改为已验证并附证据 + 通用化 CF 命名隧道部署步骤。
5. 剩余去个人化：README 行 20/211/223 的 `gykf123.github.io` 与 clone URL、`.cache/verify/start-gw-3001.mjs` 默认 `ALLOWED_ORIGIN`。
6. 正式 VPS 部署（用户提供可跑 Node 的 VPS / 域名 DNS / Pages 自定义域）替掉本机+隧道方案。

1. ~~嵌入方块 bug 修复~~（已 `801ecfd`）；~~Paper 包名去个人化~~（已 `0e2a248`）。
2. **当前主线**：拿到稳定 `wss://` 后端。免费托管注册普遍被人机验证挡住（见上节结论），Codespaces 端口转发不可用；下一步试 Fly.io（signup 200 无 captcha），再不行继续找支持长驻 WS 的免费层。拿到后更新 `VITE_GATEWAY_URL` → 重部署 Pages → `live-pages.mjs` 实测。**不要再修 serveo 隧道（用户明令）。**
3. 开始页视觉重做（像素风标题、居中卡片、MC 材质深色渐变背景、真按钮、进度条、错误提示），截图自检后推 Pages。
4. 剩余去个人化：README 行 20/211/223 的 `gykf123.github.io` 与 clone URL、`.cache/verify/start-gw-3001.mjs` 默认 `ALLOWED_ORIGIN`。
5. 补 CONTRIBUTING.md、FAQ/排错、配置参考表、四条 Quick Start、免责声明；版本矩阵更正为 1.21.4 = protocol 769（README 现写 775 需改）。
6. Paper 插件纯协议中继重写（先改 ARCHITECTURE.md 第 9 节）+ 插件安全整改（具名会话、默认只读、`/mcweb` 会话管理）。
7. 正式 VPS 部署（用户提供凭据/域名 DNS/Pages 自定义域）替换免费托管。
