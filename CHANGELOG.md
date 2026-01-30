# PlayMimi (Mimo) — Retrospective Changelog

> **Project:** PlayMimi (Mimo) — AI-Native Game Creation Platform
> **Timeline:** January 26 – 29, 2026 (~75 hours)
> **Total Commits:** 146
> **Author:** PlayMimi Team (human + AI pair programming)
> **Stack:** Next.js 16 · React 19 · Workflow DevKit · Vercel Blob · Neon Postgres · Clerk · PlayKit SDK · Sandpack · Stripe
> **Repository:** `playmimi`

> **项目:** PlayMimi (Mimo) — AI 原生游戏创作平台
> **时间线:** 2026年1月26日至29日（约75小时）
> **总提交数:** 146
> **作者:** PlayMimi 团队（人机结对编程）
> **技术栈:** Next.js 16 · React 19 · Workflow DevKit · Vercel Blob · Neon Postgres · Clerk · PlayKit SDK · Sandpack · Stripe

---

### Reading Guide / 阅读指南

This document is bilingual: each section provides an **English** paragraph first, followed by the equivalent **Chinese** (中文) paragraph. Commit tables include both EN and ZH descriptions.

本文档为双语格式：每一节先提供**英文**段落，随后是等价的**中文**段落。提交表格同时包含中英文描述。

---

## Section 0: Project Summary / 项目概述

PlayMimi (branded as "Mimo") is a serverless AI-native game creation platform built in a 72-hour sprint. Users chat with an AI agent named Mimo to design, code, and publish browser-based games — all without writing code themselves. The platform combines a resumable workflow engine, a virtual file system on Vercel Blob, multi-model AI support (Gemini 3 Flash/Pro, Claude Opus 4.5), real-time game preview via Sandpack, and a full publish-to-play pipeline with cover generation, content moderation, and social features.

PlayMimi（品牌名 "Mimo"）是一个在72小时冲刺中构建的无服务器 AI 原生游戏创作平台。用户通过与名为 Mimo 的 AI 智能体对话来设计、编码和发布浏览器游戏——完全无需自己编写代码。平台结合了可恢复的工作流引擎、基于 Vercel Blob 的虚拟文件系统、多模型 AI 支持（Gemini 3 Flash/Pro、Claude Opus 4.5）、通过 Sandpack 实现的实时游戏预览，以及包含封面生成、内容审核和社交功能的完整发布流水线。

---

## Section 1: Architecture Overview / 架构概览

### 1.1 High-Level System Architecture / 高层系统架构

```
┌─────────────────────────────────────────────────────────────────────┐
│                          Client (Browser)                           │
│                                                                     │
│  ┌──────────────┐  ┌───────────────┐  ┌──────────────────────────┐ │
│  │  ChatWindow   │  │  GamePreview  │  │  ModelSelectorButton     │ │
│  │  (AI chat UI) │  │  (Sandpack)   │  │  CreditsDisplay          │ │
│  │              │  │  Live preview  │  │  RechargeModal (Stripe)  │ │
│  └──────┬───────┘  └───────┬───────┘  └──────────────────────────┘ │
│         │                  │                                        │
│         │  SSE stream      │  iframe postMessage                   │
└─────────┼──────────────────┼────────────────────────────────────────┘
          │                  │
          ▼                  ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     Next.js API Routes (Edge)                       │
│                                                                     │
│  POST /api/chat ─── Auth ─── Rate Limit ─── Balance Check          │
│         │                                                           │
│         ▼                                                           │
│  ┌─────────────────────────────────────────────────────────┐       │
│  │              Workflow DevKit Runtime                      │       │
│  │  "use workflow" / "use step" (resumable, retryable)     │       │
│  │                                                          │       │
│  │  chatWorkflow()                                          │       │
│  │    ├─ generateStep() ─── streamText + tools             │       │
│  │    ├─ saveAssistantMessageStep()                         │       │
│  │    └─ chargeBillingStep()                                │       │
│  └──────────────────┬──────────────────────────────────────┘       │
│                     │                                               │
└─────────────────────┼───────────────────────────────────────────────┘
                      │
          ┌───────────┼───────────┬───────────────┐
          ▼           ▼           ▼               ▼
   ┌────────────┐ ┌────────┐ ┌────────────┐ ┌──────────┐
   │ Gemini 3   │ │ Claude │ │ Vercel Blob│ │ Neon PG  │
   │ Flash/Pro  │ │ Opus   │ │ (files)    │ │ (schema) │
   │ (Google)   │ │ 4.5    │ │            │ │          │
   └────────────┘ └────────┘ └────────────┘ └──────────┘
          │                        │               │
          │           ┌────────────┘               │
          ▼           ▼                            ▼
   ┌────────────┐ ┌────────────┐          ┌──────────────┐
   │ Replicate  │ │ PlayKit    │          │ Clerk        │
   │ (images)   │ │ (billing,  │          │ (auth, JWT)  │
   │            │ │  tokens)   │          │              │
   └────────────┘ └────────────┘          └──────────────┘
```

### 1.2 Chat Workflow Data Flow / 聊天工作流数据流

This diagram shows how a single user message flows through the system from HTTP request to streamed response.

此图展示了单条用户消息如何从 HTTP 请求流经系统到流式响应的完整过程。

```
  User sends message
        │
        ▼
  POST /api/chat?projectId=xxx&model=gemini-3-flash-paid
        │
        ├─── 1. auth() ──── Clerk JWT verification
        │
        ├─── 2. Rate limit check (free models: 5-min cooldown)
        │         └── Balance check via PlayKit API (paid models)
        │
        ├─── 3. Load project + message history from Neon PG
        │
        ├─── 4. Build system prompt (locale-aware: en.ts / zh-CN.ts)
        │
        ├─── 5. Reconstruct ModelMessage[] from rawMessages
        │         (preserves thought signatures for Gemini 3)
        │
        ├─── 6. Save user message to DB
        │
        └─── 7. start(chatWorkflow, [...])
                    │
                    ▼
              ┌─────────────────────────┐
              │  "use workflow"          │
              │                         │
              │  generateStep()         │
              │    "use step"           │
              │    ├── streamText()     │
              │    ├── Tool calls:      │
              │    │   writeFile        │──── ensureNewVersion()
              │    │   editFile         │      └── copyVersion()
              │    │   readFile         │      └── DB update
              │    │   searchCode       │
              │    │   listFiles        │
              │    │   deleteFile       │
              │    │   generateImage    │──── Replicate API
              │    │   game_design      │──── Gemini sub-agent
              │    │   architect        │──── Gemini sub-agent
              │    │   art_design       │──── Gemini sub-agent
              │    │   character_design │──── Gemini sub-agent
              │    │   prompt_engineering│──── Gemini sub-agent
              │    └── SSE chunks ──────│──── data: {UIMessageChunk}\n\n
              │                         │
              │  saveAssistantMessageStep()
              │    "use step"           │
              │    └── INSERT messages  │
              │                         │
              │  chargeBillingStep()    │
              │    "use step"           │
              │    └── PlayKit wallet   │
              └─────────────────────────┘
                    │
                    ▼
              Response(run.readable, {
                "Content-Type": "text/event-stream",
                "x-workflow-run-id": run.runId
              })
```

### 1.3 File Versioning Model / 文件版本模型

The virtual filesystem uses copy-on-write semantics with lazy version creation. No new version is created until the agent actually writes a file.

虚拟文件系统采用写时复制语义和延迟版本创建。只有当智能体实际写入文件时，才会创建新版本。

```
  Vercel Blob Storage
  └── projects/
      └── {projectId}/
          ├── cover.png                    ← Project-level cover image
          ├── v0/                          ← Initial version
          │   ├── index.html
          │   ├── style.css
          │   ├── game.js
          │   └── assets/
          │       └── player.png
          ├── v1/                          ← Created by ensureNewVersion()
          │   ├── index.html              ← Copied from v0, then modified
          │   ├── style.css              ← Copied unchanged
          │   ├── game.js               ← Modified by editFile
          │   ├── enemy.js              ← New file via writeFile
          │   └── assets/
          │       ├── player.png         ← Copied unchanged
          │       └── enemy.png          ← Generated via generateImage
          ├── v2/                          ← Next conversation turn
          │   └── ...
          └── v{n}/                        ← publishedVersion locked

  Flow:
  ┌──────────────────────────────────────────────────────┐
  │  1. User sends message (project at version N)        │
  │  2. Agent calls writeFile/editFile/generateImage     │
  │  3. ensureNewVersion() fires ONCE:                   │
  │     a. copyVersion(projectId, N, N+1)                │
  │       └── Copies ALL files from vN → v(N+1)          │
  │     b. UPDATE projects SET currentVersion = N+1      │
  │  4. All subsequent writes go to v(N+1)               │
  │  5. If agent only reads, no new version is created   │
  └──────────────────────────────────────────────────────┘
```

---

## Section 2: Development Phase Changelog / 开发阶段变更日志

---

### Phase 1: Planning & Foundation / 规划与基础

**Period:** Jan 26, 17:17 – 20:12 (3h)
**Commits:** 4
**Key decisions:** Project scaffold, planning documents, initial full-stack skeleton

**时间段:** 1月26日 17:17 – 20:12（3小时）
**提交数:** 4
**关键决策:** 项目脚手架、规划文档、初始全栈骨架

This phase bootstrapped the entire project from zero. The first commit scaffolded a Next.js app with an extensive set of pre-built UI components (ai-elements, Radix UI). Planning documents (`plan.md`, `followup.md`, `reply_playmimi.md`) captured the product vision and stakeholder requirements. The fourth commit (`a145741`) was the "big bang" — it introduced the complete initial architecture: database schema with Drizzle ORM, Vercel Blob storage layer, AI agent tools, the chat workflow skeleton, system prompt, all core UI components (ChatWindow, GamePreview, PlayKitAuthProvider), API routes for chat and project CRUD, Clerk authentication middleware, and Sentry error tracking setup.

此阶段从零开始启动了整个项目。首次提交搭建了一个 Next.js 应用，附带大量预构建的 UI 组件（ai-elements、Radix UI）。规划文档（`plan.md`、`followup.md`、`reply_playmimi.md`）记录了产品愿景和利益相关者需求。第四次提交（`a145741`）是"大爆炸"——它引入了完整的初始架构：Drizzle ORM 数据库模式、Vercel Blob 存储层、AI 智能体工具、聊天工作流骨架、系统提示词、所有核心 UI 组件（ChatWindow、GamePreview、PlayKitAuthProvider）、聊天和项目 CRUD 的 API 路由、Clerk 身份验证中间件，以及 Sentry 错误追踪配置。

| # | Hash | Time | EN Description | ZH 描述 | Key Files |
|---|------|------|---------------|---------|-----------|
| 1 | `65813f5` | Jan 26 17:17 | Initial commit — Next.js scaffold with ai-elements & Radix UI components | 初始提交——Next.js 脚手架，含 ai-elements 和 Radix UI 组件 | `app/`, `components/`, `package.json` |
| 2 | `02e8595` | Jan 26 17:20 | Planning documents: product vision & technical plan | 规划文档：产品愿景与技术方案 | `plan.md`, `followup.md` |
| 3 | `d104601` | Jan 26 19:40 | Stakeholder reply document | 利益相关者回复文档 | `reply_playmimi.md` |
| 4 | `a145741` | Jan 26 20:12 | Full initial implementation: DB schema, blob storage, agent tools, chat workflow, system prompt, UI, API routes, auth, Sentry | 完整初始实现：数据库模式、Blob 存储、智能体工具、聊天工作流、系统提示词、UI、API 路由、认证、Sentry | `lib/agent/`, `lib/db/`, `lib/blob/`, `app/api/`, `components/`, `middleware.ts` |

