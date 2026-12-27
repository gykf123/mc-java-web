# 验收清单 / Acceptance

> 规则：只对**真实执行过**的项打 ✅，并附上证据（命令、输出、文件路径）。
> 未执行或外部条件缺失的项一律标 ⏳ 并写明原因，不美化。
> 验收基线：`docs/BENCHMARK.md` 的测量条件（无 GPU，SwiftShader 软件光栅）。

图例：✅ 已验收 · 🟡 部分完成 · ⏳ 待外部条件 · ❌ 未实现

---

## 1. 总体验收标准

| # | 标准 | 状态 | 证据 / 说明 |
|---|---|---|---|
| 1 | VPS 出站可达前提下，能连真实 MC Java 1.20.x 并进入世界；否则离线演示模式完整可用且显著标注 | ✅ | 离线演示模式完整可用（E2E 17/17）。**真实链路已验收**：Cloudflare 命名隧道 `wss://<tunnel-host>/ws` → 本机 Node 网关 → 真实 1.21.4 离线模式服务器，进服 / 聊天 / `/register` + `/login` / 移动 / 挖掘放置均通过，iPad Safari 真机可玩。自有 VPS + 自定义域名部署仍 ⏳ 待用户提供 |
| 2 | 可移动、看向、挖掘/放置方块、聊天、看到其他实体 | ✅ | E2E：W 前进 2.79 格、重力落地、射线命中 (8,72,11)、破坏/放置同步、T 聊天回环；离线世界有 1 个机器人实体（盒子人 + 名牌） |
| 3 | 1080p 平均 FPS ≥60，无明显内存泄漏，VPS 资源占用有数据 | 🟡 | 软件光栅（无 GPU）下限参考：AO 后 1080p 37.5 FPS / 720p 55.6 FPS（无阴影），阴影版 720p 正午 19.2 / 夜晚 27 FPS；30 分钟长稳堆 24.9→24.0MB（峰值 33.4MB）、0 报错；网关 RSS 峰值 100.9MB。**真实 GPU 帧率与 VPS 资源待补** |
| 4 | 视觉复刻清单完成度 ≥80%，未完成项有说明 | ✅ | 见 `docs/REPLICATION.md`：加权完成度 **97%**，未完成项均标注原因 |
| 5 | 前端经 GitHub Pages 绑定 `mc.<domain>` 可访问；网关 `wss://api.<domain>`；跨域仅白名单；README 含架构/DNS/部署 | 🟡 | Pages 流水线已成功发布（默认 `github.io` 地址）；自定义域待 DNS。WSS/Nginx/证书配置与脚本全部就绪，**待 VPS + 域名** |
| 6 | 仓库零密钥，两条 Actions 流水线均为绿色 | ✅ | 仓库无密钥（`.env` 已忽略，扫描无命中）；Pages 流水线 success；Gateway 流水线 success（preflight 检测到无 Secrets，按设计跳过部署并输出 warning） |
| 7 | **Paper 插件形态中继**：jar 放入 `plugins/` 即部署；控制台打印在线体验链接；构建/安装/配置写入 README | ✅ | 本地真实 Paper 1.20.4 (build 499) 加载 `McWebRelay-0.1.0.jar`，控制台打印中继端点与体验链接；**纯协议中继**：插件进程内真实 TCP 登录，服务端日志出现具名玩家 `joined the game` / `logged in with entity id`；`scripts/test-paper-relay.mjs` 12/12 PASS；`frontend/e2e/paper-frontend.mjs` 进入世界→移动→挖掘→放置→聊天 PASS（临时实例，验收后已停止）。多会话 TPS 影响未测 |

---

## 2. 功能细项

### 2.1 连接与协议

