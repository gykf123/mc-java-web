# 变更日志（Changelog）

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与
[语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### 新增

- **部署：Cloudflare 命名隧道编排档**。`docker-compose.yml` 增加 `cloudflared` 服务（`profiles: ["tunnel"]`），
  `.env` 填 `TUNNEL_TOKEN` 后 `docker compose --profile tunnel up -d --build` 即可把网关暴露为
  `wss://<tunnel-host>/ws`，无需开放 80/443 或 certbot 证书；README 补「3.1 备选：Cloudflare 命名隧道」。

- **背包界面（E 键）**：完整玩家背包（windowId=0）同步与点击交互。
  - 网关：`liveMode` 改为跟踪 46 个容器槽的**原始 Slot**（盔甲 5-8 / 主背包 9-35 / 快捷栏 36-44 / 副手 45）与光标物品、
    `stateId`；`window_items` / `set_slot` / `set_cursor_item` / `set_player_inventory`（1.21.2+）全部接入；
    新增纯逻辑模块 `gateway/src/world/inventory.ts`，按原版规则预测一次点击的结果
    （普通点击左/右键、Shift 快速移动、数字键换槽、Q 丢弃、双击收集），生成 `changedSlots` 与 `cursorItem`
    随 `window_click` 发往上游；离线演示模式复用同一套预测逻辑并下发演示主背包（27 格）。
  - 协议：`inventory` 消息新增 `main`（27 格）/ `armor`（4 格）/ `offhand` / `cursor` 字段（`slots` 仍为快捷栏，向后兼容）；
    新增客户端消息 `click_slot`（槽号 -999 或 0..45、按键 0..8、模式 0..6），协议层校验越界。
  - 前端：`hud.ts` 新增背包界面（半透明遮罩 + 原版风格面板：盔甲 / 副手 / 主背包 3×9 / 快捷栏 1×9 + 跟随鼠标的光标物品），
    左键拿起放下合并、右键分半、Shift+左键快速移动、数字键 1-9 换槽、Q 丢弃、双击收集、点遮罩丢出；
    `main.ts` 统一处理 E / Esc 开合与按键，打开时冻结输入与本地物理并释放指针锁定；触屏新增「背包」按钮。
  - 测试：`gateway/test/inventory.test.ts`（23 项：映射、点击预测、协议校验）+ 离线背包点击集成测试 4 项；
    `frontend/e2e/smoke.mjs` 增加「E 打开背包 → 点击拿取 → 放到空槽 → Esc 关闭」4 项断言。

- **方块覆盖扩充：47 → 143 种（id 0..142），图集 50 → 163 槽位**。
  - 新增 6 种木材（云杉 / 白桦 / 丛林 / 金合欢 / 深色橡木 / 樱花）各配原木、木板、树叶贴图；
    16 色羊毛（含地毯 / 混凝土同色近似）、红沙 / 红砂岩 / 平滑砂岩、泥巴 / 泥砖、玄武岩、灵魂沙 / 灵魂土、末地石、
    紫珀块、海晶石、海晶灯、苔藓块、滴水石块、石英块、紫水晶块、陶瓦、浮冰 / 蓝冰、下界砖块 / 红色下界砖块、
    下界疣块、干草块、南瓜、西瓜、骨块、木桶、烟熏炉、高炉、哭泣的黑曜石等；
    以及 33 种**植物**（花 / 草 / 蕨 / 蘑菇 / 火把 / 竹子 / 甘蔗 / 藤蔓 / 海草等）改为十字交叉模型渲染。
  - 网关映射重写为「精确表 → 材质/形状规则 → 通配兜底」：楼梯 / 台阶 / 墙 / 栅栏 / 门 / 活板门 / 告示牌按材质映射到
    对应完整方块（不再一律木板），`deepslate_*_ore` 归到对应矿石，染色玻璃 / 陶瓦按近似处理。
  - 图集 `frontend/public/textures/atlas.png` 重新从官方 1.21.4 客户端 jar 生成（256x176，16 列 × 11 行，163 槽位），
    `tools/build-atlas.py` 的 `ORDER` / `MAP` / `TINT` 与 `CREDITS.txt` 同步更新；程序化回退图集为扩充瓦片补了按名称取色。
  - 网格化 `mesher.ts` 新增十字模型（双面几何、不参与面剔除），光照对十字模型不衰减，音效材质按名称归类。

### 修复

- **1.21.4 真服交互闭环修复（本地网关 → `jint.mcsh.gg:25565` 实测）**：
  - `teleport_confirm` 与 `player_loaded`（1.21.2+）回执：此前服务端一直把玩家当加载中，移动与挖掘均被忽略。
  - `position_look` 心跳：站定挖掘时前端不产生移动包，Paper 1.21.4 依赖持续位置包推进挖掘进度；
    心跳在收到服务器权威出生坐标后才启动，避免初始 `(0,0,0)` 触发「Flying is not enabled」。
    `MovementFlags` 改为 `{ onGround }` 对象（传数字会被序列化为 false，导致 5 倍挖掘减速与反复纠偏）。
  - 转头即时上报：鼠标 / 触屏 / `setPose` 的视角变化与 `onGround` 变化立即发 `move`，服务端据此校验挖掘朝向；
    同坐标位置纠偏不再覆盖玩家视角或打断挖掘。
  - 挖掘时序：`dig start` 后按原版公式估算服务端破坏耗时（含手持工具与离地惩罚）再发 `block_dig` status 2；
    `abort` 发 status 1，递增 `sequence`；取消跟随服务端 `position` 硬同步。
  - 上游 `block_change`（1.20.1–1.21.4）→ `stateIdToPalette` → `block_set` 转发，真实破坏/放置/他人改动即时反映到画面并播放碎屑音效。
  - 放置包还原原版语义：`block_place` 的 `location` 为被点击方块、`direction` 为命中面（前端 `faceFromNormal` 提供面号）。
  - 传送后请求缺失区块；`welcome` 中 `onGround` 初值修正。
  - 新增 `gateway/test/liveProtocol.test.ts`（3 项）与 `frontend/tests/controls.test.ts` 面号测试。

- **补齐 1.21.2+ 原版客户端心跳（`tick_end` / `look` / `position`）**：
  对照 `jint.mcsh.gg:25565`（1.21.4 协议 / ViaVersion 1.21.5 后端）与 mineflayer 成功放置包逐字段复验发现，
  服务端处理 `block_place` 依赖客户端每 tick 的 `tick_end` 回执以及周期性 `look` / `position` 心跳；
  只发 `position_look` 时服务端会确认 `sequence`（`acknowledge_player_digging`）却静默回滚放置（背包不扣、无 `block_change`），
  而挖掘不受影响。网关现对 1.21.2+ 会话每 50ms 发 `tick_end` + `look`、每 1000ms 发 `position`，
  并在会话关闭时清理定时器。独立 mineflayer 客户端实测放置成功（手持泥土/沙子扣减 + 服务端 `block_change`），
  浏览器经网关的右键放置 E2E 在该服仍受会话状态差异影响，详见 `docs/ACCEPTANCE.md`。

- **真服约 60 秒掉线（disconnect.timeout）**：该服务器（含反挂机插件）会高频下发 play `ping` 包，原版客户端收到后
  逐包回 `pong`；`minecraft-protocol` 只自动回 `keep_alive`、不处理 `ping`（`keepAlive: true` 与周期位置包都无效），
  服务器约 60 秒后按 `disconnect.timeout` 踢出，与 AuthMe 登录无关。网关 live 模式现监听上游 `ping` 并回落相同
  `id` 的 `pong`（`gateway/src/modes/liveMode.ts`）。实测：不回 pong 时登录后 60 秒被踢；修复后经本地与公网网关
  连续在线 85s / 72s 均未掉线。
- **方块贴图改为 Minecraft Java 1.21.4 官方原版贴图**：替换掉此前的第三方开源贴图包
  [Pixel Perfection](https://github.com/minetest-texture-packs/Pixel-Perfection)（CC-BY-SA 4.0）。
  `frontend/public/textures/atlas.png` 现逐格取自官方客户端（图集随后扩充为 256×64 / 50 槽位，见下方「方块种类扩充」）
  `assets/minecraft/textures/block/*.png`；`grass_top` / `leaves` / `water` 为原版灰度 tint 贴图，
  按游戏内默认 biome 色乘算；`water` / `lava` 动画条取第 1 帧。
  `tools/build-atlas.py` 改为从官方客户端 jar（SHA-1 校验）生成，支持 `--jar` 离线复现；
  同步更新 `CREDITS.txt`、`README.md`、`docs/`、`frontend/tests/atlasPack.test.ts` 与
  `frontend/src/textures/atlas.ts` / `frontend/src/main.ts` 注释。

### 新增

- **太阳阴影 / 投影**：自建 1024² 深度 pass（正交相机沿太阳方向覆盖玩家周围 ±44 格），
  方块与水面材质 `onBeforeCompile` 注入 3×3 PCF 深度比较，被遮挡区域压暗；树叶/玻璃按
  alphaTest 镂空投影、实体投影；太阳方向/玩家移动 2 格/区块变化时按需重渲染，夜晚与
  太阳贴近地平线时自动淡出；桌面默认开启、触屏设备默认关闭（`?shadow=1` / `?shadow=0` 可强制覆盖）；
  `frontend/src/render/shadow.ts` 纯逻辑 + `tests/shadow.test.ts` 5 项；720p 软件光栅 FPS 对照见 `docs/BENCHMARK.md` 2.3。
- **长稳测试脚本**：`frontend/e2e/longrun.mjs`（`npm run e2e:longrun`）周期采样 FPS / JS 堆 / 区块数，
  30 分钟挂机结果写入 `docs/BENCHMARK.md` 2.3（堆 24.9→24.0MB、区块恒 49、0 报错）。
- **内置像素字体**：引入 Monocraft（SIL OFL 1.1）像素字体拉丁/符号子集
  `frontend/src/assets/fonts/monocraft.woff2`（3.7KB，`tools/build-font.py` 从官方 release
  下载并校验 SHA-256 后子集化可复现，许可文本 `OFL.txt` 随仓库分发），`--font-pixel` 首位，
  标题/按钮/F3/聊天等英文数字呈现 Minecraft 风格像素字形；中文回退系统字体。
  Minecraft 官方字体（Mojangles）受版权保护，不随仓库分发。
- **暂停菜单（Esc）**：游戏中按 Esc 打开原版风格暂停菜单（半透明遮罩 + 9-slice 面板），
  提供「回到游戏」「音效：开/关」「断开连接」；暂停时屏蔽键鼠/触屏输入并冻结本地物理
  （多人服务器世界照常运行，与原版一致），Esc 或按钮返回；触屏模式右上角新增「暂停」按钮；
  「断开连接」结束会话并回到开始页，可重新加入或点「重新连接」。`hud.ts` / `controls.ts`（`setPaused`）。
- **方块种类扩充（47 种，id 0..46）**：调色板与图集同步扩充 16 种真实服务器常见方块——青金石矿石、
  红石矿石、绿宝石矿石、红砖块、书架、工作台、熔炉、平滑石头、裂纹石砖、雕纹石砖、粗泥、萤石、
  下界岩、黑石、方解石、白色羊毛。`atlas.png` 扩为 256×64（16 列 × 4 行、50 槽位），新瓦片逐格取自
  官方 1.21.4 客户端原版贴图；网关 `NAME_TO_ID` 增加对应映射（含 `deepslate_lapis/redstone/emerald_ore`
  改指对应矿石、`coarse_dirt` 独立、`*_wool` 暂映射白色羊毛），HUD 物品图标经 `blockId` 自动生效；
  `tools/build-atlas.py` 与 `atlasPack.test.ts` / `protocol.test.ts` 同步更新。
- **真实玩家皮肤**：网关从 `player_info` 的 `textures` 属性（base64 JSON）解出皮肤 URL（强制 https，
  `gateway/src/protocol/skin.ts`）；前端按 URL 加载并缓存（`Renderer.skinFor`），套用与默认 Steve 相同的
  64×64 UV 分面映射，加载失败回退默认皮肤；`players`/`player_move` 消息合并时保留已有位置与 `skinUrl`。
- **平滑光照 / 洞穴变暗**：`frontend/src/render/lighting.ts` 新增天光传播（垂直直射 + 6 邻 BFS 水平扩散，
  水/树叶/玻璃每格衰减 1）与顶点 4 格平滑；`mesher.ts` 将天光亮度与 AO 相乘写入顶点色，
  封闭洞穴自然变暗、洞口有光线渐变；`tests/lighting.test.ts` 7 项。
- **经验条 / 等级**：网关解析 1.21.4 `experience` 包（`experienceBar` / `level` / `totalExperience`）下发 `experience` 消息；
  HUD 在快捷栏上方渲染原版位置经验条与等级数字，数据只来自服务器，离线模式恒为 0 级空条。
- **昼夜循环 + 日月**：网关解析 1.21.4 `update_time` 下发 `time` 消息，前端按服务器真实时间驱动
  天空/雾色/方块亮度与日月位置；`frontend/src/render/daylight.ts`（`skyPalette` / `celestialDirection`
  / `wrapDayTime`），离线模式本地推进并标注。
- **原版风格 2D 云层**：周期噪声像素云纹理（`render/clouds.ts`），随世界时间漂移、随昼夜变暗。
- **粒子效果**：破坏方块碎屑（按方块取色）/ 落地尘土 / 入水水花，`InstancedMesh` 固定容量对象池
  （`render/particles.ts`）。
- **官方原版音效**：脚步（按方块材质分 6 类）/ 破坏 / 放置 / 玻璃碎 / 水花 / 受伤 / 点击，
  取自 Minecraft 1.21.4 官方音效资源（`frontend/public/sounds/*.ogg`，`tools/build-sounds.py` 可复现），
  Web Audio 播放、随机变体、M 键静音（`render/audio.ts`）。
- **生物模型 / 官方皮肤 / 摆臂动画**：
  - 网关解析 1.21.4 `spawn_entity`（实体类型 varint → 类型名，如 `pig`/`zombie`）并修正
    `rel_entity_move` / `entity_move_look` 的 1/4096 单位位移换算；`entityType` 随 `player_move` 下发。
  - 前端 `render/mobs.ts` 按实体类型归类体型（人形 / 四足 / 鸡 / 蜘蛛 / 苦力怕 / 通用盒子）+ 中文名牌，
    未知实体不冒充具体生物；`render/skin.ts` 实现官方默认 Steve 皮肤 64×64 标准 UV 分面映射
    （`frontend/public/textures/steve.png`），真人玩家优先用皮肤、失败回退纯色。
  - 摆臂/迈腿动画：按水平位移累积相位（`limbSwing`/`limbAngle`），四肢枢轴左右反相摆动。
- **挖掘进度 + 方块破坏裂纹（按硬度计时）**：
  - `frontend/src/world/blocks.ts`：新增 `HARDNESS` 硬度表与 `blockHardness(id)`（基岩 `Infinity` 不可破坏、
    石头 1.5s、黑曜石 50s、泥土/沙砾 0.75s、原木/木板/圆石 2.0s 等）、
    `crackStage(progress)` 进度→裂纹级数（1..9）。
  - `frontend/src/input/controls.ts`：左键改为「按住挖掘」状态机（`beginBreak` / `endBreak` / `tickBreak`），
    目标切换或不可破坏方块自动重置；新增纯函数 `advanceBreak(progress, dt, hardness)`。
    `breakBlock()` 立即破坏路径保留（E2E 与触屏点按依赖）。
  - `frontend/src/render/renderer.ts`：新增裂纹覆盖层（`BoxGeometry(1.004)` + `MeshBasicMaterial`，
    `polygonOffset` / `depthWrite: false` / `renderOrder: 3`），`setCrack(x, y, z, progress)` 按
    `crackStage` 切 `map.offset.x`；`setCrackTexture()` 注入贴图；新增只读 `crackVisible` 诊断属性。
  - `frontend/public/textures/crack.png`（160×16，横向 10 格，stage0 全透明、stage1..9 不透明像素递增）
    由 `tools/build-crack.py` 程序化生成（不使用 Mojang 素材）。
  - 新增 `frontend/src/textures/crackMeta.ts`（无 three 依赖的常量，供单测引用）、
    `frontend/tests/breaking.test.ts`（10 项：硬度表 / `advanceBreak` / `crackStage` 单调性 / PNG 尺寸与各级像素递增）。
  - `frontend/e2e/smoke.mjs` 新增断言「按住挖掘显示裂纹进度层」（按住 → 裂纹可见，松开 → 不可见）。
- **Tab 键切换玩家列表**：`hud.togglePlayerList()` 接入 Tab 键（`preventDefault` 阻止浏览器焦点切换），
  E2E 新增断言 `Tab 键切换玩家列表`。
- **顶点环境光遮蔽（AO）**：`frontend/src/render/mesher.ts` 新增 `computeAO()`，每个面顶点采样面外侧
  2 个侧邻 + 1 个角邻方块，分 4 档亮度（0.5 / 0.68 / 0.84 / 1）写入顶点色；按 AO 各向异性
  （`ao[0]+ao[2] > ao[1]+ao[3]`）翻转对角线剖分，避免明暗错位。水不参与遮挡。
  新增 `frontend/tests/ao.test.ts`（7 项）。

### 性能

- **网格重建队列（`frontend/src/render/meshQueue.ts`）**：区块到达 / 方块改动触发的重建请求去重合并，
  按 8ms 时间预算分批 flush。初始 49 区块的 245 次网格化请求去重为 77 次，避免一次性卡住 Worker。
  新增 `frontend/tests/meshQueue.test.ts`（6 项）。
- **触屏设备降级**：像素比上限 1.25（桌面仍为 2，可用 `?dpr=` 覆盖）；开始页视距默认 2（桌面仍为 3）。
- 渲染循环内每帧位置快照改为模块级复用对象，减少 GC 抖动。
- `frontend/e2e/smoke.mjs` / `bench.mjs` 端口支持 `E2E_GW_PORT` / `E2E_FE_PORT` 覆盖，
  避免与本机已占用的网关 / 开发服务器冲突。

### 新增

- **真实 16x16 方块贴图 atlas**：前端不再用程序化色块，改为开源贴图包
  [Pixel Perfection](https://github.com/minetest-texture-packs/Pixel-Perfection)（CC-BY-SA 4.0）合成的
  `frontend/public/textures/atlas.png`（256x32，16 列 x 2 行，32 个槽位）。
  后 15 个槽位（深板岩 / 凝灰岩 / 闪长岩 / 安山岩 / 花岗岩 / 铜矿石 / 熔岩 / 砂岩 / 粘土 / 苔石 / 石砖 / 冰 / 黑曜石 / 金矿石 / 钻石矿石）
  为同包内相近贴图调色改编（CC-BY-SA 4.0 允许，映射见 `CREDITS.txt`）。
  新增 `frontend/src/textures/atlas.ts`（加载 + 最近邻采样 + 失败回退）、`frontend/tests/atlasPack.test.ts`（5 项）、
  `tools/build-atlas.py`（从上游下载并合成，可复现）、`frontend/public/textures/CREDITS.txt`（署名与许可）。
  不使用任何 Mojang 官方素材。
- **触屏适配（iPad / 平板）**：`pointer: coarse` 自动启用（或 `?touch=1` 强制）。
  左侧虚拟摇杆移动（保留模拟幅度）、右侧滑动转视角、点按挖掘 / 长按（320ms）放置、
  跳 / 潜（点按切换）/ 聊按钮、点选快捷栏；聊天框打开时隐藏摇杆并屏蔽触屏输入。
  新增 `frontend/src/input/touch.ts`、`frontend/tests/touch.test.ts`（12 项）、
  `frontend/e2e/touch.mjs`（CDP 真实 touch 事件，15 项）。
- **Paper 插件重写为纯协议中继**：插件在进程内用自写 MC 协议客户端向 `127.0.0.1:<server-port>` 发起真实 TCP 登录，
  服务端看到的是具名真实玩家（进玩家列表、受服务端权限与反作弊约束），不再是「幽灵实体」。
  新增 `mc/McClient`、`mc/VarInt`、`mc/Nbt`、`world/ChunkCodec`、`world/PaletteMapper`；
  `player_info` 的 `chat_session` 按 option 解析，`player_chat` 按 1.20.4 实测布局解析。
- **快捷栏完全由服务器背包协议驱动**：前端不再硬编码新手物品，物品栏来自 `window_items` / `set_slot` /
  `set_cursor_item`；服务器没给物品就显示空手。仅离线演示模式显示并标注「演示物品」。
- **方块调色板扩展（16 → 31 种）**：新增深板岩 / 凝灰岩 / 闪长岩 / 安山岩 / 花岗岩 / 铜矿石 / 熔岩 /
  砂岩 / 粘土 / 苔石 / 石砖 / 冰 / 黑曜石 / 金矿石 / 钻石矿石；`NAME_TO_ID` 重写（植物→空气、
  `magma_block`→熔岩、`bubble_column`→水、栅栏/门/告示牌/墙/楼梯/台阶→木板、`deepslate_*_ore` 映射）。
  连真实 1.21.4 服务器核对 9 区块 884736 方块：被降级为石头的未知方块从 16 万降到仅 `lapis_ore` 80 个。
- **出生地形核对**：`gateway/scripts/verify-chunk-decode.mjs` 修好（无 spawn 时取首区块中心、从该列最高非空气方块向下抽查、
  打印 biome）；实测首区块 (2,-42) 中心列 y=68 grass_block→3、y=67..65 dirt→2、y=64..61 stone→1，biome 全 section 为 `river`。
- **F3 调试面板新增 biome**：显示当前所在区块的 biome（缺失时显示「未知」）。
- **Paper 插件下发真实 biome**：插件在 configuration 阶段解析 `registry_data`（1.20.4 实测为单个 anonymous NBT compound，
  key 为注册表名，value 为 `{type, value:[{name,id,element}]}`），按 `id` 建立 biome 名表，
  随区块一起下发 8 个 section 的 biome 名，F3 在 paper 模式下显示的是服务器真实 biome。
  新增 `mc/Nbt.java`（通用 anonymous NBT 解析）。本地 Paper 1.20.4 实测 109 个区块全部带 biome
  （`minecraft:forest` / `minecraft:taiga`），Playwright 只读 E2E 输出 `PAPER-BIOME-PASS`。

### 安全

- Paper 插件新增 `allow-block-edit`（默认 `false`）：浏览器会话默认只读，`block_set` 回 `error: read_only`。
- 文档删除「观察者幽灵实体 / 不受反作弊影响」等表述，改为诚实描述现状与目标形态。

### 文档

- 新增 `CONTRIBUTING.md`、`CHANGELOG.md`、`SECURITY.md`。
- `docs/ARCHITECTURE.md` 第 9 节改写为纯协议中继（含实现状态与真实运行记录）。
- README 更新：真实链路验收（Cloudflare 命名隧道 → 本机网关 → 真实 1.21.4 服务器）、
  Paper 插件限制说明改为纯协议中继现状、快捷栏真实背包说明。

### 验证

- 本地真实 Paper 1.20.4 (build 499) 重启加载新 jar：`scripts/test-paper-relay.mjs` **12/12 PASS**，
  服务端日志出现具名玩家 `joined the game` / `logged in with entity id`，日志中协议异常计数为 0。
- 真实 1.21.4 离线模式服务器（经 Cloudflare 命名隧道）：进服 / 聊天 / `/register` + `/login` / 移动 / 挖掘放置通过；
  iPad Safari 真机可玩。
- 触屏 E2E（`npm run e2e:touch`，Chromium `hasTouch` + CDP `Input.dispatchTouchEvent`）：**15/15 PASS**
  （摇杆前进 2.86 格 / 松开停止 / 滑动转视角 25° / 点按挖掘 / 长按放置 / 跳跃 0.92 格 / 聊天按钮 / 零 pageerror）。

## [0.1.0] — 2026-12-19

### 新增

- Vite + TypeScript + Three.js 前端：区块网格化（相邻面剔除 + 按区块合并）、Web Worker 网格化、
  图集纹理最近邻采样、HUD（准星/血条/饥饿/快捷栏/手持物）、像素字体与 9-slice 按钮。
- 输入：WASD、空格跳、Shift 潜行、鼠标锁定、滚轮切物品栏。
- Node 协议网关：`offline` 离线演示模式（内置世界 + 本地机器人）与 `live` 真实服务器模式
  （`minecraft-protocol` 登录/加密/压缩/编解码），WS 升级阶段 Origin 白名单、令牌桶限速、会话上限。
- Paper 插件形态中继（Java 17）：jar 丢进 `plugins/` 即部署，控制台打印可点击的在线体验链接。
- 部署：GitHub Pages 工作流、VPS 网关工作流、Nginx 反代模板、Docker Compose、certbot 脚本。
- 测试：前端单测 35 项、网关 63 项、Playwright E2E 17 项、性能基准、Paper 插件集成 12 项。
- 文档：`docs/ARCHITECTURE.md`、`docs/BENCHMARK.md`、`docs/ACCEPTANCE.md`、`docs/REPLICATION.md`。

### 已知限制

- 自有 VPS + 自定义域名部署待用户提供凭据与 DNS（真实链路已用 Cloudflare 命名隧道验证）。
- Paper 插件仅支持离线模式服务端（`online-mode=false`）；正版验证服请用方案 A。