**Architecture decisions:**
- Chose Workflow DevKit with `"use workflow"` / `"use step"` directives for automatic retry and resumability
- Vercel Blob as virtual filesystem instead of a traditional database for game files
- Clerk for authentication (integrated with PlayKit token bridge)
- Sandpack for in-browser game preview (no server-side build needed)

**架构决策：**
- 选择 Workflow DevKit 的 `"use workflow"` / `"use step"` 指令实现自动重试和可恢复性
- 使用 Vercel Blob 作为虚拟文件系统而非传统数据库存储游戏文件
- 使用 Clerk 进行身份验证（与 PlayKit 令牌桥集成）
- 使用 Sandpack 进行浏览器内游戏预览（无需服务端构建）

---

### Phase 2: Core Agent System / 核心智能体系统

**Period:** Jan 26, 20:12 – Jan 27, 01:26 (5h)
**Commits:** 10 (08c54c2 → bca9734)
**Key decisions:** Workflow DevKit integration, SSE streaming, ChatWindow stabilization, edit/rollback API

**时间段:** 1月26日 20:12 – 1月27日 01:26（5小时）
**提交数:** 10（08c54c2 → bca9734）
**关键决策:** Workflow DevKit 集成、SSE 流式传输、ChatWindow 稳定化、编辑/回滚 API

This phase focused on getting the core chat-to-code loop working end-to-end. The chat workflow was integrated with the Workflow DevKit runtime, SSE streaming was established between server and client via `WorkflowChatTransport`, and the ChatWindow component was iteratively stabilized through multiple fix commits. Package dependency issues were resolved, the first database migration was generated (`0000_powerful_forgotten_one.sql`), and an edit message + version rollback API was introduced. The `version_before` column was added to messages to enable conversation-based rollback. This phase saw 7 out of 10 commits labeled "fix", reflecting the typical early integration debugging cycle.

此阶段专注于让核心的聊天到代码循环端到端运行。聊天工作流与 Workflow DevKit 运行时集成，通过 `WorkflowChatTransport` 在服务端和客户端之间建立了 SSE 流式传输，ChatWindow 组件通过多次修复提交逐步稳定。解决了包依赖问题，生成了第一个数据库迁移（`0000_powerful_forgotten_one.sql`），并引入了编辑消息和版本回滚 API。为消息表添加了 `version_before` 列以支持基于对话的回滚。此阶段10次提交中有7次标记为"fix"，反映了典型的早期集成调试周期。

| # | Hash | Time | EN Description | ZH 描述 | Key Files |
|---|------|------|---------------|---------|-----------|
| 5 | `08c54c2` | Jan 26 22:38 | Chat workflow creation + Workflow DevKit integration | 创建聊天工作流 + Workflow DevKit 集成 | `lib/agent/chat-workflow.ts`, `app/api/chat/route.ts` |
| 6 | `03dc0c1` | Jan 26 22:58 | Package dependency fixes (workflow SDK) | 包依赖修复（workflow SDK） | `package.json`, `pnpm-lock.yaml` |
| 7 | `448b25d` | Jan 26 23:40 | Chat route + ChatWindow fixes; tool component updates | 聊天路由 + ChatWindow 修复；工具组件更新 | `app/api/chat/route.ts`, `components/ChatWindow.tsx`, `lib/agent/tools.ts` |
| 8 | `aabcd0a` | Jan 27 00:13 | Project pages + first DB migration (0000) | 项目页面 + 首次数据库迁移（0000） | `drizzle/0000_powerful_forgotten_one.sql`, `app/project/[id]/page.tsx` |
| 9 | `e5b654b` | Jan 27 00:20 | Home page + project page routing fixes | 主页 + 项目页面路由修复 | `app/page.tsx`, `app/project/[id]/page.tsx` |
| 10 | `e40793b` | Jan 27 00:22 | Project page layout refinement | 项目页面布局优化 | `app/project/[id]/page.tsx` |
| 11 | `0709bbc` | Jan 27 00:26 | Chat API + ChatWindow SSE connection fix | 聊天 API + ChatWindow SSE 连接修复 | `app/api/chat/route.ts`, `components/ChatWindow.tsx` |
| 12 | `7bcc62d` | Jan 27 00:39 | Chat API stream handling fix | 聊天 API 流处理修复 | `app/api/chat/route.ts`, `components/ChatWindow.tsx` |
| 13 | `deb2ccf` | Jan 27 00:43 | ChatWindow UI polish | ChatWindow UI 打磨 | `components/ChatWindow.tsx` |
| 14 | `bca9734` | Jan 27 01:26 | Edit message API + version rollback + migration 0001 (version_before) | 编辑消息 API + 版本回滚 + 迁移 0001（version_before） | `app/api/chat/edit/route.ts`, `drizzle/0001_small_sphinx.sql`, `lib/db/schema.ts` |

---

### Phase 3: Project Management & UI / 项目管理与 UI

**Period:** Jan 27, 01:26 – 12:00 (10.5h)
**Commits:** 16 (eb1b838 → 06ebede)
**Key decisions:** Clerk + PlayKit auth bridge, rawMessages preservation, GamePreview (Sandpack) improvements, system prompt iterations

**时间段:** 1月27日 01:26 – 12:00（10.5小时）
**提交数:** 16（eb1b838 → 06ebede）
**关键决策:** Clerk + PlayKit 认证桥接、rawMessages 保存、GamePreview（Sandpack）改进、系统提示词迭代

This phase hardened the project management layer and refined the user experience. Clerk authentication was integrated with PlayKit's token system, enabling seamless single-sign-on across both platforms. The `rawMessages` field was introduced in the messages table to preserve complete AI SDK message history including thought signatures — critical for Gemini 3's multi-turn tool calling. GamePreview (Sandpack) was improved with better error handling, console error capture, and layout refinements. The system prompt underwent its first major iteration, and debug logging was added throughout the chat workflow for production troubleshooting. The PlayKit auth module (`lib/playkit/auth.ts`) went through multiple fixes to get the JWT token exchange working correctly.

此阶段加固了项目管理层并优化了用户体验。Clerk 身份验证与 PlayKit 的令牌系统集成，实现了跨两个平台的无缝单点登录。在消息表中引入了 `rawMessages` 字段以保存完整的 AI SDK 消息历史（包括 thought signatures）——这对 Gemini 3 的多轮工具调用至关重要。GamePreview（Sandpack）改进了错误处理、控制台错误捕获和布局优化。系统提示词进行了首次重大迭代，并在聊天工作流中添加了调试日志以便生产环境排障。PlayKit 认证模块（`lib/playkit/auth.ts`）经过多次修复才使 JWT 令牌交换正常工作。

| # | Hash | Time | EN Description | ZH 描述 | Key Files |
|---|------|------|---------------|---------|-----------|
| 15 | `eb1b838` | Jan 27 09:36 | ChatWindow + chat-workflow + image generation fixes | ChatWindow + 聊天工作流 + 图片生成修复 | `components/ChatWindow.tsx`, `lib/agent/chat-workflow.ts`, `lib/agent/image.ts` |
| 16 | `15943a0` | Jan 27 09:37 | ChatWindow message rendering update | ChatWindow 消息渲染更新 | `components/ChatWindow.tsx` |
| 17 | `a872dfc` | Jan 27 09:38 | ChatWindow scroll behavior fix | ChatWindow 滚动行为修复 | `components/ChatWindow.tsx` |
| 18 | `194c6fd` | Jan 27 10:07 | Sentry integration + system prompt update + project list API | Sentry 集成 + 系统提示词更新 + 项目列表 API | `instrumentation.ts`, `sentry.*.config.ts`, `lib/agent/system-prompt.ts` |
| 19 | `82ba1f4` | Jan 27 10:14 | Chat workflow step function fixes | 聊天工作流步骤函数修复 | `lib/agent/chat-workflow.ts` |
| 20 | `01e5491` | Jan 27 10:19 | Chat workflow tool execution refinement | 聊天工作流工具执行优化 | `lib/agent/chat-workflow.ts` |
| 21 | `2f51363` | Jan 27 10:32 | UI fixes: ChatWindow, code-block, tool component + PlayKit auth + custom font | UI 修复：ChatWindow、代码块、工具组件 + PlayKit 认证 + 自定义字体 | `components/ChatWindow.tsx`, `lib/playkit/auth.ts`, `public/fonts/` |
| 22 | `9c75d73` | Jan 27 10:42 | Home page project list update | 主页项目列表更新 | `app/page.tsx` |
| 23 | `80230ca` | Jan 27 10:51 | PlayKit auth token exchange fix | PlayKit 认证令牌交换修复 | `lib/playkit/auth.ts` |
| 24 | `dd9ba8e` | Jan 27 10:56 | Game ID integration in project creation + system prompt update | 项目创建中的 Game ID 集成 + 系统提示词更新 | `app/api/projects/route.ts`, `lib/agent/system-prompt.ts` |
| 25 | `14e983e` | Jan 27 10:56 | PlayKit auth module refinement | PlayKit 认证模块优化 | `lib/playkit/auth.ts` |
| 26 | `2adb31e` | Jan 27 11:09 | Release lock mechanism + workflow resumption support | 释放锁机制 + 工作流恢复支持 | `app/api/chat/route.ts`, `lib/agent/chat-workflow.ts` |
| 27 | `c00db8f` | Jan 27 11:23 | Debug logging for chat workflow + ChatWindow | 聊天工作流 + ChatWindow 的调试日志 | `lib/agent/chat-workflow.ts`, `components/ChatWindow.tsx` |
| 28 | `00ba9ae` | Jan 27 11:34 | Chat API + workflow message handling fix | 聊天 API + 工作流消息处理修复 | `app/api/chat/route.ts`, `lib/agent/chat-workflow.ts` |
| 29 | `14c069a` | Jan 27 11:44 | File API route + blob storage + tools + image handling fixes | 文件 API 路由 + Blob 存储 + 工具 + 图片处理修复 | `app/api/projects/[id]/files/route.ts`, `lib/blob/index.ts`, `lib/agent/tools.ts` |
| 30 | `281fea8` | Jan 27 11:56 | CSS + ChatWindow + GamePreview + system prompt fixes | CSS + ChatWindow + GamePreview + 系统提示词修复 | `app/globals.css`, `components/GamePreview.tsx`, `lib/agent/system-prompt.ts` |

---

### Phase 4: Publishing & Social / 发布与社交

**Period:** Jan 27, 12:00 – 18:49 (7h)
**Commits:** 51 (a33b9a7 → 8fda441) — **largest phase**
**Key decisions:** Publish workflow, cover generation + moderation, game listing/play pages, gateway proxy for multi-provider, remix/fork features

**时间段:** 1月27日 12:00 – 18:49（7小时）
**提交数:** 51（a33b9a7 → 8fda441）——**最大阶段**
**关键决策:** 发布工作流、封面生成 + 审核、游戏列表/游玩页面、网关代理支持多供应商、混音/分叉功能

