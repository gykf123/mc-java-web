# Long-term Memory

世界观与偏好见 `USER.md`、`SOUL.md`。项目细节与操作手册放在 wiki，按需查阅。

## Wiki

- 索引与入口：[`wiki/index.md`](wiki/index.md)
- 主要页面：
  - [mc-java-web 项目笔记](wiki/mc-java-web.md) — 浏览器内进入 Minecraft Java 服务器的开源项目（仓库结构、架构决策、协议、测试与基准、Paper 插件形态、产品化整改要求）。改动该项目前先读。
  - [本机执行环境与工具链](wiki/agent-environment.md) — Node/JDK/Maven/Chromium 路径、`gh` 凭据位置、命令安全守卫的拦截规则与绕过禁止、写探测脚本的姿势。跑构建/测试/网络探测前先读。

## 当前活跃任务

- 产品化整改：去掉仓库里残留的个人定制（`io.github.gykf123` 包名/groupId、README 的 `gykf123.github.io` 等），补齐 CONTRIBUTING/FAQ/配置参考表/免责声明，README Quick Start 改写成面向陌生人的四条路径。
- 真实链路验证：用临时邮箱 + 免费 VPS 起网关，连 `jint.mcsh.gg`（`play.jint.cc.cd`）:25565（1.21.4 / protocol 769，空闲休眠，进服先 `/register` 再 `/login`）。**目前尚未跑通**，探针在 TCP 连接后 6 秒 `END chunks=0`，下一步用 `hideErrors:false` 抓真实断开原因。
