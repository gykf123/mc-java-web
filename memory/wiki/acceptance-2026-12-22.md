# 真机验收报告与整改排期（2026-12-22，助手实测）

## 验收方式
助手用真实有头浏览器（Chromium + WebGL/Mesa llvmpipe）打开线上前端 `https://gykf123.github.io/mc-java-web/`，手动填网关 `wss://mcgw.fesui67.de5.net/ws`，真实连入测试服 `jint.mcsh.gg:25565`（1.21.4），5 秒拿到 welcome（`mode:live`，真实 entityId），逐项核对。网关当前 MODE=live。

## 逐项结论
| 项 | 结论 | 证据 |
|---|---|---|
| 触屏破坏/放置按钮 | ❌ 未做 | 触屏层 `frontend/src/input/touch.ts` 有点按=挖、长按=放，但**没有独立可见的破坏/放置按钮**；界面只有摇杆 + 跳/潜/聊。用户要的是显式按钮 |
| 真实贴图 | ✅ 已做 | atlas.png 256×32 真实 16×16（Pixel Perfection CC-BY-SA 4.0），`atlas.ts` 加载成功后 `renderer.setAtlas` 替换，实测画面是像素贴图 |
| 背包真实下发 | ✅ 已做 | 快捷栏来自 window_items/set_slot，无硬编码 |
| 移动/交互上传服务器 | ⚠️ 代码有，实测受阻 | `liveMode.ts` 有 position_look/block_dig/block_place/chat 上行；但服务器装 AuthMe 登录插件，未 `/login` 时移动/挖掘被服务器拒绝，表现为"没反应"。需登录后复验 |
| 超时 | ✅ 已缓解 | 历史上因上下文 7268 条导致，压缩后消失 |
| 实体渲染 | ❌ 缺口 | 网关 `liveMode.ts` 已转发 `named_entity_spawn` / `entity_teleport` / `rel_entity_move` / `entity_delta`，但前端 `main.ts` 的 switch 只有 `players`/`player_move`/`player_leave`，**没有 entity_delta / spawn 分支** → 怪物/动物实体渲染不出来（其他玩家有盒子人头像 `buildAvatar`） |
| 草显示异常 | ✅ 已做 | `bfc0f12` 调色板扩到 31 种 + 出生地形核对 |
| 线上入口 | ⚠️ 注意 | `mcjava.pages.dev` 是他人站点（boat 启动器），本项目真实前端是 `https://gykf123.github.io/mc-java-web/` |

## 整改排期（按优先级，逐项提交）

### P0（本轮必做）
1. **触屏显式破坏/放置按钮**：在触屏 HUD 加两个明确按钮（破坏/放置），点击走和键鼠相同的 `controls.breakBlock()` / `controls.placeBlock()` 路径（那两个方法已是自动化共用入口，别重复实现）。保留点按=挖/长按=放的手势，但按钮要有清晰图标和反馈。横竖屏都不遮挡视野。
2. **实体渲染接上**：前端 `main.ts` 的 switch 增 `entity_delta` / `named_entity_spawn` / `entity_teleport` / `player_leave` 对应分支，用现有 `buildAvatar()` 盒子人 + 名牌渲染其它实体（怪物先用不同颜色盒子区分），维护 entityId→mesh 的增删移动。网关已有这些消息，前端只要接。物品/`spawn` 包若不认就忽略，别报错。

### P1（P0 后）
3. **登录后真机复验移动/挖掘**：按 AGENTS.md 的真服说明，用 `/register <密码> <密码>` + `/login <密码>` 登录（别写进仓库），复验移动/挖/放是否真的上行到服务器。记录结论到验收文档。

### P2（有余力）
4. 登录插件 `/login` 提示在聊天区刷屏会影响观感，可在 HUD 侧做折叠或限频（前端纯展示层，别改服务器）。

## 注意事项
- 归档（consolidator）报错 `Archive provider did not complete (error)` 与会话共用 YXM DS，偶发。若上下文再次膨胀到读文件变慢，手动 `/compact`；压缩失败就重试一次。
- 宣传片已用真实录屏剪好放 `/workspace/宣传片/`，其中有触屏段和实体缺失的画面——整改后如重录可覆盖。