This was by far the most intense development phase, producing 51 commits in just 7 hours — averaging one commit every 8 minutes. The publish pipeline was the hardest feature to build, involving cover image generation (AI-generated based on game content), content moderation, version locking, and a complete game listing and play experience. The `PublishPopover` and `PublishDialog` components went through numerous iterations. Credits display, a gateway proxy for multi-provider AI model support, and the remix/fork feature (with migration 0003) were all shipped. This phase included 21 "fix" commits and 3 "try fix" commits, reflecting the high integration complexity of connecting cover generation, moderation, publish state management, and the game listing frontend.

这是迄今为止最密集的开发阶段，在短短7小时内产生了51次提交——平均每8分钟一次。发布流水线是最难构建的功能，涉及封面图片生成（基于游戏内容的 AI 生成）、内容审核、版本锁定，以及完整的游戏列表和游玩体验。`PublishPopover` 和 `PublishDialog` 组件经历了大量迭代。积分显示、多供应商 AI 模型支持的网关代理，以及混音/分叉功能（配合迁移 0003）均已上线。此阶段包含21次"fix"提交和3次"try fix"提交，反映了连接封面生成、审核、发布状态管理和游戏列表前端的高集成复杂度。

| # | Hash | Time | EN Description | ZH 描述 | Key Files |
|---|------|------|---------------|---------|-----------|
| 31 | `a33b9a7` | Jan 27 12:05 | GamePreview + chat workflow + tools + blob storage improvements | GamePreview + 聊天工作流 + 工具 + Blob 存储改进 | `components/GamePreview.tsx`, `lib/agent/chat-workflow.ts`, `lib/blob/index.ts` |
| 32 | `2a698a3` | Jan 27 12:09 | Chat workflow tool execution update | 聊天工作流工具执行更新 | `lib/agent/chat-workflow.ts` |
| 33 | `f6a4203` | Jan 27 12:14 | Chat workflow stream handling update | 聊天工作流流处理更新 | `lib/agent/chat-workflow.ts` |
| 34 | `6df5145` | Jan 27 12:23 | Project page + GamePreview layout fix | 项目页面 + GamePreview 布局修复 | `app/project/[id]/page.tsx`, `components/GamePreview.tsx` |
| 35 | `33a34b9` | Jan 27 12:27 | Project page + ChatWindow fix | 项目页面 + ChatWindow 修复 | `app/project/[id]/page.tsx`, `components/ChatWindow.tsx` |
| 36 | `091eb5c` | Jan 27 12:28 | GamePreview Sandpack configuration update | GamePreview Sandpack 配置更新 | `components/GamePreview.tsx` |
| 37 | `f6d907e` | Jan 27 12:35 | System prompt refinement + plan update | 系统提示词优化 + 计划更新 | `lib/agent/system-prompt.ts`, `plan.md` |
| 38 | `68cf76b` | Jan 27 12:36 | Project page UI update | 项目页面 UI 更新 | `app/project/[id]/page.tsx` |
| 39 | `06ebede` | Jan 27 12:46 | System prompt major iteration | 系统提示词重大迭代 | `lib/agent/system-prompt.ts` |
| 40 | `d9eb60e` | Jan 27 13:05 | Project page rendering update | 项目页面渲染更新 | `app/project/[id]/page.tsx` |
| 41 | `6a67893` | Jan 27 13:08 | Project page state management update | 项目页面状态管理更新 | `app/project/[id]/page.tsx` |
| 42 | `6230d34` | Jan 27 13:37 | **Publish system**: game listing, play page, publish API, feedback, DB migration 0002 | **发布系统**：游戏列表、游玩页面、发布 API、反馈、数据库迁移 0002 | `app/api/games/`, `app/play/[id]/`, `lib/db/schema.ts`, `drizzle/0002_*` |
| 43 | `14c6ba3` | Jan 27 13:44 | Cover image generation + publish pipeline | 封面图片生成 + 发布流水线 | `app/api/projects/[id]/publish/route.ts`, `lib/agent/image.ts`, `lib/blob/index.ts` |
| 44 | `1459837` | Jan 27 13:58 | Feedback API + PublishPopover + GamePreview + play page | 反馈 API + PublishPopover + GamePreview + 游玩页面 | `app/api/games/[id]/feedback/route.ts`, `components/PublishPopover.tsx` |
| 45 | `8193a5b` | Jan 27 14:05 | Global styling + page layout improvements | 全局样式 + 页面布局改进 | `app/globals.css`, `app/page.tsx`, `app/play/[id]/page.tsx` |
| 46 | `291d39a` | Jan 27 14:07 | Home page + project page + ChatWindow fix | 主页 + 项目页面 + ChatWindow 修复 | `app/page.tsx`, `components/ChatWindow.tsx` |
| 47 | `5749ca9` | Jan 27 14:12 | CSS + layout fixes + Mimo logo addition | CSS + 布局修复 + Mimo Logo 添加 | `app/globals.css`, `public/image/mimo_logo_main_full.png` |
| 48 | `0bc4954` | Jan 27 14:17 | Cover route API + publish popover + play page fixes | 封面路由 API + 发布弹窗 + 游玩页面修复 | `app/api/projects/[id]/cover/route.ts`, `components/PublishPopover.tsx` |
| 49 | `0048d0c` | Jan 27 14:18 | Cover route + play page fix | 封面路由 + 游玩页面修复 | `app/api/projects/[id]/cover/route.ts`, `app/play/[id]/page.tsx` |
| 50 | `9519ad9` | Jan 27 14:18 | Home page update | 主页更新 | `app/page.tsx` |
| 51 | `2131327` | Jan 27 14:27 | Home page + project page fix | 主页 + 项目页面修复 | `app/page.tsx`, `app/project/[id]/page.tsx` |
| 52 | `a2d1ee2` | Jan 27 14:32 | CreditsDisplay component + PlayKit auth + logo update | CreditsDisplay 组件 + PlayKit 认证 + Logo 更新 | `components/CreditsDisplay.tsx`, `lib/playkit/auth.ts` |
| 53 | `a9d6959` | Jan 27 14:40 | CreditsDisplay + PlayKit auth refinement | CreditsDisplay + PlayKit 认证优化 | `components/CreditsDisplay.tsx`, `lib/playkit/auth.ts` |
| 54 | `648d560` | Jan 27 14:49 | Home + play + project pages + PlayKit auth fix | 主页 + 游玩 + 项目页面 + PlayKit 认证修复 | `lib/playkit/auth.ts` |
| 55 | `3bc06cb` | Jan 27 14:54 | Home page + system prompt fix | 主页 + 系统提示词修复 | `app/page.tsx`, `lib/agent/system-prompt.ts` |
| 56 | `056c415` | Jan 27 14:59 | Home page + project page fix | 主页 + 项目页面修复 | `app/page.tsx`, `app/project/[id]/page.tsx` |
| 57 | `0d5da42` | Jan 27 15:08 | Project creation API + home page fix | 项目创建 API + 主页修复 | `app/api/projects/route.ts`, `app/page.tsx` |
| 58 | `9bd19ef` | Jan 27 15:09 | Global CSS fix | 全局 CSS 修复 | `app/globals.css` |
| 59 | `696b26c` | Jan 27 15:10 | Home page listing update | 主页列表更新 | `app/page.tsx` |
| 60 | `e5fae84` | Jan 27 15:21 | **Gateway support** for multi-provider AI (Gemini + Claude via proxy) | **网关支持** 多供应商 AI（通过代理支持 Gemini + Claude） | `lib/agent/chat-workflow.ts`, `lib/agent/image.ts` |
| 61 | `78672e7` | Jan 27 15:37 | Title API route + project page + ChatWindow fix | 标题 API 路由 + 项目页面 + ChatWindow 修复 | `app/api/projects/[id]/title/route.ts`, `components/ChatWindow.tsx` |
| 62 | `9b9c245` | Jan 27 15:41 | ChatWindow + system prompt fix | ChatWindow + 系统提示词修复 | `components/ChatWindow.tsx`, `lib/agent/system-prompt.ts` |
| 63 | `10bf7a2` | Jan 27 15:57 | **Publish workflow** with Workflow DevKit + migration 0002 + PublishPopover | **发布工作流**（Workflow DevKit）+ 迁移 0002 + PublishPopover | `lib/workflows/publish-workflow.ts`, `drizzle/0002_*`, `components/PublishPopover.tsx` |
| 64 | `c9598e1` | Jan 27 16:30 | Project page + ChatWindow + system prompt fix | 项目页面 + ChatWindow + 系统提示词修复 | `lib/agent/system-prompt.ts`, `components/ChatWindow.tsx` |
| 65 | `12ed3ca` | Jan 27 16:41 | System prompt update | 系统提示词更新 | `lib/agent/system-prompt.ts` |
| 66 | `56c4d2d` | Jan 27 16:53 | Project page + system prompt fix | 项目页面 + 系统提示词修复 | `lib/agent/system-prompt.ts` |
| 67 | `037b869` | Jan 27 17:06 | **Model selector**: multi-model support (try fix) + ModelSelectorButton + model config | **模型选择器**：多模型支持（尝试修复）+ ModelSelectorButton + 模型配置 | `components/ModelSelectorButton.tsx`, `lib/models/config.ts`, `lib/agent/chat-workflow.ts` |
| 68 | `740d385` | Jan 27 17:10 | Chat workflow model selection fix | 聊天工作流模型选择修复 | `lib/agent/chat-workflow.ts` |
| 69 | `702630a` | Jan 27 17:12 | Model config update | 模型配置更新 | `lib/models/config.ts` |
| 70 | `4eadb50` | Jan 27 17:18 | Chat workflow update | 聊天工作流更新 | `lib/agent/chat-workflow.ts` |
| 71 | `9c8d54d` | Jan 27 17:20 | Model selector labels + config update | 模型选择器标签 + 配置更新 | `components/ModelSelectorButton.tsx`, `lib/models/config.ts` |
| 72 | `a8dc1de` | Jan 27 17:32 | UI sheet component + publish workflow + model selector fix (try fix) | UI sheet 组件 + 发布工作流 + 模型选择器修复（尝试） | `components/ui/sheet.tsx`, `lib/workflows/publish-workflow.ts` |
| 73 | `bbfe2dc` | Jan 27 17:34 | Home + project page fix (try fix) | 主页 + 项目页面修复（尝试） | `app/page.tsx`, `app/project/[id]/page.tsx` |
| 74 | `f8688a4` | Jan 27 18:00 | Chat edit + chat route + publish + ChatWindow + model config + blob fixes | 聊天编辑 + 聊天路由 + 发布 + ChatWindow + 模型配置 + Blob 修复 | `app/api/chat/edit/route.ts`, `lib/models/config.ts`, `lib/blob/index.ts` |
| 75 | `63fab7f` | Jan 27 18:00 | Chat workflow update | 聊天工作流更新 | `lib/agent/chat-workflow.ts` |
| 76 | `5544c75` | Jan 27 18:01 | Model config update | 模型配置更新 | `lib/models/config.ts` |
| 77 | `26f3b64` | Jan 27 18:06 | ModelSelectorButton UI update | ModelSelectorButton UI 更新 | `components/ModelSelectorButton.tsx` |
| 78 | `aac4d3c` | Jan 27 18:16 | System prompt update | 系统提示词更新 | `lib/agent/system-prompt.ts` |
| 79 | `70d5a03` | Jan 27 18:31 | **Remix/Fork feature** + migration 0003 + settings API + remix API | **混音/分叉功能** + 迁移 0003 + 设置 API + 混音 API | `app/api/projects/[id]/remix/route.ts`, `drizzle/0003_remix_feature.sql`, `lib/db/schema.ts` |
| 80 | `8fda441` | Jan 27 18:49 | Publish + settings + play API + publish workflow + DB schema fixes | 发布 + 设置 + 游玩 API + 发布工作流 + 数据库模式修复 | `lib/workflows/publish-workflow.ts`, `lib/db/schema.ts` |

