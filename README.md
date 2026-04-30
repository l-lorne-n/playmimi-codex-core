# playmimi / mimo 云端版

本项目是 `mimo` 的闭源云端版，目前主线已经从早期的 **Upstash Box + Codex** 迁移到：

```text
Vercel 持久化 Sandbox + OpenCode CLI + Kimi / Moonshot 模型
```

前端和 API 仍沿用现有 Next.js 产品形态，用户侧仍使用项目页里的 Chat / Preview / Apply / Versions 流程。代码里很多历史字段、路由和日志名仍然包含 `codex`，但当前 Vercel OpenCode 路径下实际执行器是 OpenCode CLI。

## 项目定位

- 框架：Next.js
- 数据库：PostgreSQL / Neon Serverless
- ORM：Drizzle ORM
- 认证：Clerk
- 存储：Vercel Blob / S3
- Agent 沙箱：Vercel Sandbox，持久化 per-session sandbox
- Agent 运行器：OpenCode CLI
- 推荐模型：Kimi 2.6 系列；当前代码默认值仍可通过 `OPENCODE_MODEL` 覆盖

本项目不维护 SQLite 产品数据库，不接入 Better Auth。OpenCode 自己在 sandbox 内部使用 sqlite 保存对话记录，这只是 agent runtime 内部状态，不是产品数据库。

## 当前架构

核心链路：

```text
用户输入 build 请求
  -> Next.js /api/chat
  -> ai_session / ai_session_turns 记录
  -> Vercel Sandbox per project/session
  -> sandbox 内执行 OpenCode CLI
  -> Kimi / Moonshot 模型生成或修改代码
  -> live-workspace 更新
  -> preview 返回 sandbox public port
  -> apply 将 workspace 源码提升为 durable project version
```

主要运行时目录：

```text
/vercel/sandbox/playmimi/projects/{projectId}/sessions/{sessionId}/live-workspace
/vercel/sandbox/.mimo-agent/opencode
/vercel/sandbox/.mimo-agent/opencode/data/opencode/opencode.db
```

其中：

- `live-workspace` 是当前项目的可编辑工作区。
- `.mimo-agent/opencode` 保存 OpenCode 运行时、配置、skill 和内部 DB。
- `.playmimi-preview` 保存 preview supervisor、Vite 临时配置和日志。
- `.playmimi-turn-records` 保存 OpenCode turn 的 stdout/stderr/status/result，便于长任务恢复。

## 已完成能力

- 可以在 Vercel Sandbox 内自动准备 / 解压 / 安装 OpenCode 运行时。
- 可以通过 Kimi / Moonshot key 连接对应额度。
- 可以自动注入当前原始版本的核心 PlayMimi skills。
- 可以正常发布 build 指令。
- 支持多轮 build。
- 支持 apply，将 sandbox 工作区源码提升成 durable project version。
- 支持返回当前最新 live preview。
- 支持返回老版本 historical preview。
- 支持 restore 老版本，并在 restore 后继续 build。
- 支持单个 chat / ai session 下复用同一个 OpenCode 上下文。
- 支持用本地 sandbox inspector 查看指定 Vercel Sandbox 内的文件结构。
- 支持用 inspector 查询 OpenCode 内部 sqlite DB，包括 session、message、part，对排查线程上下文很有用。

## 当前注意事项

