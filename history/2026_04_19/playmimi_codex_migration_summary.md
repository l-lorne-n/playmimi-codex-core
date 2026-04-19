# 2026-04-19 playmimi → Codex / Upstash Box 迁移总结

## 1. 本轮目标

本次对话的核心目标是：

> 在尽量保留 `playmimi` 现有产品外壳、PlayKit/Pixi 生成风格、项目版本体系和前端交互的前提下，逐步把原本基于 `chat-workflow.ts` 的自研 agent 路径，替换为以 **Codex + Upstash Box** 为核心的执行路径。

同时明确了几个关键方向：

- 保留 `playmimi` 的页面、预览、项目管理与版本管理
- 引入 **Codex engine path**
- 让 Box 作为**工作副本**，不是正式持久版本真相源
- 让 `playmimi` 的持久版本体系仍然是：
  - `projects/{projectId}/v{version}/...`
- 引入 `playmimi_skills` 作为仓库内主源
- 图片能力放在 **Box 外 host-side**
- Phase 1 采用 **伪流式**
- Codex 路径不再依赖 PlayKit 执行计费 gate

---

## 2. 已确认的架构决策

### 2.1 双版本体系
当前目标体系是：

- **Box 内工作版本**
  - session/workspace 维度
  - 可变、更适合 agent 工作中间态
- **playmimi 持久版本**
  - `projects/{projectId}/v{version}/...`
  - 正式项目版本、预览稳定源、发布基础

### 2.2 Apply 边界
Phase 1 明确采用：

- **turn 完成 ≠ 自动提交项目版本**
- 必须显式 `Apply/Commit`
- 预览默认只读**持久 committed version**
- 不直接读 Box head

### 2.3 Skills 路径
本轮最终确定：

- 仓库内主源：
  - `playmimi_skills/`
- 当前 Box 环境下默认同步目标：
  - `~/.codex/skills/playmimi/`
- 不为 Codex 增加额外 JSON 注册表
- 只保留我们自己的 manifest/version marker 作为同步检测依据

### 2.4 图片能力
图片能力已按以下思路拆分：

- Gemini / 去背景逻辑留在 **host-side**
- Box 不持有图片 provider key
- 后端提供：
  - preview
  - confirm persist
- 图片不需要先经过 Box

### 2.5 PlayKit 计费与运行时拆分
Phase 1 的原则是：

- **Agent 执行计费 / gate** 从 PlayKit 路径里拆出去
- **PlayKit 运行时约定** 尽量保留
  - `playkit-sdk`
  - `playkitGameId`
  - `shared_token` 契约（现阶段仍保留 legacy 逻辑）

---

## 3. 本次已完成的代码修改

以下为本轮真正已经做进去的主要改动。

### 3.1 聊天引擎边界：legacy / codex 双路径
新增了聊天引擎抽象，使 `/api/chat` 不再只绑定原始 legacy workflow。

**核心结果：**
- legacy 路径继续存在
- codex 路径可被选择
- route 不再因为 codex 未接完而直接爆掉

**主要涉及：**
- `lib/chat-engine.ts`
- `app/api/chat/route.ts`

### 3.2 AI Session 持久化基础
引入了 Codex 路径需要的会话持久化模型。

**新增概念：**
- `ai_sessions`
- `ai_session_turns`
- `ai_session_checkpoints`
- `ai_session_events`

**主要涉及：**
- `lib/db/schema-pg.ts`
- `lib/ai-sessions/types.ts`
- `lib/ai-sessions/repository.ts`
- `lib/ai-sessions/service.ts`
- `drizzle/0010_add_ai_sessions.sql`
- `drizzle/meta/_journal.json`

**作用：**
- 为 Codex path 记录 session / turn / checkpoint / event
- 明确区分：
  - baseVersion（持久项目版本）
  - workspaceVersion（Box 工作版本）

### 3.3 Codex entitlement / provider scaffold
新增了 Codex 执行 entitlement 状态管理。

**主要涉及：**
- `lib/codex-execution-entitlements/*`
- `app/api/user/codex-execution/status/route.ts`
- `app/api/user/codex-execution/connect/route.ts`
- `app/api/user/codex-execution/disconnect/route.ts`
- `app/api/user/codex-execution/bootstrap/route.ts`

**前端改动：**
- Settings 页面加入 Codex 执行卡片
- 允许用户看到 Codex entitlement 状态

**主要涉及前端：**
- `components/settings/providers/codex-execution-provider-card.tsx`
- `components/settings/providers/model-providers-section.tsx`