---

### Phase 5: Multi-Model & Monetization / 多模型与商业化

**Period:** Jan 27, 18:49 – Jan 28, 22:44 (28h, includes overnight)
**Commits:** 37 (2477b08 → dbea493)
**Key decisions:** i18n, telemetry, rate limiting, sub-agent delegation tools, image generation via Replicate, system prompt localization

**时间段:** 1月27日 18:49 – 1月28日 22:44（28小时，含过夜）
**提交数:** 37（2477b08 → dbea493）
**关键决策:** 国际化、遥测、速率限制、子智能体委派工具、通过 Replicate 生成图片、系统提示词本地化

This was the longest phase by wall-clock time (spanning an overnight period). It introduced internationalization via `next-intl` with English and Chinese message files, OpenTelemetry + Braintrust telemetry for production observability, and a cooldown-based rate limiting system for free models (5-minute cooldown between messages). The sub-agent delegation tools (`game_design`, `architect`, `art_design`, `character_design`, `prompt_engineering`) were added, allowing the main agent to spawn specialized sub-agents that produce `.mimo/*.md` design documents. Image generation was powered by Replicate's API, and the system prompt was split into locale-specific files (`en.ts` / `zh-CN.ts`). Custom auth pages (sign-in, SSO callback) were built. This phase also saw the highest density of "try fix" commits (5), particularly around the sub-agent system and ChatWindow integration.

这是按挂钟时间最长的阶段（跨越了一个通宵）。引入了通过 `next-intl` 实现的国际化（英文和中文消息文件）、OpenTelemetry + Braintrust 遥测用于生产可观测性，以及基于冷却时间的免费模型速率限制系统（消息之间5分钟冷却时间）。添加了子智能体委派工具（`game_design`、`architect`、`art_design`、`character_design`、`prompt_engineering`），允许主智能体生成专门的子智能体来产出 `.mimo/*.md` 设计文档。图片生成由 Replicate API 驱动，系统提示词拆分为特定语言环境的文件（`en.ts` / `zh-CN.ts`）。构建了自定义认证页面（登录、SSO 回调）。此阶段也有最高密度的"try fix"提交（5次），特别是围绕子智能体系统和 ChatWindow 集成。

| # | Hash | Time | EN Description | ZH 描述 | Key Files |
|---|------|------|---------------|---------|-----------|
| 81 | `2477b08` | Jan 27 19:21 | **Telemetry** setup: OTEL + Braintrust integration | **遥测**设置：OTEL + Braintrust 集成 | `instrumentation.ts`, `package.json` |
| 82 | `32ac7a6` | Jan 27 19:46 | **i18n**: next-intl setup + EN/ZH-CN messages + LanguageSwitcher | **国际化**：next-intl 设置 + 中英文消息 + 语言切换器 | `i18n/`, `messages/`, `components/LanguageSwitcher.tsx` |
| 83 | `d9326e2` | Jan 27 19:57 | ChatWindow + chat workflow + image + system prompt + tools fix | ChatWindow + 聊天工作流 + 图片 + 系统提示词 + 工具修复 | `lib/agent/chat-workflow.ts`, `lib/agent/tools.ts` |
| 84 | `9259f3f` | Jan 27 20:09 | ChatWindow + chat workflow + system prompt + i18n messages fix | ChatWindow + 聊天工作流 + 系统提示词 + 国际化消息修复 | `lib/agent/system-prompt.ts`, `messages/` |
| 85 | `c791e0e` | Jan 27 20:23 | Chat API + ChatWindow + chat workflow fix | 聊天 API + ChatWindow + 聊天工作流修复 | `app/api/chat/route.ts`, `lib/agent/chat-workflow.ts` |
| 86 | `a12f017` | Jan 27 20:41 | **System prompt optimization**: major rewrite for better agent behavior | **系统提示词优化**：重大改写以改善智能体行为 | `lib/agent/system-prompt.ts`, `lib/agent/chat-workflow.ts` |
| 87 | `89f2443` | Jan 27 20:43 | Fork API + project page + i18n messages | 分叉 API + 项目页面 + 国际化消息 | `app/api/projects/[id]/fork/route.ts`, `messages/` |
| 88 | `c4d46c9` | Jan 27 20:52 | Project page + GamePreview + system prompt fix | 项目页面 + GamePreview + 系统提示词修复 | `components/GamePreview.tsx`, `lib/agent/system-prompt.ts` |
| 89 | `2611160` | Jan 27 20:54 | System prompt update | 系统提示词更新 | `lib/agent/system-prompt.ts` |
| 90 | `1409512` | Jan 27 20:57 | ChatWindow + i18n messages fix | ChatWindow + 国际化消息修复 | `components/ChatWindow.tsx`, `messages/` |
| 91 | `ece114b` | Jan 27 21:01 | TypeScript compilation fix | TypeScript 编译修复 | `app/play/[id]/page.tsx`, `components/ChatWindow.tsx` |
| 92 | `edad539` | Jan 27 21:13 | **Tool use optimization**: improved agent tool execution patterns | **工具使用优化**：改进智能体工具执行模式 | `lib/agent/chat-workflow.ts`, `lib/agent/system-prompt.ts` |
| 93 | `1607733` | Jan 27 21:44 | Layout + play page + GamePreview + chat workflow + DB schema fix (try fix) | 布局 + 游玩页面 + GamePreview + 聊天工作流 + 数据库模式修复（尝试） | `app/layout.tsx`, `components/GamePreview.tsx`, `lib/agent/chat-workflow.ts` |
| 94 | `ab888db` | Jan 27 21:50 | Project page update | 项目页面更新 | `app/project/[id]/page.tsx` |
| 95 | `07105d4` | Jan 27 21:50 | GamePreview update | GamePreview 更新 | `components/GamePreview.tsx` |
| 96 | `54261c9` | Jan 27 21:54 | ChatWindow + GamePreview + task component fix | ChatWindow + GamePreview + 任务组件修复 | `components/ChatWindow.tsx`, `components/GamePreview.tsx` |
| 97 | `45f2de8` | Jan 27 22:24 | All API routes + pages + DB schema + i18n messages fix (try fix) | 所有 API 路由 + 页面 + 数据库模式 + 国际化消息修复（尝试） | `app/api/**`, `lib/db/schema.ts`, `messages/` |
| 98 | `8908561` | Jan 28 11:29 | **Sub-agent system**: delegation tools for game design workflow | **子智能体系统**：游戏设计工作流的委派工具 | `lib/agent/chat-workflow.ts`, `lib/agent/system-prompt.ts` |
| 99 | `73eeb72` | Jan 28 11:38 | ChatWindow update | ChatWindow 更新 | `components/ChatWindow.tsx` |
| 100 | `f5aef70` | Jan 28 11:56 | ChatWindow + instrumentation + i18n fix (try fix) | ChatWindow + 遥测 + 国际化修复（尝试） | `components/ChatWindow.tsx`, `instrumentation.ts`, `messages/` |
| 101 | `e200a15` | Jan 28 12:21 | Project page + ChatWindow fix (try fix) | 项目页面 + ChatWindow 修复（尝试） | `app/project/[id]/page.tsx`, `components/ChatWindow.tsx` |
| 102 | `ac07be9` | Jan 28 14:08 | Project page update | 项目页面更新 | `app/project/[id]/page.tsx` |
| 103 | `d9b2218` | Jan 28 14:22 | **Custom auth pages**: sign-in page + SSO callback + login form | **自定义认证页面**：登录页面 + SSO 回调 + 登录表单 | `app/sign-in/page.tsx`, `app/sso-callback/page.tsx`, `components/auth/` |
| 104 | `1369ec3` | Jan 28 14:30 | Label component + dependency additions | Label 组件 + 依赖添加 | `components/ui/label.tsx`, `package.json` |
| 105 | `d84f5f5` | Jan 28 14:49 | Auth pages styling | 认证页面样式 | `app/sign-in/page.tsx`, `components/auth/` |
| 106 | `f9ca244` | Jan 28 15:59 | i18n message updates | 国际化消息更新 | `messages/en.json`, `messages/zh-CN.json` |
| 107 | `546a6cb` | Jan 28 16:16 | Play page + project page + ChatWindow state management | 游玩页面 + 项目页面 + ChatWindow 状态管理 | `app/play/[id]/page.tsx`, `components/ChatWindow.tsx` |
| 108 | `e3b8a3e` | Jan 28 16:32 | **Agent optimization**: improved chat workflow + system prompt | **智能体优化**：改进聊天工作流 + 系统提示词 | `lib/agent/chat-workflow.ts`, `lib/agent/system-prompt.ts` |
| 109 | `058e78d` | Jan 28 16:49 | Token injection fix (PlayKit auth in Sandpack iframe) | 令牌注入修复（Sandpack iframe 中的 PlayKit 认证） | `app/project/[id]/page.tsx`, `components/ChatWindow.tsx` |
| 110 | `0360d34` | Jan 28 17:14 | Project page + ChatWindow fix (try fix) | 项目页面 + ChatWindow 修复（尝试） | `app/project/[id]/page.tsx`, `components/ChatWindow.tsx` |
| 111 | `3691cca` | Jan 28 19:43 | Project page update | 项目页面更新 | `app/project/[id]/page.tsx` |
| 112 | `6828ccb` | Jan 28 20:48 | **Rate limiting + system prompt localization**: locale-specific prompt files | **速率限制 + 系统提示词本地化**：语言环境特定的提示词文件 | `lib/agent/system-prompt/en.ts`, `lib/agent/system-prompt/zh-CN.ts`, `lib/models/config.ts` |
| 113 | `2345a3f` | Jan 28 21:01 | Rate limit API + chat route + model config + UI fixes | 速率限制 API + 聊天路由 + 模型配置 + UI 修复 | `app/api/rate-limit/route.ts`, `lib/models/config.ts` |
| 114 | `f5c8511` | Jan 28 21:27 | Image generation + blob storage data handling | 图片生成 + Blob 存储数据处理 | `lib/agent/image.ts`, `lib/blob/index.ts` |
| 115 | `eb894d1` | Jan 28 21:51 | System prompt programming instructions (EN + ZH) | 系统提示词编程指令（中英文） | `lib/agent/system-prompt/en.ts`, `lib/agent/system-prompt/zh-CN.ts` |
| 116 | `604f0f1` | Jan 28 21:54 | Rate limit cooldown refinement | 速率限制冷却时间优化 | `app/api/chat/route.ts`, `app/api/rate-limit/route.ts` |
| 117 | `f385960` | Jan 28 22:17 | **Replicate image generation** + background removal (rembg) | **Replicate 图片生成** + 背景移除（rembg） | `lib/agent/image.ts`, `lib/rembg/`, `lib/agent/tools.ts` |