- 推荐使用 Kimi 2.6 模型；实际模型通过 `OPENCODE_MODEL` 配置。
- Preview 在少数情况下仍可能白屏或出现 `SANDBOX_NOT_LISTENING`。目前怀疑主要和 Vercel Sandbox 自动停止 / timeout / 资源规格有关，也可能和小规格 sandbox 同时跑 OpenCode、npm、Vite 有关。通常刷新网页会触发重新请求 preview 并恢复。
- 当前执行速度略慢，尤其是首次 build、首次 preview、依赖安装、沙箱恢复时。建议不要连续快速点击 build / apply。
- 目前每一个 project/session 会新建一个小 sandbox。后续可以演进为“每个用户长期复用一个 sandbox”，以减少冷启动和重复安装成本。
- 代码逻辑里仍大量保留 `codex` 字段、路由和命名，例如 `/api/chat/codex/...`、`codexSessionId`。这是迁移期兼容层，后续可以逐步替换为 `opencode` 或更通用的 `agent` 命名。
- Apply 偶发 500 可能来自 Vercel Blob 读取瞬时失败被误判为 durable 文件缺失。后续应给 durable storage read 增加 retry，并区分“真实不存在”和“网络/存储短暂失败”。

## 未完成功能

- 图片生成逻辑还没有集成进 OpenCode agent 路径。
- 当前 OpenCode 执行结果不是实时流式传输，主要依赖 turn-record 文件和轮询同步。
- Preview 白屏问题还需要继续做 sandbox timeout / vCPU / onResume 方向的验证。
- UI/API 命名仍是 `codex` 兼容层，尚未完成 OpenCode 命名清理。

## 环境变量

本地通常需要 `.env.local`。关键项如下：

```bash
# 基础
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_ENVIRONMENT=STAGING

# 数据库
DATABASE_URL=postgresql://...

# Clerk
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=...
CLERK_SECRET_KEY=...

# 存储
STORAGE_PROVIDER=blob
BLOB_READ_WRITE_TOKEN=...

# Vercel Sandbox
SANDBOX_PROVIDER=vercel-sandbox
VERCEL_SANDBOX_RUNTIME=node24
VERCEL_SANDBOX_TIMEOUT_MS=3600000
VERCEL_SANDBOX_VCPUS=1
VERCEL_SANDBOX_PORTS=3000,3200,4096,4200

# OpenCode
PLAYMIMI_AGENT_RUNNER=opencode-cli
OPENCODE_VERSION=1.14.28
OPENCODE_MODEL=moonshotai-cn/kimi-k2.6
MOONSHOT_API_KEY=...

# 如果你的 key 名叫 KIMI_API_KEY，也可以配置：
KIMI_API_KEY=...

# Vercel Sandbox 访问凭据
# 本地可用 vercel link / vercel env pull 方式，也可以显式配置：
VERCEL_TOKEN=...
VERCEL_TEAM_ID=...
VERCEL_PROJECT_ID=...
```

说明：

- `MOONSHOT_API_KEY` 会映射给 OpenCode 所需的 Moonshot/Kimi 环境变量。
- `OPENCODE_MODEL` 建议使用 Kimi 2.6；如果账户或模型路由暂不支持，可退回当前已验证的 Kimi 2.5 配置。
- `VERCEL_SANDBOX_TIMEOUT_MS` 建议先设长一点，减少 preview 因 sandbox 自动停止而白屏的概率。
- `VERCEL_SANDBOX_VCPUS=2` 值得用于 A/B 测试，但会增加资源消耗。

## 常用指令

安装依赖：

```bash
npm install
```

启动本地开发服务：

```bash
npm run dev
```

默认访问：

```text
http://localhost:3000
```

构建：

```bash
npm run build
```

运行生产构建：

```bash
npm run start
```

Lint：

```bash
npm run lint
```

TypeScript 检查：

```bash
.\node_modules\.bin\tsc.cmd --noEmit
```

Preview route contract 测试：

```bash
node --test tests\preview\preview-route.contract.ts
```

Playwright preview smoke：

```bash
npm run preview:smoke:install
npm run preview:smoke:auth
npm run preview:smoke
```

Drizzle：

```bash
npm run db:generate
npm run db:push
npm run db:studio
```

## Sandbox Inspector

本地 inspector 用于观察指定 Vercel Sandbox 的文件系统、preview 日志、OpenCode runtime 文件和 OpenCode sqlite DB。

启动方式：

```bash
node scripts\sandbox-inspector-server.mjs --name <sandbox-name> --port 8765
```