> 注意：这里做的是 **entitlement/provider scaffold**，不是完整 OAuth 浏览器授权流。

### 3.4 Upstash Box sandbox foundation
引入了 `playmimi` 自己的 sandbox 层。

**主要涉及：**
- `lib/sandbox/config.ts`
- `lib/sandbox/types.ts`
- `lib/sandbox/index.ts`
- `lib/sandbox/paths.ts`
- `lib/sandbox/providers/upstash-box.ts`

**作用：**
- 给后续 Box workspace、path policy、工作目录提供基础能力
- 默认工作区根路径支持配置与默认值

### 3.5 图片 backend 拆分为 preview / confirm
把生图能力拆为两段。

**新增后端：**
- `/api/projects/[id]/images/preview`
- `/api/projects/[id]/images/confirm`

**主要涉及：**
- `lib/agent/host-image.ts`
- `app/api/projects/[id]/images/preview/route.ts`
- `app/api/projects/[id]/images/confirm/route.ts`

**特点：**
- preview 不自动落盘
- confirm 才写入持久项目资产
- 图片 provider key 不进 Box

### 3.6 in-repo 技能树：playmimi_skills
把 `playmimi` 生成风格开始迁为技能主源。

**新增/调整：**
- `playmimi_skills/`
- `playmimi_skills/manifest.json`
- `lib/agent/skill-sync.ts`
- `lib/agent/skill.ts`（与新主源对齐）

**作用：**
- 形成仓库内技能主源
- 默认同步目标为：
  - `~/.codex/skills/playmimi/`

**明确说明：**
- `.mimo/*` 是项目产物，不是全局 skill

### 3.7 Codex 路径从 stub 进化为“真实持久化编排”
Codex path 不再只是一个空壳响应。

**现在已经能：**
- 创建 / 复用 ai session
- 创建 turn
- 记录 session 与 turn 信息
- 提供 session/turn 查询端点
- `/api/chat/edit` 回滚时终止相关 Codex session

**主要涉及：**
- `app/api/chat/route.ts`
- `app/api/chat/edit/route.ts`
- `lib/chat-engine.ts`
- `lib/ai-sessions/service.ts`

### 3.8 伪流式（phase 1）
已经实现了 Codex 路径的 phase-1 伪流式。

**新增接口：**
- `/api/chat/codex/sessions/[sessionId]`
- `/api/chat/codex/sessions/[sessionId]/turns/[turnId]`
- `/api/chat/codex/sessions/[sessionId]/turns/[turnId]/events`
- `/api/chat/codex/sessions/[sessionId]/turns/[turnId]/apply`

**前端改动：**
- `components/ChatWindow.tsx`
  - 增加 Codex 模式
  - 走单独提交逻辑
  - 轮询事件
  - 能收尾，不会一直 loading

**说明：**
- 当前伪流式仍是**合成/持久化驱动**
- 不是 Box daemon 的真实 token stream

### 3.9 Apply / Checkpoint 边界
已加入显式 apply 边界。

**后端：**
- `POST /api/chat/codex/sessions/[sessionId]/turns/[turnId]/apply`

**主要涉及：**
- `lib/ai-sessions/service.ts`
- `app/api/chat/codex/sessions/[sessionId]/turns/[turnId]/apply/route.ts`
- `lib/storage/versioning.ts`

**行为：**
- turn 完成不会自动 bump `project.currentVersion`
- apply 才是正式跨越 durable boundary 的入口
- 当前 placeholder 执行下，apply 多数会返回 **no-op**
- 但 checkpoint 记录是真实存在的

### 3.10 Codex 路径与 PlayKit 执行计费解耦
已经把 Codex 路径从旧 PlayKit 执行计费 gate 中拆出。

**后端：**
- `/api/chat` 里 balance / cooldown gate 只对 legacy 生效

**前端：**
- `ChatWindow` 中余额不足/冷却禁用只针对 legacy
- `project/[id]/page.tsx` 中 `CreditsDisplay` 在 Codex 模式下不再显示为执行计费入口

### 3.11 项目页前端入口补齐
为了能真正使用 Codex path，本轮补了前端入口。

**主要涉及：**
- `app/project/[id]/page.tsx`
- `components/ChatWindow.tsx`

**新增能力：**
- Legacy / Codex 切换按钮
- Codex 状态卡片
- Apply 按钮
- 保留 query 参数中的 `engine=codex`
- Codex turn accepted 后前端能跟踪当前 turn