---

### Phase 6: Payments & Polish / 支付与打磨

**Period:** Jan 28, 22:44 – Jan 29, 02:41 (4h)
**Commits:** 18 (dbea493 → 1f27365)
**Key decisions:** Stripe payment integration, wallet/credits system, content moderation, Mimo mascot characters, cover prompt regeneration, user tracking

**时间段:** 1月28日 22:44 – 1月29日 02:41（4小时）
**提交数:** 18（dbea493 → 1f27365）
**关键决策:** Stripe 支付集成、钱包/积分系统、内容审核、Mimo 吉祥物角色、封面提示词再生成、用户追踪

This phase shipped the monetization infrastructure and polished the product. Stripe payment was integrated with a RechargeModal component and a payment intent API. The wallet/credits system connected to PlayKit's billing API for per-model, per-token charging. Content moderation was added to the publish pipeline using AI-based content analysis. The Mimo mascot characters (`mimo_art.png`, `mimo_design.png`, `mimo_logic.png`) were introduced to visualize which sub-agent tool is active during code generation — a distinctive UX touch. A cover prompt regeneration feature was added, and a user tracking table was created to prepare for future invite-based access control. The chat UI was revamped with better tool call visualization.

此阶段上线了商业化基础设施并打磨了产品。集成了 Stripe 支付（RechargeModal 组件和支付意向 API）。钱包/积分系统连接到 PlayKit 的计费 API，实现按模型、按 token 计费。在发布流水线中使用基于 AI 的内容分析添加了内容审核。引入了 Mimo 吉祥物角色（`mimo_art.png`、`mimo_design.png`、`mimo_logic.png`），用于可视化代码生成过程中哪个子智能体工具正在活动——这是一个独特的用户体验设计。添加了封面提示词再生成功能，并创建了用户追踪表以为未来基于邀请的访问控制做准备。聊天 UI 经过改版，改善了工具调用可视化效果。

| # | Hash | Time | EN Description | ZH 描述 | Key Files |
|---|------|------|---------------|---------|-----------|
| 118 | `dbea493` | Jan 28 22:44 | Rate limit + charge + bugfixes: chat edit, restore API, billing integration | 速率限制 + 计费 + 缺陷修复：聊天编辑、恢复 API、计费集成 | `app/api/chat/route.ts`, `lib/agent/chat-workflow.ts` |
| 119 | `1a70946` | Jan 28 23:14 | **Revamped chat UI** + Mimo mascot characters for tool visualization | **改版聊天 UI** + Mimo 吉祥物角色用于工具可视化 | `components/ChatWindow.tsx`, `public/mimos/` |
| 120 | `acb100f` | Jan 28 23:18 | CSS + ChatWindow cleanup | CSS + ChatWindow 清理 | `app/globals.css`, `components/ChatWindow.tsx` |
| 121 | `f28c2f0` | Jan 28 23:23 | ChatWindow refinement | ChatWindow 优化 | `components/ChatWindow.tsx` |
| 122 | `6b79db5` | Jan 28 23:26 | ChatWindow fix | ChatWindow 修复 | `components/ChatWindow.tsx` |
| 123 | `e8c353b` | Jan 28 23:37 | Art assets update (Mimo mascot redesign) | 美术资源更新（Mimo 吉祥物重新设计） | `components/ChatWindow.tsx`, `public/mimos/` |
| 124 | `654748a` | Jan 29 00:11 | **Stripe wallet**: payment intent API + RechargeModal + CreditsDisplay | **Stripe 钱包**：支付意向 API + 充值弹窗 + 积分显示 | `app/api/wallet/create-payment-intent/route.ts`, `components/RechargeModal.tsx` |
| 125 | `836db83` | Jan 29 00:23 | RechargeModal + Stripe payment + project page + i18n fix | 充值弹窗 + Stripe 支付 + 项目页面 + 国际化修复 | `components/RechargeModal.tsx`, `components/stripe-payment.tsx` |
| 126 | `d24b6d8` | Jan 29 00:26 | Model rate display in Stripe payment + model config | Stripe 支付中的模型费率显示 + 模型配置 | `components/stripe-payment.tsx`, `lib/models/config.ts` |
| 127 | `cd83042` | Jan 29 00:26 | Chinese locale message update | 中文语言消息更新 | `messages/zh-CN.json` |
| 128 | `9848f2f` | Jan 29 00:49 | Home page + i18n fun messages | 主页 + 国际化趣味消息 | `app/page.tsx`, `messages/` |
| 129 | `0f8bd9c` | Jan 29 00:55 | Home page + ModelSelectorButton layout | 主页 + ModelSelectorButton 布局 | `app/page.tsx`, `components/ModelSelectorButton.tsx` |
| 130 | `42740dc` | Jan 29 01:11 | System prompt update (EN + ZH) + ChatWindow + chat workflow | 系统提示词更新（中英文）+ ChatWindow + 聊天工作流 | `lib/agent/system-prompt/en.ts`, `lib/agent/system-prompt/zh-CN.ts` |
| 131 | `7250d43` | Jan 29 01:30 | **Transparent tool visualization** + Mimo audit/PM mascots + i18n | **透明工具可视化** + Mimo 审计/PM 吉祥物 + 国际化 | `lib/agent/tools.ts`, `public/image/mimo_audit.png`, `public/image/mimo_pm.png` |
| 132 | `cf8aed2` | Jan 29 01:53 | **Cover prompt regeneration** + moderation module + publish workflow update | **封面提示词再生成** + 审核模块 + 发布工作流更新 | `app/api/projects/[id]/cover-prompt/route.ts`, `lib/agent/moderation.ts` |
| 133 | `1277363` | Jan 29 02:05 | **User tracking** table + fork/remix API + migration script | **用户追踪**表 + 分叉/混音 API + 迁移脚本 | `lib/db/user-tracking.ts`, `scripts/migrate-existing-users.ts` |
| 134 | `2041295` | Jan 29 02:27 | Home page update | 主页更新 | `app/page.tsx` |
| 135 | `76ee54f` | Jan 29 02:40 | Home page update | 主页更新 | `app/page.tsx` |

---

### Phase 7: UX & Resilience / 用户体验与韧性

**Period:** Jan 29, 02:41 – 20:04 (17.5h, includes daytime work)
**Commits:** 10 (1f27365 → 15303cf)
**Key decisions:** Theme system, ZIP download, middleware refinement, stream resumption, game save synchronization

**时间段:** 1月29日 02:41 – 20:04（17.5小时，含白天工作）
**提交数:** 10（1f27365 → 15303cf）
**关键决策:** 主题系统、ZIP 下载、中间件优化、流恢复、游戏存档同步

The final phase focused on UX polish and production resilience. A dark/light theme system was implemented via `next-themes` with a `ClerkThemeWrapper` to keep Clerk's auth UI synchronized. ZIP download functionality (JSZip + FileSaver) was added so users can export their game projects. The middleware was refined for better route protection. The most architecturally significant additions were **stream resumption** (`GET /api/chat/[runId]/stream` with `startIndex` parameter, allowing clients to reconnect mid-stream after network interruptions) and the **game save synchronization** system (a `lib/game-save/` module implementing `localStorage` polling via `postMessage` bridge between the Sandpack iframe and the parent window, enabling persistent game state). The phase also fixed the maintainer role across all project API routes and resolved a versioning bug in the copy-on-write system.

最后阶段专注于用户体验打磨和生产韧性。通过 `next-themes` 实现了明暗主题系统，配合 `ClerkThemeWrapper` 保持 Clerk 认证 UI 同步。添加了 ZIP 下载功能（JSZip + FileSaver），使用户可以导出游戏项目。优化了中间件以改善路由保护。最具架构意义的新增功能是**流恢复**（`GET /api/chat/[runId]/stream`，带 `startIndex` 参数，允许客户端在网络中断后重新连接到流中间位置）和**游戏存档同步**系统（`lib/game-save/` 模块，通过 Sandpack iframe 和父窗口之间的 `postMessage` 桥实现 `localStorage` 轮询，实现持久化游戏状态）。此阶段还修复了所有项目 API 路由中的维护者角色问题，并解决了写时复制系统中的版本控制缺陷。

| # | Hash | Time | EN Description | ZH 描述 | Key Files |
|---|------|------|---------------|---------|-----------|
| 136 | `1f27365` | Jan 29 02:41 | Cover route + play page + PublishPopover + RegenerateCoverModal + publish workflow | 封面路由 + 游玩页面 + PublishPopover + 封面再生成弹窗 + 发布工作流 | `components/RegenerateCoverModal.tsx`, `lib/workflows/publish-workflow.ts` |
| 137 | `9cdabde` | Jan 29 10:42 | **Theme system** (dark/light) + ClerkThemeWrapper + ThemeToggle + migration 0004 + publish/settings refinement | **主题系统**（明暗）+ ClerkThemeWrapper + ThemeToggle + 迁移 0004 + 发布/设置优化 | `components/ThemeProvider.tsx`, `components/ThemeToggle.tsx`, `drizzle/0004_*` |
| 138 | `fbe1e80` | Jan 29 10:59 | Lock file update + home page + CreditsDisplay fix | 锁文件更新 + 主页 + 积分显示修复 | `pnpm-lock.yaml`, `components/CreditsDisplay.tsx` |
| 139 | `bd81537` | Jan 29 11:13 | Header fix + ThemeToggle update | 头部修复 + ThemeToggle 更新 | `app/page.tsx`, `components/ThemeToggle.tsx` |
| 140 | `7e74cd3` | Jan 29 11:26 | **ZIP download** feature (JSZip + FileSaver) + GamePreview update | **ZIP 下载**功能（JSZip + FileSaver）+ GamePreview 更新 | `components/GamePreview.tsx`, `package.json` |
| 141 | `3d0aa8c` | Jan 29 13:05 | Play page update | 游玩页面更新 | `app/play/[id]/page.tsx` |
| 142 | `1349975` | Jan 29 13:24 | **Middleware refinement**: route protection update | **中间件优化**：路由保护更新 | `middleware.ts` |
| 143 | `e026957` | Jan 29 16:29 | Auth utility + files route + project route + home page fix | 认证工具 + 文件路由 + 项目路由 + 主页修复 | `lib/auth.ts`, `app/api/projects/[id]/files/route.ts` |
| 144 | `1b9fffb` | Jan 29 16:46 | **Maintainer role fix** across all project API routes | **维护者角色修复**（所有项目 API 路由） | `app/api/projects/[id]/*/route.ts` (9 files) |
| 145 | `71a465f` | Jan 29 17:34 | **Versioning bug fix**: copy-on-write + publish workflow + system prompt + i18n | **版本控制缺陷修复**：写时复制 + 发布工作流 + 系统提示词 + 国际化 | `lib/blob/index.ts`, `lib/workflows/publish-workflow.ts` |
| 146 | `15303cf` | Jan 29 20:04 | **Stream resumption** + game save synchronization (postMessage bridge) + model selector | **流恢复** + 游戏存档同步（postMessage 桥）+ 模型选择器 | `app/api/chat/[runId]/stream/route.ts`, `lib/game-save/` |

---

## Section 3: Key Architectural Insights / 关键架构洞察

### 3.1 `"use workflow"` / `"use step"` Paradigm