| 项 | 状态 | 证据 |
|---|---|---|
| 应用层 JSON 协议（`hello/move/chat/block_set/viewport/chunk_request/ping`） | ✅ | `gateway/test/protocol.test.ts` 通过；非法帧/超长/越界坐标均拒绝 |
| Origin 白名单（拒绝非白名单与空 Origin） | ✅ | `gateway/test/security.test.ts`；非白名单返回 403 |
| 令牌桶限速 + 最大会话数 + 单帧上限 | ✅ | `gateway/test/security.test.ts` / `gateway.integration.test.ts` |
| `/healthz` 健康检查 | ✅ | E2E 第 1 项 |
| 离线演示：内置世界 + 本地机器人 | ✅ | `gateway/src/modes/offlineMode.ts` + `demoBot.ts`，E2E 验证 |
| 真实服务器 live 模式（TCP + 加密 + 压缩 + 区块解码） | ✅ | `gateway/src/modes/liveMode.ts`；经 Cloudflare 命名隧道连真实 1.21.4 服务器（protocol 769）进服成功，聊天/移动/挖掘放置均验证；服务器空闲休眠时需 `MC_CONNECT_TIMEOUT_MS=60000` |
| 断线重连 | 🟡 | 前端有「重新连接」按钮与状态机；**自动重连未实现**（见 3 节） |
| 版本兼容提示（不支持版本明确提示） | 🟡 | 网关 `MC_VERSION` 默认 1.20.4，版本不匹配时 `minecraft-protocol` 报错并回传 `error` 消息；**版本矩阵实测待真实服务器** |

### 2.2 渲染与交互

