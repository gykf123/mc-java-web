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

### 1.2 三种备选方案对比

| 方案 | 前端 | 后端 | 优点 | 缺点 | 结论 |
|---|---|---|---|---|---|
| **A. Pages 前端 + VPS Node 网关**（主方案） | GitHub Pages 静态站 | VPS 上 Node + `minecraft-protocol` | 前端全球 CDN、免运维；网关只做协议桥接，职责单一 | 需要 VPS、域名、DNS、TLS | ✅ 采用 |
| **B. 全托管 VPS**（回退） | Nginx 同机托管静态站 | 同机 Node 网关 | 不依赖 Pages 自定义域；部署简单 | 静态资源无 CDN、带宽受 VPS 限制 | ⚠️ Pages 自定义域受限时回退 |
| **C. 离线演示模式**（无 VPS 分支） | 同 A | 网关内置世界 + 本地机器人，不连真实服务器 | 无需 VPS / 域名即可完整验收渲染与交互 | 不是真实服务器连接 | ✅ 作为默认可运行模式，显著标注 |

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

- ✅ M1 选型完成：主方案 A + 回退 B + 离线演示 C。
- ⏳ 待用户提供：VPS 凭据、域名、DNS 接入、目标 MC 服务器 → 真实连接分支暂停。
- ✅ 可并行推进：前端渲染、交互、HUD、网关协议层、离线演示模式、测试、两条 Actions。