The Workflow DevKit's directive-based paradigm was the backbone of PlayMimi's reliability. By annotating the main chat function with `"use workflow"` and each side-effecting operation (file writes, DB inserts, billing calls) with `"use step"`, the system gained automatic retry on transient failures and full resumability from the last completed step. This meant that even if Vercel's serverless function timed out mid-generation, the client could reconnect and the workflow would continue from where it left off — no duplicate writes, no lost billing records.

Workflow DevKit 基于指令的范式是 PlayMimi 可靠性的基石。通过用 `"use workflow"` 标注主聊天函数，用 `"use step"` 标注每个有副作用的操作（文件写入、数据库插入、计费调用），系统获得了瞬时故障自动重试和从最后完成步骤的完全恢复能力。这意味着即使 Vercel 的无服务器函数在生成过程中超时，客户端也可以重新连接，工作流会从中断处继续——不会重复写入，不会丢失计费记录。

### 3.2 Virtual Filesystem on Vercel Blob

Instead of storing game files in a database or a Git repository, PlayMimi uses Vercel Blob as a virtual filesystem with the path convention `projects/{id}/v{n}/{path}`. The `copyVersion()` function implements copy-on-write semantics: when the agent first writes a file in a conversation turn, `ensureNewVersion()` copies all files from the current version to a new version number, then all subsequent writes within that turn target the new version. This lazy creation approach means read-only interactions (where the agent only reads files or answers questions) don't create unnecessary version snapshots.

PlayMimi 没有将游戏文件存储在数据库或 Git 仓库中，而是使用 Vercel Blob 作为虚拟文件系统，路径约定为 `projects/{id}/v{n}/{path}`。`copyVersion()` 函数实现了写时复制语义：当智能体在对话回合中首次写入文件时，`ensureNewVersion()` 将当前版本的所有文件复制到新版本号，然后该回合内的所有后续写入都指向新版本。这种延迟创建方式意味着只读交互（智能体仅读取文件或回答问题）不会创建不必要的版本快照。

### 3.3 Multi-Agent Tool Architecture

PlayMimi implements a hierarchical agent system where the main conversation agent can delegate to 5 specialized sub-agents via tool calls: `game_design`, `architect`, `art_design`, `character_design`, and `prompt_engineering`. Each sub-agent is a lightweight `generateText()` call to Gemini Flash that produces a `.mimo/*.md` markdown document (e.g., `.mimo/game-design.md`, `.mimo/architecture.md`). The main agent then uses these design documents as context when writing actual code files. This "plan-then-code" pattern significantly improves code quality for complex game projects.

PlayMimi 实现了一个层次化的智能体系统，主对话智能体可以通过工具调用委派给5个专门的子智能体：`game_design`、`architect`、`art_design`、`character_design` 和 `prompt_engineering`。每个子智能体是一个轻量级的 `generateText()` 调用（使用 Gemini Flash），产出 `.mimo/*.md` 格式的 Markdown 文档（如 `.mimo/game-design.md`、`.mimo/architecture.md`）。然后主智能体在编写实际代码文件时使用这些设计文档作为上下文。这种"先规划后编码"的模式显著提升了复杂游戏项目的代码质量。

### 3.4 Bilingual System Prompt Strategy

Rather than using template interpolation (e.g., `{t('instruction.writeFile')}`), PlayMimi maintains entirely separate system prompt files: `lib/agent/system-prompt/en.ts` and `lib/agent/system-prompt/zh-CN.ts`. Each file exports a complete system prompt function that returns a fully-formed prompt string in its target language. This approach was chosen because AI model behavior is highly sensitive to prompt phrasing and context flow — a mechanically translated prompt performs worse than a natively written one. The prompt files are selected at runtime based on the user's locale detected via `next-intl`.

PlayMimi 没有使用模板插值（如 `{t('instruction.writeFile')}`），而是维护完全独立的系统提示词文件：`lib/agent/system-prompt/en.ts` 和 `lib/agent/system-prompt/zh-CN.ts`。每个文件导出一个完整的系统提示词函数，返回目标语言的完整提示词字符串。选择这种方式是因为 AI 模型行为对提示词措辞和上下文流高度敏感——机械翻译的提示词效果不如原生编写的。提示词文件在运行时根据通过 `next-intl` 检测的用户语言环境来选择。

### 3.5 Sandpack as Game Runtime + Error Reporter

Sandpack (from CodeSandbox) serves dual duty: it's both the live game preview renderer and an error detection system. When the game running inside the Sandpack iframe encounters JavaScript errors, they're captured via the console error API and surfaced to the ChatWindow component. The user can then click "Fix Errors" to automatically send the error messages back to the AI agent for correction. This creates a tight feedback loop: write code → preview → catch errors → auto-fix → preview again. The game save synchronization system extends this further by using `postMessage` to bridge `localStorage` state between the iframe and the parent window.

Sandpack（来自 CodeSandbox）承担双重职责：既是实时游戏预览渲染器，也是错误检测系统。当 Sandpack iframe 内运行的游戏遇到 JavaScript 错误时，通过控制台错误 API 捕获并呈现给 ChatWindow 组件。用户可以点击"修复错误"自动将错误消息发送回 AI 智能体进行修正。这创建了一个紧密的反馈循环：编写代码 → 预览 → 捕获错误 → 自动修复 → 再次预览。游戏存档同步系统进一步扩展了这一功能，使用 `postMessage` 桥接 iframe 和父窗口之间的 `localStorage` 状态。

### 3.6 PlayKit Token Bridge

Authentication flows through three layers: Clerk (user identity) → PlayKit (game platform identity) → Sandpack iframe (game runtime). Clerk provides the JWT token, which is exchanged for a PlayKit global token via `lib/playkit/auth.ts`. This PlayKit token is then injected into the Sandpack iframe as a JavaScript variable, allowing the game code to make authenticated API calls to PlayKit services (text generation, image generation, NPC dialogue). The token exchange was one of the trickiest integrations, requiring multiple fix commits to handle token rotation, timing issues, and iframe security policies correctly.

认证流经三层：Clerk（用户身份）→ PlayKit（游戏平台身份）→ Sandpack iframe（游戏运行时）。Clerk 提供 JWT 令牌，通过 `lib/playkit/auth.ts` 交换为 PlayKit 全局令牌。然后将此 PlayKit 令牌作为 JavaScript 变量注入 Sandpack iframe，允许游戏代码对 PlayKit 服务（文本生成、图片生成、NPC 对话）进行经过认证的 API 调用。令牌交换是最棘手的集成之一，需要多次修复提交来正确处理令牌轮换、时序问题和 iframe 安全策略。

---

## Section 4: Commit Statistics / 提交统计

| Phase | EN Name | ZH 名称 | Commits | "fix" | "try fix" | Duration |
|-------|---------|---------|---------|-------|-----------|----------|
| 1 | Planning & Foundation | 规划与基础 | 4 | 0 | 0 | 3h |
| 2 | Core Agent System | 核心智能体系统 | 10 | 7 | 0 | 5h |
| 3 | Project Management & UI | 项目管理与 UI | 16 | 10 | 0 | 10.5h |
| 4 | Publishing & Social | 发布与社交 | 51 | 21 | 3 | 7h |
| 5 | Multi-Model & Monetization | 多模型与商业化 | 37 | 12 | 5 | 28h |
| 6 | Payments & Polish | 支付与打磨 | 18 | 3 | 0 | 4h |
| 7 | UX & Resilience | 用户体验与韧性 | 10 | 2 | 0 | 17.5h |
| **Total** | | | **146** | **55 (38%)** | **8 (5%)** | **~75h** |

**Observations / 观察:**

- Phase 4 (Publishing) was the densest phase: 51 commits in 7 hours, one commit every ~8 minutes. This reflects the high complexity of integrating cover generation, moderation, and the game listing frontend simultaneously.
- 38% of all commits were bug fixes, and 5% were "try fix" (experimental fixes). This is typical for rapid prototyping where integration testing happens in production.
- Phase 5 had the highest wall-clock duration (28h) but a lower commit density, reflecting the overnight break and more deliberate architectural work (i18n, telemetry, sub-agent system).

- 第4阶段（发布）是最密集的阶段：7小时内51次提交，大约每8分钟一次。这反映了同时集成封面生成、审核和游戏列表前端的高复杂度。
- 所有提交中38%是缺陷修复，5%是"try fix"（实验性修复）。这在快速原型开发中是典型的，因为集成测试在生产环境中进行。
- 第5阶段挂钟时间最长（28小时）但提交密度较低，反映了通宵休息和更审慎的架构工作（国际化、遥测、子智能体系统）。

---

## Section 5: Database Evolution / 数据库演进

All migrations were **additive** — no destructive changes (column drops, type changes, or data migrations) were ever needed. This was possible because the schema was designed with forward compatibility in mind.

所有迁移都是**增量式**的——从未需要破坏性更改（删列、类型变更或数据迁移）。这得益于模式设计时就考虑了前向兼容性。

### Migration 0000: Core Tables (Phase 2, `aabcd0a`)
```sql
CREATE TABLE "projects" (id, user_id, title, current_version, playkit_game_id, created_at, updated_at);
CREATE TABLE "messages" (id, project_id, role, content, tool_calls, version_created, created_at);
```
The foundation: projects and messages with basic versioning support via `version_created`.

基础表：项目和消息，通过 `version_created` 实现基本版本支持。

### Migration 0001: Version Tracking (Phase 2, `bca9734`)
```sql
ALTER TABLE "messages" ADD COLUMN "version_before" integer;
```
Added `version_before` to enable conversation-based version rollback — knowing what version existed when a message was sent allows reverting to that state.

添加了 `version_before` 以支持基于对话的版本回滚——知道发送消息时存在的版本，就可以回退到该状态。

### Migration 0002: Publishing System (Phase 4, `6230d34` + `10bf7a2`)
```sql
CREATE TABLE "feedback" (id, project_id, type, content, created_at);
ALTER TABLE "projects" ADD COLUMN "is_title_generated" boolean DEFAULT false;
ALTER TABLE "projects" ADD COLUMN "is_published" boolean DEFAULT false;
ALTER TABLE "projects" ADD COLUMN "published_at" timestamp;
ALTER TABLE "projects" ADD COLUMN "cover_url" text;
ALTER TABLE "projects" ADD COLUMN "view_count" integer DEFAULT 0;
ALTER TABLE "projects" ADD COLUMN "play_count" integer DEFAULT 0;
```
The publishing system: feedback table, publish state, cover image URL, and engagement counters.

发布系统：反馈表、发布状态、封面图片 URL 和参与度计数器。

### Migration 0003: Remix Features (Phase 4, `70d5a03`)
```sql
ALTER TABLE "projects" ADD COLUMN "allow_remix" boolean NOT NULL DEFAULT true;
ALTER TABLE "projects" ADD COLUMN "source_project_id" uuid;
ALTER TABLE "projects" ADD COLUMN "published_version" integer;
```
Social features: remix permission, source tracking for forked projects, and `published_version` for version locking on publish.

社交功能：混音权限、分叉项目的来源追踪，以及 `published_version` 用于发布时的版本锁定。

### Migration 0004: Public Listing (Phase 7, `9cdabde`)
```sql
ALTER TABLE "projects" ADD COLUMN "is_public_listed" boolean NOT NULL DEFAULT true;
```
Privacy control: allows published games to be unlisted (accessible via URL but not shown in the public gallery).