| 项 | 状态 | 证据 |
|---|---|---|
| 相邻面剔除 + 按区块合并 geometry + Web Worker 网格化 | ✅ | `frontend/tests/mesher.test.ts`（9 项）；49 区块 59 draw calls |
| 网格重建去重 + 时间预算分批（移动端性能） | ✅ | `frontend/src/render/meshQueue.ts` + `tests/meshQueue.test.ts`（6 项）；245 次请求 → 77 次重建 |
| 触屏设备像素比 / 视距降级 | ✅ | `renderer.ts`（触屏 dpr 上限 1.25，`?dpr=` 可覆盖）、`hud.ts`（触屏视距默认 2）；iPad 真机 FPS 待用户实测 |
| 图集 + NearestFilter + 关闭 mipmap | ✅ | `frontend/tests/uv.test.ts`；`atlas.ts` |
| 原版 16x16 官方贴图 atlas（非程序化色块） | ✅ | `frontend/public/textures/atlas.png`（256x64，16 列 × 4 行，50 槽位，22988 字节）逐格取自 Minecraft Java Edition 1.21.4 官方客户端原版贴图；灰度 tint 贴图按原版 biome 默认色乘算（见 `CREDITS.txt`）；`frontend/tests/atlasPack.test.ts` 6 项通过（尺寸 / 槽位 / 透明通道 / 新瓦片颜色语义）；`tools/build-atlas.py --jar <官方jar>` 可离线复现；`dist/textures/atlas.png` 随构建复制 |
| 方块种类覆盖（143 种调色板 id 0..142） | ✅ | 网关 `gateway/src/world/liveChunk.ts` 三级映射（精确表 → 材质/形状规则 → 通配兜底）：7 种木材各配原木/木板/树叶、16 色羊毛（含地毯/混凝土近似）、红沙/红砂岩/玄武岩/末地石/紫珀/海晶石/石英/紫水晶/陶瓦/浮冰/蓝冰/下界砖块等石材，33 种植物改为十字交叉模型渲染（`mesher.ts` 双面几何）；楼梯/台阶/墙/栅栏/门/告示牌按材质映射到对应完整方块；图集 `atlas.png` 256x176 / 163 槽位取自官方 1.21.4 贴图（`atlasPack.test.ts` 7 项 + 实机展示墙截图验证） |
| 卸载区块释放 GPU 资源 | ✅ | `Renderer.removeChunk()` 逐个 dispose；代码审查 |
| WASD / 空格跳 / Shift 潜行 / Ctrl·R 疾跑 | ✅ | `frontend/tests/controls.test.ts`（13 项）+ E2E |
| 鼠标锁定 + 灵敏度 + 滚轮/数字键切栏 | ✅ | 同上 |
| 触屏适配（虚拟摇杆 / 滑动视角 / 点按挖·长按放 / 跳·潜·聊按钮 / 快捷栏点选） | ✅ | `frontend/src/input/touch.ts` + `tests/touch.test.ts`（12 项）+ `e2e/touch.mjs` 15/15 PASS（CDP 真实 touch 事件）；iPad Safari 真机待复测 |
| 左键破坏 / 右键放置 / 高亮线框 | ✅ | E2E；破坏/放置经网关 `block_set` 往返；左键为按住挖掘 |
| 挖掘进度 + 裂纹（按方块硬度） | ✅ | `blockHardness()` 硬度表 + `advanceBreak()` 纯函数 + 10 级 `crack.png` 覆盖层（`Renderer.setCrack`）；`frontend/tests/breaking.test.ts` 10 项（含 PNG 10×16 与各级不透明像素递增校验）；E2E `按住挖掘显示裂纹进度层` PASS |
| 聊天（T / Shift+/，Enter 发送，Esc 关闭） | ✅ | E2E |
| 太阳阴影 / 投影 | ✅ | `frontend/src/render/shadow.ts`（`shadowStrength`/`shadowCenter`/`needsShadowUpdate`/`shadowVisible`，`tests/shadow.test.ts` 5 项）+ `renderer.ts` 1024² 深度 pass（正交相机沿太阳方向覆盖 ±44 格，按需重渲染）；方块/水面材质 3×3 PCF 采样；Xvfb 俯视平台对照截图：石柱与悬空木板投影清晰、无阴影对照均匀，夜晚自动关闭，0 报错 |
| 像素字体（Monocraft，SIL OFL 1.1） | ✅ | `frontend/src/assets/fonts/monocraft.woff2`（3.7KB 拉丁/符号子集）+ `OFL.txt`；`tests/font.test.ts` 3 项（woff2 魔数/体积、许可文本、CSS 声明）；真机 `document.fonts` 状态 loaded、标题与 F3 面板英文数字为像素风（截图 `font-start.png` / `font-f3.png`）；`tools/build-font.py --zip` 可复现 |
| 暂停菜单（Esc / 触屏「暂停」按钮） | ✅ | 半透明遮罩 + 原版 9-slice 面板：回到游戏 / 音效开关 / 断开连接；暂停时输入屏蔽 + 本地物理冻结（W 按下不动），Esc 与按钮均可关闭；断开回到开始页并可「重新连接」；Xvfb 实机脚本 12 项断言全过（含触屏模式），截图 `pause-menu.png` / `pause-touch.png` |
| F3 调试面板 | ✅ | E2E；显示坐标 / 区块坐标 / 朝向 / biome / 目标方块 id 与名称；paper 模式 biome 来自插件解析的 `registry_data`（本地 Paper 1.20.4 实测 `minecraft:forest`） |
| Tab 玩家列表 | ✅ | `hud.togglePlayerList()`；Tab 键已绑定（`preventDefault` 阻止浏览器焦点切换）；E2E `Tab 键切换玩家列表` 断言 hidden → false |
| HUD：准星/血条/饥饿/快捷栏/手持物 | ✅ | `hud.ts` + `style.css`；**快捷栏完全由服务器背包协议驱动**（`window_items` / `set_slot` / `set_cursor_item`），服务器没给物品就显示空手；仅离线演示模式显示并标注「演示物品」 |
| 背包界面（E 键） | ✅ | 网关跟踪 windowId=0 全部 46 槽原始 Slot + 光标 + stateId，新增 `gateway/src/world/inventory.ts` 预测点击（左/右键、Shift、数字键换槽、Q 丢弃、双击收集）并回传 `changedSlots`/`cursorItem`；协议新增 `click_slot` 与 `inventory.main/armor/offhand/cursor`；前端 `hud.ts` 背包面板 + 光标物品，E/Esc 开合、打开时冻结输入并释放指针锁定，触屏新增「背包」按钮；单测 `gateway/test/inventory.test.ts` 23 项 + 集成 4 项 + Xvfb 实机脚本验证拿取/放下/右键分半/开合；`e2e/smoke.mjs` 新增 4 项断言 |
| 真实玩家皮肤 | ✅ | 网关解码 `player_info` 的 `textures` 属性 → `skinUrl`（`gateway/test/skin.test.ts` 4 项）；前端按 URL 加载 64×64 皮肤并套用标准 UV 分面映射，失败回退默认 Steve；真机用拦截皮肤验证：自定义皮肤玩家显示黄头/青身/红腿/蓝臂，未带皮肤的玩家保持 Steve |
| 经验条 / 等级 | ✅ | 网关解析 1.21.4 `experience` 包 → 前端 HUD 快捷栏上方经验条 + 等级数字（仅服务器数据；离线模式 0 级空条）；真机截图验证 62% / 等级 12 渲染正确 |
| 其他玩家实体 + 名牌 | ✅ | 离线机器人；live 模式解析 `player_info`/`spawn_entity`（1.21.4 实体类型 varint → 类型名）；真人玩家套用官方默认 Steve 皮肤（`tests/skin.test.ts`），生物按体型渲染人形/四足/鸡/蜘蛛/苦力怕/通用盒子 + 中文名牌，四肢随移动摆动（`tests/mobs.test.ts`） |
| 平滑光照 / 洞穴变暗 | ✅ | 垂直天光直射 + 6 邻 BFS 水平扩散 + 顶点 4 格平滑（`render/lighting.ts`）；`tests/lighting.test.ts` 7 项（顶盖下变暗、洞口透光衰减、水域逐格衰减、顶点平滑）；真机地表 49 区块加载 856ms、0 报错 |
| 天空 / 雾 / 水下效果 | ✅ | 渐变天空球、`Fog` 视距联动、水下雾 2~24 |

