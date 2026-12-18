# Minecraft Java Web Client

> 在浏览器里加入 Minecraft Java 版服务器：Three.js 前端 + Node 协议网关 + GitHub Pages + VPS。
> 项目处于早期迭代中（M1 调研完成）。**VPS / 域名 / 目标服务器待用户提供**，相关分支标注 ⏳，离线演示模式可独立运行验收。

## 访问地址

| 入口 | 地址 | 状态 |
|---|---|---|
| 前端（GitHub Pages） | `https://mc.example.com`（自定义域待绑定） | ⏳ 待域名 |
| 网关（VPS WSS） | `wss://api.example.com`（A 记录待接入） | ⏳ 待 VPS |
| 本地离线演示 | `http://localhost:5173` | ✅ 可运行 |

## 架构

```
浏览器(Three.js渲染+输入) --wss--> [VPS Nginx 443 TLS] --> [Node 网关 minecraft-protocol] --> TCP --> MC Java 服务器
        |                              Origin 白名单            每会话 WS<->TCP 双端            |
    Pages 静态托管                    仅放行 mc.example.com     worker_threads 解压/解析      出站 25565
  mc.example.com                                                                       (不可达则离线演示)
```

完整设计见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

## 当前状态 / 进度

- [x] M1 调研选型与架构文档（含出站探测结论模板、域名/TLS 规划、跨域方案）
- [x] 仓库初始化（README / LICENSE / .gitignore / docker-compose，零密钥）
- [ ] M2 前端 + 网关 + Nginx + 两条 Actions 骨架
- [ ] M3 最小链路（离线演示：内置世界 + 本地机器人，渲染出一个方块）
- [ ] M4 增量迭代（移动 → 地形 → 方块交互 → 聊天 → 多人 → HUD → 性能 → 重连）
- [ ] M5 测试（单测 / 集成 / E2E / 跨域 / 基准）与文档
- [ ] M6 部署（Pages 前端 + VPS 网关），真实连接验收

## 已验证版本矩阵

| MC 版本 | 状态 |
|---|---|
| 1.20.x | ⏳ 待测（VPS/服务器待提供） |

不支持的版本会在登录前明确提示。

## DNS 与部署步骤（待用户提供域名后执行）

1. **DNS**
   - `mc.example.com` → CNAME → `<user>.github.io`（Pages 自定义域，按 GitHub 提示加 TXT 验证）。
   - `api.example.com` → A → VPS 公网 IP。
2. **Pages 前端**：`.github/workflows/deploy-pages.yml` 构建 `frontend/` 并用 `actions/deploy-pages` 发布；Settings → Pages → Custom domain 绑定 `mc.example.com`。
3. **VPS 网关**：`.github/workflows/deploy-gateway.yml` 用 Secrets（`VPS_HOST/USER/PORT/SSH_KEY`、`DOMAIN`）SSH 到 VPS 执行 `git pull && docker compose up -d --build`；certbot 为 `api.example.com` 签证书。
4. **回退**：若 Pages 自定义域不可用，前端改由 VPS Nginx 同机托管，更新本 README 说明原因。

## 本地运行（离线演示模式，无需 VPS）

```bash
# 网关
cd gateway && npm install && npm run dev
# 前端（另开终端）
cd frontend && npm install && npm run dev
```

浏览器打开 `http://localhost:5173`，页面显著标注「非真实服务器连接 · 离线演示模式」。

## 安全

- 仓库零密钥：私钥/token/密码只从环境变量或 GitHub Secrets 读取，`.env` 已忽略。
- 防火墙只开 22/80/443；网关内部端口只绑 localhost。
- 跨域 WSS 严格白名单，网关在 WS 升级阶段校验 Origin，禁止 `*`。

## 文档

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) 架构与选型
- [`docs/BENCHMARK.md`](docs/BENCHMARK.md) 性能基准（待测试）
- [`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md) 验收清单（待测试）
- [`docs/REPLICATION.md`](docs/REPLICATION.md) 视觉复刻对照清单（待实现）
