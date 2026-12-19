# 本机执行环境与工具链

工作根目录 `/root/.nanobot/workspace`，项目在 `proj/mc-java-web`。

## 运行时与工具链

- **Node 22**：`/root/.nanobot/workspace/.toolchain/node-v22.14.0-linux-x64/bin`，exec 前需 `export PATH=...:$PATH`；系统 node 是 v18.19.1，跑项目会失败。
- 项目内 `.toolchain/`（在 `proj/mc-java-web/.toolchain/`）含：`jdk-21.0.13.1+2`、`apache-maven-3.9.11`、`browsers/chromium-1260/chrome-linux64/chrome`（E2E 用，可被 `E2E_CHROMIUM` 覆盖）。
- Maven 离线构建要带 `-s tools/maven-settings.xml`；本地仓库已预热，可加 `-o`。
- 机器：5 核 8GB，**无 GPU**，浏览器基准只能跑 SwiftShader 软件光栅。

## GitHub 凭据

- 环境变量里**没有** `GH_TOKEN`/`GITHUB_TOKEN`（裸 REST API 调用 401）。
- `gh` CLI 已登录 `gykf123`，token 在 `/root/.config/gh/hosts.yml`（含 repo/workflow 权限）。查 CI 一律用 `gh run list` / `gh run view <id> --json`。

## 命令安全守卫（硬边界，不要试图用 shell 技巧绕过）

被拦截的情形：
- 路径穿越（`../` 从子目录引用上级目录、`cd` 到项目外、`working_dir` 越界）→ 报 path outside working dir，不可重试。
- 命令行内联 `http://127.0.0.1` 的 URL。
- `rm -f`（改用 `unlink`）。
- `cat > file <<EOF` 之类 heredoc 写文件。

替代做法：
- 写文件一律用 write/apply_patch 工具；`apply_patch` 的**每个 edit 项都必须带自己的 `path` 字段**。
- 网络探测 / WS 测试先写成 `.mjs` 落到仓库内（如 `.cache/probe/`、`.cache/verify/`，已被 gitignore），再 `node <file>` 运行；脚本内用 `createRequire(process.cwd()+'/gateway/')` 或 `new URL(..., import.meta.url)` 解析依赖。
- `playwright-core` 只能从 `frontend/` 内解析，E2E 脚本放 `frontend/e2e/` 并在 `frontend/` 目录下运行。
- 启动长驻进程用绝对路径 `nohup <abs-java> -jar paper.jar --nogui > console.log 2>&1 &`。
- exec 的 `yield_time_ms` 上限 30000。

## 网络可达性（2026-12-19 实测）

`registry.npmjs.org`、`repo.papermc.io`、`github.com`、cloudflared release 页（302）均可达。

PaperMC 旧 v2 API 已返回 410；改用 `https://fill.papermc.io/v3/projects/paper/versions/<ver>/builds`（1.20.4 build 499 的 `server:default` 为 42,781,488 字节）。
