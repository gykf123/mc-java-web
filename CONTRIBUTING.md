# 贡献指南（Contributing）

感谢你愿意改进 **Minecraft Java Web Client**！这是一个面向任意服主/开发者的开源项目，
欢迎 issue、文档修正、协议兼容、渲染优化与 Paper 插件改进。

## 行为准则

- 友善、就事论事；不针对个人。
- 不提交任何密钥、token、私钥、服务器密码、个人域名或私人服务器地址。
- 不提交任何绕过服务端规则（反作弊、权限、白名单）的功能。

## 开发环境

| 组件 | 要求 |
|---|---|
| Node.js | ≥ 22（网关与前端） |
| JDK | 17+（Paper 插件；本仓库用 21 验证） |
| Maven | 3.9+ |
| 浏览器 | 支持 WebGL2 的现代浏览器（Chromium/Firefox） |

```bash
git clone https://github.com/<your-account>/mc-java-web.git
cd mc-java-web

# 网关
cd gateway && npm install && npm run dev

# 前端（另开终端）
cd frontend && npm install && npm run dev

# Paper 插件
mvn -f paper-plugin/pom.xml package
```

## 提交前自测

```bash
cd frontend && npx vitest run && npx tsc --noEmit
cd frontend && npm run e2e          # 需要 Playwright 浏览器
cd gateway  && npm test
mvn -f paper-plugin/pom.xml package # 插件必须能编译打包
```

测试必须真实运行；PR 描述里请贴出实际输出摘要，不要写「应该通过」。

## 代码约定

- 语言：代码标识符与注释可用英文；文档正文用中文（本项目主要面向中文服主）。
- 提交信息：Conventional Commits（`feat:` / `fix:` / `docs:` / `refactor:` / `test:` / `chore:`），
  正文说明「改了什么 / 为什么 / 如何验证」。
- 不引入新的运行时密钥读取路径：配置一律走环境变量（网关）或 `config.yml`（插件）。
- 前端不直接持有任何服务器凭据；登录与协议细节只在后端。
- 新增协议字段时同步更新 `docs/ARCHITECTURE.md` 的协议表与测试。

## 目录速览

```
frontend/      Vite + TypeScript + Three.js 渲染与输入
gateway/       Node 协议网关（offline 演示 / live 真实服务器）
paper-plugin/  Paper 插件形态中继（Java 17）
nginx/         VPS 反代与 TLS 配置模板
scripts/       出站探测、证书、Nginx 渲染、插件集成测试
docs/          架构 / 基准 / 验收 / 复刻清单
```

## 报告问题

Issue 里请附上：

1. 复现步骤与期望行为；
2. 网关/插件版本与 MC 服务器版本（协议号）；
3. 相关日志（**先脱敏**：去掉域名、IP、账号、token）；
4. 浏览器与操作系统。

## 安全披露

发现安全问题请勿公开 issue，先通过仓库 Security 页面私下报告。

## 许可

提交贡献即表示你同意以 [MIT](LICENSE) 许可发布你的贡献。