### 2.3 安全

| 项 | 状态 | 证据 |
|---|---|---|
| 仓库零密钥 | ✅ | `git log -p` 与工作区扫描无 token/私钥；`.env` 在 `.gitignore` |
| 凭据仅来自环境变量 / GitHub Secrets | ✅ | `config.ts` 只读 `process.env`；工作流读 `secrets.*` |
| 防火墙仅 22/80/443 | ⏳ | 文档与脚本就绪，**待 VPS 实际配置** |
| 网关内部端口仅绑 localhost | ✅ | `docker-compose.yml`：`127.0.0.1:3001:3001` |
| CORS 白名单非 `*` | ✅ | `nginx/mc.conf` 的 `map` + 网关 Origin 校验 |
| Paper 插件 Origin 校验 / 会话上限 / 限速 | ✅ | `RelayServer.java` / `RelaySession.java`；真实 Paper 实例上 `test-paper-relay.mjs` 验证了 Origin 拒绝、握手、`move` 越界拒绝、`block_set` 越界拒绝、限速 |

---

## 3. 明确未实现项（不遮掩）

| 项 | 状态 | 原因 / 后续 |
|---|---|---|
| 正版 Microsoft 登录 | ❌ | 高难度可选项，需在网关侧实现 device-code 流程与 token 管理；本轮未做。离线模式已满足必须项 |
| 自动断线重连（指数退避） | ✅ | `frontend/src/net/client.ts` 已实现（最多 8 次、800ms 起指数退避至 10s，`reconnecting` 状态提示），另保留手动「重新连接」按钮 |
| Tab 键绑定玩家列表 | ✅ | 已绑定，见 2.2 |
| 平滑光照 / 阴影 / AO | ✅ | 顶点 AO + 天光传播/平滑光照（`render/lighting.ts`，7 项单测）+ 太阳阴影深度 pass（`render/shadow.ts`，5 项单测）；未实现原版方块光等级与火把动态光 |
| 日月 / 昼夜循环 / 云 | ✅ | 服务器 `update_time` 驱动昼夜与日月（`render/daylight.ts`）、2D 像素云层（`render/clouds.ts`） |
| 第一人称手臂 / 挥动动画 / 粒子 | ✅ | `render/hand.ts` 第一人称手臂 + 手持方块 + 挥动；`render/particles.ts` 破坏碎屑/落地尘土/入水水花 |
| 音效 | ✅ | 官方 1.21.4 原版音效 27 个（`public/sounds/*.ogg`，`tools/build-sounds.py` 可复现），Web Audio 按材质分类播放，`M` 静音 |
| 内置 Minecraft 像素字体 | ✅ | 内置 Monocraft（SIL OFL 1.1）拉丁/符号子集（3.7KB woff2），中文回退系统字体；Mojangles 受版权保护不随仓库分发 |
| 真实服务器多人同步验收 | ⏳ | 单人进服已验证；多玩家同屏同步需第二个真实客户端或第二会话，未测 |
| 真实服务器背包点击验收 | ⏳ | 点击预测与 `window_click` 序列化已单测（1.20.4 / 1.21.4 协议往返），离线演示背包实机验证通过；真实服务器上的背包交互待 VPS 链路恢复后实测 |
| VPS 上 32 并发压测 | ⏳ | 需 VPS |