示例：

```bash
node scripts\sandbox-inspector-server.mjs --name playmimi-session-b597fe98-c4da6ee1-1df4301446c0 --port 8765
```

然后打开：

```text
http://127.0.0.1:8765
```

常用入口：

- `root`：浏览 `/vercel/sandbox`
- `.mimo-agent`：查看 agent runtime 根目录
- `.opencode` / `OpenCode DB`：查看 OpenCode 内部数据
- `playmimi/projects`：查看项目和 session workspace
- `Tree`：展示当前 root 下的文件树

OpenCode DB 功能：

- 默认查询：

  ```text
  /vercel/sandbox/.mimo-agent/opencode/data/opencode/opencode.db
  ```

- 可以看到：
  - `session` 表：OpenCode 内部线程
  - `message` 表：用户/助手消息
  - `part` 表：工具调用、文本、推理片段
- 点击 session id 可以过滤该 session 的对话记录。

## 关键名词解释

### Project

产品里的游戏项目。每个项目有 durable versions，例如 v1、v2、v3。

### Durable Project Version

已经 apply 到持久化存储的项目版本。historical preview 读取这些版本。

### AI Session

PlayMimi 自己的 agent 会话，存在 `ai_sessions` 表中。它管理 project、workspace、restore、apply 和 preview 生命周期。

### OpenCode Session

OpenCode 内部对话线程，id 形如：

```text
ses_2265a3209ffehpXmbnPsT0v1bS
```

当前 OpenCode 路径会把这个 id 存进历史字段 `ai_sessions.codex_session_id`，并用 `opencode run --session <id>` 继续同一个上下文。

### Turn

一次用户请求，例如“生成贪吃蛇”“把速度调快”。记录在 `ai_session_turns`。

### Build

允许 OpenCode 修改 sandbox workspace 的指令模式。当前主要产品路径使用 build。

### Apply

把 sandbox workspace 中可提升的源码文件写入新的 durable project version。不会把 `.mimo-agent`、`.playmimi-preview`、`.playmimi-turn-records` 等运行时文件写入项目版本。

### Restore

把项目恢复到某个 durable version，并以该版本为基础继续 build。OpenCode 上下文会继续复用，但 prompt 会明确提示当前 workspace 文件是事实来源。

### Live Preview

当前 sandbox live workspace 的预览。

### Historical Preview

已 apply 的历史 durable version 的只读预览。

### Vercel Sandbox

Vercel 提供的隔离微虚拟机。当前使用 persistent sandbox，文件系统可持久化，但运行中的进程仍会受 timeout / session stop 影响。

### OpenCode Runtime

安装在 sandbox 内的 OpenCode CLI、配置、skills、内部 DB 和执行记录。

## 当前推荐操作习惯

- 一次只发一个 build，等完成后再继续下一步。
- build 完成后等 preview 稳定，再点击 apply。
- 如果 preview 白屏或显示 `SANDBOX_NOT_LISTENING`，先刷新网页或重新切换 preview。
- 如果 apply 偶发 500，但 durable 文件实际存在，可以重试一次；后续需要补 storage retry。
- 排查上下文问题优先打开 inspector 的 `OpenCode DB`，确认是否复用同一个 `ses_*`。

## 后续优先级建议

1. 给 Vercel Blob durable read 加 retry，并区分真实缺失和临时网络错误。
2. 测试 `VERCEL_SANDBOX_TIMEOUT_MS=3600000` 对 preview 白屏的影响。
3. 测试 `VERCEL_SANDBOX_VCPUS=2` 对 OpenCode 和 preview 稳定性的影响。
4. 将图片生成链路接入 OpenCode。
5. 引入更自然的流式输出。
6. 将内部 `codex` 命名逐步迁移为 `opencode` 或 `agent`。
7. 评估从“每 project/session 一个 sandbox”演进到“每用户一个长期 sandbox”。
