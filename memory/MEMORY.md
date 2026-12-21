# Long-term Memory

世界观与偏好见 `USER.md`、`SOUL.md`。项目细节与操作手册放在 wiki，按需查阅。

## Wiki

- 索引与入口：[`wiki/index.md`](wiki/index.md)
- 主要页面：
  - [mc-java-web 项目笔记](wiki/mc-java-web.md) — 浏览器内进入 Minecraft Java 服务器的开源项目（仓库结构、架构决策、协议、测试与基准、Paper 插件形态、产品化整改要求）。改动该项目前先读。
  - [本机执行环境与工具链](wiki/agent-environment.md) — Node/JDK/Maven/Chromium 路径、`gh` 凭据位置、命令安全守卫的拦截规则与绕过禁止、写探测脚本的姿势。跑构建/测试/网络探测前先读。

## 当前活跃任务

- mc-java-web 项目（仓库 `gykf123/mc-java-web`，本地 `/root/.nanobot/workspace/proj/mc-java-web`）：细节全部在 [`wiki/mc-java-web.md`](wiki/mc-java-web.md)，改动前先读。**下一步主线**：把 Paper 插件从「会话式中继」重写为「纯协议中继」（插件内嵌 MC 协议客户端向 `127.0.0.1:<server-port>` 真实 TCP 登录，服务端看到具名真实玩家；WS 端点仍由 `RelayServer` 提供，保留 Origin 白名单/限流/会话上限）——先改 `docs/ARCHITECTURE.md` 第 9 节再动 Java，参考 `gateway/src/modes/liveMode.ts`。
- 已完成并验证：区块窗口 `73ed3b4`、嵌入方块 `801ecfd`、Paper 包名去个人化 `0e2a248`、开始页视觉重做并上线 `c263107`、Paper 默认只读安全整改 `562b158`、产品化 README + CONTRIBUTING + CHANGELOG `a57b106`（最新已推送，工作区干净）。
- 稳定 wss 后端仍未拿到：免费托管注册已系统性判死（HF AWS WAF、Render hCaptcha、Back4app Cloudflare、Northflank 验证脚本加载失败、Koyeb/Deno 超时、clawcloud 解析失败、Zeabur 关停、Fly.io altcha PoW + 无免费层需绑卡、alwaysdata 强制信用卡）；GitHub Codespaces 能跑网关但端口转发注册不上。**待用户提供 VPS / 域名 DNS / Pages 自定义域**；线上 Pages 仍内嵌失效 serveo 地址（仓库变量 `VITE_GATEWAY_URL`），换后端后用 `.cache/verify/publish-gateway-var.sh` 重设并触发 `deploy-pages.yml`。