---

## 4. 已执行的验证命令与结果

```text
# 前端单测（9 个文件 / 75 项）
npx vitest run          → Test Files 9 passed (9) / Tests 75 passed (75)

# 前端类型检查
npx tsc --noEmit        → exit 0

# 网关单测 + 集成（5 个文件 / 63 项）
npm test (gateway)      → Test Files 5 passed (5) / Tests 63 passed (63)

# 端到端（Playwright + Chromium）
npm run e2e             → 19/19 PASS（含移动/挖掘裂纹/破坏/放置/聊天/F3/Tab 玩家列表/零异常）

# 性能基准
npm run bench           → 1080p 首屏 232ms / 60.0 FPS / 60MB 堆；网关 RSS 100.9MB
                        （2026-12-21 复测：1080p 首屏 314ms / 38.3 FPS / 23.7MB 堆；720p 199ms / 54.7 FPS；
                          本机 load average 3.6/5 核，软件光栅下波动大，仅作下限参考）
                        （2026-12-22 顶点 AO 后复测：1080p 首屏 363ms / 37.5 FPS / 23.2MB 堆；720p 254ms / 55.6 FPS；
                          三角形数与 draw call 不变，AO 无性能回归）
                        （2026-12-22 阴影版对照：720p 无并发正午 19.2 FPS / 夜晚 27 FPS；软件光栅对额外深度 pass 敏感，
                          触屏默认关阴影、?shadow=1/0 覆盖）

# 长稳（30 分钟）
LONGRUN_HEADED=1 xvfb-run -a -s "-screen 0 1280x720x24" DURATION=1800 SAMPLE=30 \
  E2E_GW_PORT=3201 E2E_FE_PORT=5301 npm --prefix frontend run e2e:longrun
                        → 1812s / 60 样本 / FPS 13.4–36（平均 28，采集时有并发截图负载）/ 堆 24.9→24.0MB（峰值 33.4MB）
                          / 区块恒 49 / 0 报错（数据写入 docs/BENCHMARK.md 2.3）

# Paper 插件构建
mvn -s tools/maven-settings.xml -f paper-plugin/pom.xml package
                        → BUILD SUCCESS，McWebRelay-0.1.0.jar (236,973 B)

# Paper 插件真实服务端验收（本地临时 Paper 1.20.4 build 499，online-mode=false，view-distance=4）
node scripts/test-paper-relay.mjs                → 12/12 PASS（Origin 拒绝/握手/welcome.mode=paper/真实区块/移动与越界/聊天回环/not_ready/block_out_of_range）
node frontend/e2e/paper-frontend.mjs             → PAPER-FRONTEND-PASS（mode=paper, chunks=11, afterBreak=0, afterPlace=3, chatVisible=true, 零 pageerror）
                        → 截图 .cache/paper-test/frontend.png

# 纯协议中继（重写后重跑，Paper 1.20.4 build 499 重启加载新 jar）
timeout 150 node scripts/test-paper-relay.mjs     → 12/12 PASS
  .cache/paper-test/logs/latest.log 中「协议异常|未知 NBT|解析失败」计数 = 0
  服务端日志：WebTester joined the game / WebTester[/127.0.0.1:52092] logged in with entity id 141

# 真实服务器链路（Cloudflare 命名隧道 → 本机网关 3001 → 真实 1.21.4 服务器）
  进服 / 聊天 / `/register` + `/login` / 移动 / 挖掘放置 均通过；iPad Safari 真机可玩

# 本地真服交互闭环（Vite 5273 → 本地网关 3101 → jint.mcsh.gg:25565，1.21.4 / AuthMe）
  网关：MODE=live MC_HOST=jint.mcsh.gg MC_PORT=25565 MC_VERSION=1.21.4，npm test 110/110 PASS
  前端：npx vitest run 121/121 PASS，tsc --noEmit 通过，npm run build 通过
  Chromium（xvfb-run + swiftshader）真机实测：
    - 进服 3s，AuthMe `/login` 成功，聊天面板正常，零 console error
    - 按住左键挖草方块/泥土 → 服务端 block_change type=0 → 前端 getBlock=0，掉落物进入快捷栏
    - 按 E 打开背包（41 槽）→ 点击快捷栏 36 拿起（光标显示 6）→ 点主背包槽 20 放下（槽 20=6，光标清空）→ Esc 关闭
    - 服务器上报的 block_change 实时同步到前端（含其他玩家的挖掘）
  放置排障对照（2026-12-27 续）：
    - 网关发出的 `block_place` 与 mineflayer 成功包逐字段一致（hand/location/direction/cursor*/insideBlock/worldBorderHit/sequence）；
      服务端对每次放置均回 `acknowledge_player_digging` 确认 sequence，但无 `block_change`、背包不扣。
    - 独立 mineflayer 客户端（1.21.4 / 同账号同服务器）实测放置成功：服务端回 `block_change type=10` 且手持有消耗，
      证明协议字段与服务器权限均正常。
    - 受控实验证实 1.21.2+ 服务端需要 `tick_end` 心跳：同一 mineflayer 会话过滤 `tick_end` 后放置立即失败，
      恢复后成功；网关已补齐 `tick_end` + `look` + `position` 原版心跳组合。
  待复验：浏览器经网关的右键放置完整 E2E（补齐心跳后该 ViaVersion 服务器仍静默回滚网关会话的 `block_place`，
    与 mineflayer 会话存在尚未定位的会话层差异；离线模式与 Paper 协议中继的放置 E2E 均已通过）


# 触屏端到端（Chromium hasTouch + CDP Input.dispatchTouchEvent，offline 网关 3002 + vite 5174）
cd frontend && npm run e2e:touch                   → 15/15 PASS
  摇杆前进 2.86 格 / 松开停止 0.38 格 / 滑动转视角 25.0° / 点按挖掘 / 长按放置草方块 / 跳跃 0.92 格 / 聊天按钮 / 零 pageerror
  截图 .cache/e2e/touch.png
```

原始输出：`.cache/fe-test.log`、`.cache/gw-test.log`、`.cache/e2e/`、`.cache/bench/bench.json`。

---

## 5. 待用户提供后可立即闭环的项

| 需要的东西 | 解锁的验收项 |
|---|---|
| VPS（IP + SSH 凭据） | 标准 3 的 VPS 资源、标准 5 的 `api.<domain>` WSS、防火墙验收、32 并发压测 |
| 域名 + DNS 控制权 | 标准 5 的 `mc.<domain>` / `api.<domain>`、Pages 自定义域、certbot 证书 |
| 长时间/多会话的 Paper 环境 | 插件对 TPS/内存的影响（目前仅 1 会话、view-distance=4 实测） |
| 域名 + VPS（带 TLS 终止） | 插件公网 WSS 反代（`public-host`/`public-port` 配置的真实生效验证） |
| 第二个真实客户端 | 真实服务器多人同屏同步验收 |