### 3.12 Oracle 指出的高风险问题已修
后续又补了几处真实问题：

#### a) migration 缺失
- 已补 `0010_add_ai_sessions.sql`

#### b) `/api/chat/edit` 风险
- messageId 查询加了 `projectId` 范围
- rollbackVersion 做了边界校验

#### c) 图片 preview 权限缺失
- 已加入 ownership / maintainer 校验
- 加了大小限制

#### d) `/api/chat/codex/**` entitlement 缺失
- session / turn / events / apply 均补上 Codex entitlement 检查

#### e) 前端结构化错误处理
- `ChatWindow` 已支持解析 `chat_engine_error`

#### f) reload 后 Codex transcript 消失
- `app/api/projects/[id]/route.ts` 会把 Codex pseudo transcript 合并回项目消息输出

---

## 4. 当前“已经做到了什么”

现在这版代码，已经不是“只有计划”，而是一个**可运行的 phase-1 Codex 路径**：

### 现在已经具备：
- engine 分流（legacy / codex）
- codex entitlement 检查
- ai session / turn / checkpoint / event
- Box sandbox foundation
- 技能树主源 + sync 逻辑
- Codex 伪流式
- Apply 边界
- 图片 preview / confirm backend
- 项目页前端入口
- 旧 PlayKit 执行计费 gate 对 codex 的剥离

---

## 5. 当前仍然**没有真正完成**的部分

这部分很关键。

### 5.1 **真实 OAuth 浏览器授权流没做**
当前只做了：
- Codex entitlement scaffold
- connect/disconnect/bootstrap/status

**没做：**
- 跳 OpenAI OAuth 授权页
- callback
- code → token 交换
- refresh token
- 完整 host token service

也就是说：

> **当前没有真正完成 OpenAI/Codex OAuth 登录链路**

你之前提到的这些变量：

- `OPENAI_OAUTH_ISSUER`
- `OPENAI_OAUTH_CLIENT_ID`
- `OPENAI_OAUTH_CALLBACK_PORT`
- `OPENAI_OAUTH_CALLBACK_PATH`
- `OPENAI_OAUTH_SCOPES`
- `OPENAI_OAUTH_ORIGINATOR`

目前这版 `playmimi` **还没真正用上**。

### 5.2 **真实 Codex daemon / app-server / host-token service 没接进去**
现在有：
- session persistence
- sandbox foundation
- pseudo events
- UI 与 API 框架

但还没做：
- 真正唤醒 Codex daemon
- 真正 bootstrap Box 内 Codex app-server
- 真正 host token refresh/bootstrap
- 真正 turn 执行流

也就是说：

> 当前 Codex path 还是 **phase-1 编排骨架 + placeholder 执行**
> **不是完整的真实 Codex 执行闭环**

### 5.3 **Box 工作区和真实项目文件同步还没完全打通**
现在做了：
- 路径和模型
- sandbox foundation
- working version / durable version 边界

但还没完整做：
- 把 `projects/{projectId}/v{version}` 真正 materialize 到 Box workspace
- 让 Codex 真改 Box 文件
- 从 Box diff/promote 回 durable project version

所以：

> 当前 apply 是有边界的，但大多数结果仍是 **no-op**，因为真实 workspace diff 还没接进来

### 5.4 **playmimi_skills 的自动同步触发链还不算完成态**
已经有：
- `playmimi_skills/`
- `manifest.json`
- `skill-sync.ts`

但还需要确认/补齐：
- 它是否在 session bootstrap 时自动执行
- 是否在 Box reconnect 时自动做 version compare
- 是否有 repair/resync 触发策略

也就是说：

> **技能主源和同步基础已经做了**
> **但自动化 lifecycle 仍需再确认/补强**

### 5.5 **伪流式不是真正的 Codex token stream**
现在做的是：

- 后端事件轮询
- 前端 polling append

还没做的是：

- Box daemon 的真实 transcript/tokens 推流
- 真正的 SSE / websocket / daemon-to-host live stream
- 真正双向实时传输

所以：

> 当前只有**前端 → 后端 submit** + **前端 ← 后端 polling**
> **没有真实双向流式传输**

### 5.6 **图片能力还没接进聊天工具链/UI闭环**
已经有：
- preview route
- confirm route
- host-side image service

还没做：
- 在聊天里真正调用图片 backend 形成完整 UX
- 聊天中展示 preview → 用户确认 → 代码引用/资产引用联动

所以现在是：

