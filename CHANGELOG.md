# 变更日志（Changelog）

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与
[语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### 安全

- Paper 插件新增 `allow-block-edit`（默认 `false`）：浏览器会话默认只读，`block_set` 回 `error: read_only`。
- 文档删除「观察者幽灵实体 / 不受反作弊影响」等表述，改为诚实描述现状与目标形态。

### 文档

- 新增 `CONTRIBUTING.md`、`CHANGELOG.md`。
- `docs/ARCHITECTURE.md` 第 9 节新增「现状（诚实标注）」与「权限与透明度」小节。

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

- 真实 VPS 网关 + 自定义域名部署待用户提供凭据与 DNS。
- Paper 插件当前为会话式中继，尚未重写为「纯协议中继」（进程内真实 TCP 登录）。