隐私控制：允许已发布的游戏取消列出（通过 URL 可访问但不在公共画廊显示）。

### Schema additions not in numbered migrations:
- `users` table (`lib/db/schema.ts`): Added in code for user tracking (Phase 6, `1277363`)
- `userRateLimits` table: Added for cooldown-based rate limiting (Phase 5, `6828ccb`)
- `rawMessages` column on `messages`: Added for preserving complete AI SDK message history (Phase 3)
- Content moderation fields: `should_flag`, `manual_examination_required`, `moderation_reason`, `moderated_at` (Phase 6)
- `selected_model` column on `projects`: Per-project model selection (Phase 4)
- `deleted_at` column on `projects`: Soft delete support

### 未编号迁移中的模式添加：
- `users` 表（`lib/db/schema.ts`）：为用户追踪在代码中添加（第6阶段，`1277363`）
- `userRateLimits` 表：为基于冷却的速率限制添加（第5阶段，`6828ccb`）
- `messages` 上的 `rawMessages` 列：为保存完整的 AI SDK 消息历史添加（第3阶段）
- 内容审核字段：`should_flag`、`manual_examination_required`、`moderation_reason`、`moderated_at`（第6阶段）
- `projects` 上的 `selected_model` 列：每项目模型选择（第4阶段）
- `projects` 上的 `deleted_at` 列：软删除支持

---

## Section 6: Lessons Learned / 经验教训

### 6.1 Workflow Resilience / 工作流韧性

1. **Step functions are the right granularity for serverless.** Each `"use step"` function wraps exactly one side effect (one DB write, one API call, one file upload). This made retry semantics clear and prevented partial state corruption. The billing step was deliberately placed after the message save step — if billing fails, the message is still saved and the user's work isn't lost.

   **步骤函数是无服务器的正确粒度。**每个 `"use step"` 函数恰好包装一个副作用（一次数据库写入、一次 API 调用、一次文件上传）。这使重试语义清晰，防止了部分状态损坏。计费步骤故意放在消息保存步骤之后——如果计费失败，消息仍然已保存，用户的工作不会丢失。

2. **Stream resumption needs an index, not a timestamp.** The `startIndex` parameter in the stream resumption endpoint ensures deterministic replay — clients know exactly which SSE chunk they last processed and can resume from the next one. Timestamp-based resumption would lose data at high throughput.

   **流恢复需要索引而非时间戳。**流恢复端点中的 `startIndex` 参数确保确定性重放——客户端确切知道它们最后处理了哪个 SSE 块，可以从下一个继续。基于时间戳的恢复在高吞吐量下会丢失数据。

3. **Don't block the user on billing failures.** The `chargeBillingStep` catches errors and returns `{ success: false }` rather than throwing — the user's chat continues even if the payment system is momentarily unavailable.

   **不要在计费失败时阻塞用户。**`chargeBillingStep` 捕获错误并返回 `{ success: false }` 而非抛出异常——即使支付系统暂时不可用，用户的聊天仍然继续。

### 6.2 AI Agent Architecture / AI 智能体架构

4. **Plan-then-code produces better results.** The sub-agent delegation tools (`game_design` → `architect` → `art_design`) force the main agent to think about structure before writing code. Without this, the agent would often produce monolithic 500-line files that were hard to maintain or modify in subsequent turns.

   **先规划后编码产生更好的结果。**子智能体委派工具（`game_design` → `architect` → `art_design`）迫使主智能体在编写代码之前思考结构。没有这些，智能体经常会产生难以在后续回合中维护或修改的500行单体文件。

5. **Preserve rawMessages for multi-turn tool calling.** Gemini 3 models require "thought signatures" in the message history for multi-turn tool calling to work correctly. Stripping these out (by only saving `content` text) breaks subsequent tool calls. The `rawMessages` field was added specifically to preserve the complete AI SDK message format.

   **为多轮工具调用保存 rawMessages。**Gemini 3 模型需要消息历史中的"思维签名"才能使多轮工具调用正常工作。仅保存 `content` 文本会去除这些信息，破坏后续工具调用。`rawMessages` 字段专门为保存完整的 AI SDK 消息格式而添加。

6. **Locale-specific prompts outperform translated prompts.** Writing a native Chinese system prompt produced noticeably better agent behavior for Chinese-speaking users compared to running the English prompt through a translation function.

   **特定语言环境的提示词优于翻译的提示词。**为中文用户编写原生中文系统提示词，比将英文提示词通过翻译函数处理产生明显更好的智能体行为。

7. **Step count limits prevent runaway costs.** `stopWhen: stepCountIs(10)` caps the number of tool-calling rounds per generation, preventing infinite loops where the agent keeps calling tools without converging.

   **步骤计数限制防止成本失控。**`stopWhen: stepCountIs(10)` 限制每次生成的工具调用轮数，防止智能体在不收敛的情况下持续调用工具的无限循环。

8. **Fuzzy edit matching saves agent turns.** The `editFile` tool tries exact string matching first, then falls back to whitespace-normalized fuzzy matching. This handles the common case where the AI agent's `oldString` has slightly different indentation than the actual file — without fuzzy matching, the agent would fail, read the file again, and retry, wasting a tool-calling turn.

   **模糊编辑匹配节省智能体回合。**`editFile` 工具先尝试精确字符串匹配，然后回退到空白符归一化的模糊匹配。这处理了 AI 智能体的 `oldString` 与实际文件缩进略有不同的常见情况——没有模糊匹配，智能体会失败，重新读取文件并重试，浪费一个工具调用回合。

### 6.3 File & Version Management / 文件与版本管理

9. **Copy-on-write is ideal for conversation-based editing.** Each conversation turn that modifies files creates exactly one new version. This makes rollback trivial (just point to an earlier version number) and preserves a complete history of the project's evolution.

   **写时复制非常适合基于对话的编辑。**每个修改文件的对话回合恰好创建一个新版本。这使回滚变得简单（只需指向较早的版本号），并保存了项目演进的完整历史。

10. **Lazy version creation avoids waste.** The `ensureNewVersion()` pattern means versions are only created when the agent actually writes something. Read-only interactions (asking questions, getting explanations) don't create empty versions.

    **延迟版本创建避免浪费。**`ensureNewVersion()` 模式意味着只有当智能体实际写入时才创建版本。只读交互（提问、获取解释）不会创建空版本。

11. **Published version locking prevents accidental overwrites.** The `publishedVersion` field snapshots which version was published, so continued editing after publishing doesn't affect the live game. A new publish creates a new snapshot.

    **发布版本锁定防止意外覆盖。**`publishedVersion` 字段快照了发布的版本，因此发布后继续编辑不会影响上线的游戏。新的发布会创建新的快照。

### 6.4 Monetization & Rate Limiting / 商业化与速率限制

12. **Cooldown-based limits are simpler than token quotas.** For free models, a 5-minute cooldown between messages is easier to implement and explain than a daily token quota. It naturally prevents abuse while remaining generous for casual use.

    **基于冷却的限制比令牌配额更简单。**对于免费模型，消息之间5分钟的冷却时间比每日令牌配额更容易实现和解释。它自然地防止了滥用，同时对休闲使用保持宽容。

13. **Per-model pricing with server-side balance check.** Different models have different costs (Gemini Flash at $1/$4 per Mtok, Claude Opus at $6/$30). The balance is checked server-side before starting the workflow to prevent negative balances.

    **按模型定价 + 服务端余额检查。**不同模型有不同成本（Gemini Flash $1/$4 每百万 token，Claude Opus $6/$30）。在启动工作流前服务端检查余额，防止负余额。

14. **Image generation has a fixed cost model.** At $0.05 per image, the billing is simpler than token-based billing — no need to track input/output tokens for image models.

    **图片生成采用固定成本模型。**每张图片 $0.05，计费比基于 token 的计费更简单——无需追踪图片模型的输入/输出 token。

### 6.5 DevOps & Observability / 运维与可观测性

15. **Instrument from day one.** OpenTelemetry + Braintrust were added in Phase 5 (commit 81), but ideally should have been in the initial scaffold. Early instrumentation would have saved debugging time in Phases 2-4.

    **从第一天就接入观测。**OpenTelemetry + Braintrust 在第5阶段（第81次提交）添加，但理想情况下应在初始脚手架中就有。早期接入将节省第2-4阶段的调试时间。

16. **Telemetry flags matter.** Setting `recordInputs: true` and `recordOutputs: true` in the experimental telemetry config was crucial for debugging agent behavior in production — without seeing what the agent received and produced, prompt iteration would be blind.

    **遥测标志很重要。**在实验性遥测配置中设置 `recordInputs: true` 和 `recordOutputs: true` 对于在生产环境中调试智能体行为至关重要——如果看不到智能体接收和产出了什么，提示词迭代就是盲目的。

17. **Invest in test infrastructure even during sprints.** The 38% fix rate could have been lower with even basic integration tests for the chat workflow and publish pipeline.

    **即使在冲刺中也要投资测试基础设施。**即使只有聊天工作流和发布流水线的基本集成测试，38%的修复率也可以更低。

### 6.6 Frontend Architecture / 前端架构

18. **Sandpack configuration is surprisingly deep.** Getting custom fonts, external URLs, and PlayKit SDK working inside Sandpack's iframe required multiple rounds of configuration (Phases 3-5). The key insight was that Sandpack's `customSetup` needs explicit `dependencies` and the entry file must be properly configured.

    **Sandpack 配置出乎意料地深。**让自定义字体、外部 URL 和 PlayKit SDK 在 Sandpack 的 iframe 内工作需要多轮配置（第3-5阶段）。关键发现是 Sandpack 的 `customSetup` 需要显式的 `dependencies`，且入口文件必须正确配置。

19. **Game save polling via postMessage is robust.** The `localStorage` sync system polls the iframe's localStorage state via `postMessage` at a regular interval, then restores it when the page reloads. This is more reliable than trying to intercept `localStorage.setItem` calls directly.

    **通过 postMessage 轮询游戏存档是稳健的。**`localStorage` 同步系统通过 `postMessage` 以固定间隔轮询 iframe 的 localStorage 状态，然后在页面重新加载时恢复。这比尝试直接拦截 `localStorage.setItem` 调用更可靠。

20. **Theme threading needs to reach Clerk.** The `ClerkThemeWrapper` component was needed because Clerk's auth UI uses its own styling system that doesn't automatically follow `next-themes`. Without it, the sign-in dialog appears in light mode even when the app is in dark mode.

    **主题线程需要触达 Clerk。**需要 `ClerkThemeWrapper` 组件是因为 Clerk 的认证 UI 使用自己的样式系统，不会自动跟随 `next-themes`。没有它，即使应用处于暗模式，登录对话框也会以亮模式显示。

---

## Section 7: Technology Stack Reference / 技术栈参考

