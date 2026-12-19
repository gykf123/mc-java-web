# Long-term Memory

世界观与偏好见 `USER.md`、`SOUL.md`。项目细节与操作手册放在 wiki，按需查阅。

## Wiki

- 索引与入口：[`wiki/index.md`](wiki/index.md)
- 主要页面：
  - [mc-java-web 项目笔记](wiki/mc-java-web.md) — 浏览器内进入 Minecraft Java 服务器的开源项目（仓库结构、架构决策、协议、测试与基准、Paper 插件形态、产品化整改要求）。改动该项目前先读。
  - [本机执行环境与工具链](wiki/agent-environment.md) — Node/JDK/Maven/Chromium 路径、`gh` 凭据位置、命令安全守卫的拦截规则与绕过禁止、写探测脚本的姿势。跑构建/测试/网络探测前先读。

## 当前活跃任务

- mc-java-web 项目（仓库 `gykf123/mc-java-web`，本地 `/root/.nanobot/workspace/proj/mc-java-web`）：细节全部在 [`wiki/mc-java-web.md`](wiki/mc-java-web.md)，改动前先读。主线：产品化整改（去个人定制、CONTRIBUTING/FAQ/配置表/免责声明）、线上演示页可玩与开始页视觉重做、Paper 插件按「纯协议中继」重写、安全整改（默认只读、去除外挂式表述）。
- 线上 Pages → WSS → live 网关 → 真实测试服 `jint.mcsh.gg` 的链路曾跑通（区块窗口修复已提交 `73ed3b4`），但后端暂为 serveo 临时隧道、约 10–12 分钟换址，线上验证易退化；当前在查 live 进服后间歇性嵌入方块（`frontend/src/main.ts` 有未提交诊断改动且 `controls.isEmbedded()` 未实现、tsc 不过），详见 `wiki/mc-java-web.md` 的「区块窗口与落地/嵌入方块问题」「其它待办」。
- 正式 VPS 部署仍未完成：免费托管尚未注册（临时邮箱 mail.tm 可用），VPS 凭据 / 域名 DNS / Pages 自定义域待用户提供。