> 图片 backend foundation 已完成，**chat/product 前端闭环未完成**

### 5.7 **PlayKit runtime 问题仍未彻底处理**
当前已完成的是：
- Codex 路径绕开 PlayKit 执行计费 gate

但仍然存在：
- 页面初始化时 legacy PlayKit token 获取逻辑仍可能触发
- 如果 Clerk token 无法换 PlayKit token，会继续报：
  - `Invalid or expired Clerk token`

也就是说：

> **Codex 执行路径已和 PlayKit 计费解耦**
> **但页面级 legacy PlayKit runtime 初始化还没完全按 Codex 模式隔离掉**

### 5.8 **还有两个当前前端报错没修**
#### 1）Hydration mismatch
- 发生在 `MimoLoader`
- 大概率是 SSR / CSR 随机图片选择不一致

#### 2）PlayKit token 错误
- `fetchAndStorePlayerToken`
- `PlayKitAuthProvider`
- `app/page.tsx` / 项目页初始化阶段

这两个都还需要继续收尾。

---

## 6. 当前运行与启动要求

### 6.1 数据库
本轮新增了新表，所以数据库要同步 schema。

当前仓库里只有：
- `db:generate`
- `db:push`
- `db:studio`

所以最直接的是：

```bash
npm run db:push
```

### 6.2 关键 env
至少需要原来能启动的基础 env：
- `DATABASE_URL`
- Clerk
- Braintrust
- 存储 provider 相关
- 其它项目已有 key

新增相关：
- `PLAYMIMI_ENABLE_CODEX_CHAT_ENGINE=1`
- `UPSTASH_BOX_API_KEY=...`
- `UPSTASH_BOX_ID=...` 或同类 box 标识

默认值已存在的：
- `SANDBOX_BOX_WORKSPACE_ROOT`
  - 默认 `/workspace/home/playmimi`
- `PLAYMIMI_CODEX_SKILLS_DIR`
  - 默认 `~/.codex/skills/playmimi`

### 6.3 构建状态
- 代码级类型检查/LSP 基本干净
- `next build` 多数时候能过
- 已知外部不稳定项：
  - `app/layout.tsx` 拉 Google Fonts（Geist / Geist Mono）有时因外网失败

这不是 Codex 改动直接引入的业务逻辑问题。

---

## 7. 当前最准确的项目状态判断

### 能说“已经完成”的
- Phase-1 Codex path 骨架
- 前后端基础路径
- 数据模型
- 伪流式
- apply 边界
- skills 主源
- 图片 backend foundation
- Codex/legacy UI 切换基础

### 不能说“已经完成”的
- 真实 OAuth 登录
- 真实 Codex daemon / host token service
- 真实 Box workspace 执行与文件修改
- 真实 apply promote 到 durable version
- 真实图片聊天闭环
- 真正双向/真实流式传输
- Codex 全链路生产可用态

---

## 8. 距离“真正完整完成”还差什么（清单）

### A. 真实 OAuth/host-token 流程
- 迁入 `game_edit_lorne` 的 host-token 配置与服务
- callback / refresh / bootstrap
- 真正使用 `OPENAI_OAUTH_*`

### B. 真实 Codex 执行
- Box 内 app-server/daemon bootstrap
- session 唤醒 / resume
- turn 提交
- daemon transcript / result 回流

### C. 真实 Box 工作区物化与提交
- durable version → Box workspace
- Box workspace diff
- apply → durable project version promote

### D. 真正的 skill lifecycle
- 自动 sync
- version check
- repair/resync
- session bootstrap 时自动注入

### E. 图片产品闭环
- 聊天中 preview
- UI 确认
- 资产引用联动
- Codex 后续使用资产路径

### F. 前端问题收尾
- 修 hydration mismatch
- Codex 模式下彻底隔离 legacy PlayKit 初始化副作用

### G. 真正的 parity / QA
- PlayKit 模板验证
- Pixi 模板验证
- React / Three / Pixi / PlayKit 路径联调
- Legacy/Codex 双路径回归测试

---

## 9. 当前结论（一句话）

> 这轮已经把 `playmimi` 从“只有 legacy workflow 的自研聊天系统”，推进成了一个**带 Codex phase-1 执行路径、Box 基础层、skills 主源、伪流式、apply 边界和前端入口**的半成品迁移版本；但离真正的“完整 Codex 替换方案”还差 **真实 OAuth、真实 daemon/host-token、真实 Box 工作区执行、真实 apply promote、图片聊天闭环和最终联调验收**。