| Technology | Version | Purpose / 用途 |
|-----------|---------|---------------|
| **Next.js** | 16.1.4 | Full-stack React framework (App Router) / 全栈 React 框架 |
| **React** | 19.2.3 | UI library / UI 库 |
| **TypeScript** | ^5 | Type-safe JavaScript / 类型安全 JavaScript |
| **Tailwind CSS** | ^4 | Utility-first CSS framework / 工具优先 CSS 框架 |
| **Workflow DevKit** | 4.0.1-beta.50 | Resumable workflow engine ("use workflow"/"use step") / 可恢复工作流引擎 |
| **@workflow/ai** | 4.0.1-beta.51 | AI SDK + Workflow integration / AI SDK + 工作流集成 |
| **AI SDK (Vercel)** | ^6.0.49 | Unified AI model interface (streamText, generateText) / 统一 AI 模型接口 |
| **@ai-sdk/google** | ^3.0.13 | Google AI (Gemini) provider / Google AI（Gemini）供应商 |
| **@ai-sdk/replicate** | ^2.0.12 | Replicate provider (image generation) / Replicate 供应商（图片生成） |
| **Drizzle ORM** | ^0.45.1 | Type-safe SQL ORM for Postgres / Postgres 类型安全 SQL ORM |
| **Drizzle Kit** | ^0.31.8 | Database migration tool / 数据库迁移工具 |
| **@neondatabase/serverless** | ^1.0.2 | Neon serverless Postgres driver / Neon 无服务器 Postgres 驱动 |
| **@vercel/blob** | ^2.0.1 | Object storage for game files / 游戏文件对象存储 |
| **@clerk/nextjs** | ^6.36.10 | Authentication & user management / 身份验证与用户管理 |
| **@clerk/themes** | ^2.4.51 | Clerk UI theme customization / Clerk UI 主题定制 |
| **next-intl** | ^4.7.0 | Internationalization (EN + ZH-CN) / 国际化（英文 + 中文） |
| **next-themes** | ^0.4.6 | Dark/light theme management / 明暗主题管理 |
| **@codesandbox/sandpack-react** | ^2.20.0 | In-browser code editor + live preview / 浏览器内代码编辑器 + 实时预览 |
| **@stripe/react-stripe-js** | ^5.5.0 | Stripe payment UI components / Stripe 支付 UI 组件 |
| **@stripe/stripe-js** | ^8.6.4 | Stripe JavaScript SDK / Stripe JavaScript SDK |
| **@sentry/nextjs** | ^10.36.0 | Error tracking & monitoring / 错误追踪与监控 |
| **@braintrust/otel** | ^0.2.0 | Braintrust observability (AI tracing) / Braintrust 可观测性（AI 追踪） |
| **@vercel/otel** | ^2.1.0 | Vercel OpenTelemetry integration / Vercel OpenTelemetry 集成 |
| **Zod** | ^4.3.6 | Runtime type validation (tool schemas) / 运行时类型验证（工具模式） |
| **Radix UI** | Various | Accessible headless UI primitives / 无障碍无头 UI 原语 |
| **Lucide React** | ^0.563.0 | Icon library / 图标库 |
| **Motion** | ^12.29.0 | Animation library (Framer Motion) / 动画库 |
| **JSZip** | ^3.10.1 | ZIP file creation for project download / ZIP 文件创建（项目下载） |
| **FileSaver** | ^2.0.5 | Client-side file download / 客户端文件下载 |
| **streamdown** | ^2.1.0 | Markdown streaming renderer / Markdown 流式渲染器 |
| **playkit-sdk** | ^1.2.9 | PlayKit platform SDK / PlayKit 平台 SDK |

---

## Section 8: File Tree Overview / 文件树概览

```
playmimi/
├── app/                              # Next.js App Router pages & API routes
│   ├── api/
│   │   ├── chat/
│   │   │   ├── route.ts              # POST: Main chat endpoint (auth → rate limit → workflow)
│   │   │   ├── edit/route.ts         # POST: Edit/rollback messages
│   │   │   └── [runId]/stream/
│   │   │       └── route.ts          # GET: Stream resumption endpoint
│   │   ├── games/
│   │   │   ├── route.ts              # GET: Public game listing
│   │   │   └── [id]/
│   │   │       ├── feedback/route.ts # POST: Like/suggestion feedback
│   │   │       └── stats/route.ts    # POST: View/play count tracking
│   │   ├── play/[id]/route.ts        # GET: Game play data
│   │   ├── projects/
│   │   │   ├── route.ts              # GET/POST: Project CRUD
│   │   │   └── [id]/
│   │   │       ├── route.ts          # GET/DELETE: Single project
│   │   │       ├── cover/route.ts    # POST: Generate cover image
│   │   │       ├── cover-prompt/route.ts # POST: Regenerate cover prompt
│   │   │       ├── files/route.ts    # GET: List project files
│   │   │       ├── fork/route.ts     # POST: Fork a project
│   │   │       ├── model/route.ts    # PUT: Change project model
│   │   │       ├── publish/route.ts  # POST: Publish game
│   │   │       ├── remix/route.ts    # POST: Remix a project
│   │   │       ├── restore/route.ts  # POST: Restore project version
│   │   │       ├── settings/route.ts # PUT: Project settings
│   │   │       └── title/route.ts    # PUT: Update title
│   │   ├── rate-limit/route.ts       # GET: Check rate limit status
│   │   ├── wallet/
│   │   │   └── create-payment-intent/route.ts # POST: Stripe payment
│   │   └── sentry-example-api/route.ts
│   ├── page.tsx                      # Home page (project list + game gallery)
│   ├── project/[id]/page.tsx         # Project editor (ChatWindow + GamePreview)
│   ├── play/[id]/page.tsx            # Public game play page
│   ├── sign-in/page.tsx              # Custom sign-in page
│   ├── sso-callback/page.tsx         # SSO callback handler
│   ├── layout.tsx                    # Root layout (providers, fonts, theme)
│   ├── global-error.tsx              # Global error boundary (Sentry)
│   ├── globals.css                   # Global styles (Tailwind + custom)
│   └── favicon.ico
│
├── components/
│   ├── ChatWindow.tsx                # Main chat UI (message display + input + tool viz)
│   ├── GamePreview.tsx               # Sandpack game preview + error capture + ZIP download
│   ├── ModelSelectorButton.tsx       # AI model picker (Gemini Flash/Pro, Claude Opus)
│   ├── CreditsDisplay.tsx            # User credit balance display
│   ├── RechargeModal.tsx             # Stripe payment modal
│   ├── PublishPopover.tsx            # Publish settings popover
│   ├── PublishDialog.tsx             # Publish confirmation dialog
│   ├── RegenerateCoverModal.tsx      # Cover image regeneration modal
│   ├── LanguageSwitcher.tsx          # EN/ZH language toggle
│   ├── PlayKitAuthProvider.tsx       # PlayKit token bridge component
│   ├── ThemeProvider.tsx             # next-themes provider
│   ├── ThemeToggle.tsx               # Dark/light toggle button
│   ├── ClerkThemeWrapper.tsx         # Clerk theme synchronization
│   ├── stripe-payment.tsx            # Stripe Elements wrapper
│   ├── auth/                         # Custom auth components
│   │   ├── google-icon.tsx
│   │   ├── login-background.tsx
│   │   ├── login-form.tsx
│   │   └── login-modal.tsx
│   ├── ai-elements/                  # Pre-built AI UI components (40+ components)
│   │   ├── agent.tsx, artifact.tsx, code-block.tsx, tool.tsx, ...
│   │   └── ...
│   └── ui/                           # Radix-based UI primitives (25+ components)
│       ├── button.tsx, card.tsx, dialog.tsx, input.tsx, ...
│       └── ...
│
├── lib/
│   ├── agent/
│   │   ├── chat-workflow.ts          # Core: resumable chat workflow (1141 lines)
│   │   ├── system-prompt/
│   │   │   ├── index.ts              # Prompt router (selects locale)
│   │   │   ├── en.ts                 # English system prompt
│   │   │   └── zh-CN.ts             # Chinese system prompt
│   │   ├── image.ts                  # Image generation (Replicate)
│   │   ├── moderation.ts            # AI content moderation
│   │   ├── rembg.ts                 # Background removal
│   │   └── tools.ts                 # Shared tool utilities
│   ├── blob/
│   │   └── index.ts                  # Vercel Blob virtual filesystem (233 lines)
│   ├── db/
│   │   ├── index.ts                  # Drizzle client initialization
│   │   ├── schema.ts                # Database schema (5 tables, 103 lines)
│   │   └── user-tracking.ts         # User tracking utilities
│   ├── game-save/
│   │   ├── index.ts                  # Game save module exports
│   │   ├── constants.ts             # localStorage key constants
│   │   ├── injection.ts            # Script injection for Sandpack iframe
│   │   └── use-game-save-sync.ts   # React hook for save synchronization
│   ├── models/
│   │   └── config.ts                # Model configuration (4 models, 136 lines)
│   ├── playkit/
│   │   └── auth.ts                  # PlayKit token bridge
│   ├── rembg/
│   │   ├── index.ts                 # Background removal exports
│   │   ├── types.ts                # Type definitions
│   │   └── providers/
│   │       ├── index.ts            # Provider factory
│   │       └── replicate.ts       # Replicate rembg provider
│   ├── workflows/
│   │   └── publish-workflow.ts      # Publish pipeline (cover gen + moderation)
│   ├── auth.ts                      # Auth utility helpers
│   └── utils.ts                     # General utilities (cn, etc.)
│
├── drizzle/                          # Database migrations
│   ├── 0000_powerful_forgotten_one.sql  # Core tables
│   ├── 0001_small_sphinx.sql            # version_before
│   ├── 0002_special_black_bolt.sql      # Publishing system
│   ├── 0003_remix_feature.sql           # Remix + version locking
│   ├── 0004_add_is_public_listed.sql    # Public listing control
│   └── meta/                            # Migration metadata
│
├── i18n/
│   ├── config.ts                    # next-intl configuration
│   └── request.ts                   # Locale detection
│
├── messages/
│   ├── en.json                      # English UI messages
│   └── zh-CN.json                   # Chinese UI messages
│
├── public/
│   ├── Mimo.png                     # Mimo brand mascot
│   ├── OpenGraph.png                # OG share image
│   ├── image/
│   │   ├── header_logo.png          # Header logo
│   │   ├── mimo_logo.png            # Mimo logo
│   │   ├── mimo_logo_main_full.png  # Full Mimo logo
│   │   ├── mimo_audit.png           # Audit mascot
│   │   └── mimo_pm.png              # PM mascot
│   ├── mimos/
│   │   ├── mimo_art.png             # Art sub-agent mascot
│   │   ├── mimo_design.png          # Design sub-agent mascot
│   │   └── mimo_logic.png           # Logic sub-agent mascot
│   └── fonts/
│       └── DinkieBitmap-9px.woff2   # Custom pixel font
│
├── scripts/
│   └── migrate-existing-users.ts    # User migration script
│
├── instrumentation.ts               # Server-side OTEL setup
├── instrumentation-client.ts        # Client-side OTEL setup
├── sentry.server.config.ts          # Sentry server config
├── sentry.edge.config.ts            # Sentry edge config
├── middleware.ts                     # Clerk auth middleware (24 lines)
├── drizzle.config.ts                # Drizzle ORM configuration
├── next.config.ts                   # Next.js configuration
├── package.json                     # Dependencies (83 packages)
├── tsconfig.json                    # TypeScript configuration
├── AGENTS.md                        # AI agent instructions
├── plan.md                          # Product plan document
├── followup.md                      # Follow-up requirements
└── CHANGELOG.md                     # This file
```

---

*Generated 2026-01-29. Covers commits `65813f5` through `15303cf`.*

*生成于 2026-01-29。涵盖提交 `65813f5` 至 `15303cf`。*
