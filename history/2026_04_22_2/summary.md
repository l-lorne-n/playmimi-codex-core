# 2026-04-22（Part 2）Codex Apply 预览崩溃修复 + Codex 模型选择器占位

> 位置：`playmimi/history/2026_04_22_2/summary.md`
>
> 本文总结本次对话中完成的两类改动：
> 1) **Codex Apply 后右侧 Preview `preview_healthcheck_failed` 红屏**（刷新才恢复）问题的根因定位与修复。
> 2) **Project 页底部模型下拉在 Codex 模式下的 UI/行为调整**：不再显示 legacy 的 Mimo Tiny+/Strong，先显示 `Codex` 占位并固定默认模型。

---

## 0. 背景与现象

### 0.1 现象（用户反馈）

- 点击 **Code** 后右侧 Preview 不再崩。
- 但点击 **Apply** 后，右侧 Preview 会出现红色错误卡片：
  - `Preview unreachable`
  - `preview_healthcheck_failed`
- 刷新页面后 Preview 又正常。
- 点击错误卡片的 **Retry**：**不能恢复**（必须刷新）。

### 0.2 预期（用户确认）

- **Apply 只用于版本归档/持久化（durable version）**，不应该触发“切换到新 preview”。
- 右侧应该继续展示当前 workspace 的 live preview，最多短暂卡顿/加载，但不应该红屏或依赖刷新。

---

## 1. 根因链路（Apply → Preview 红屏）

### 1.1 服务端错误来源（`preview_healthcheck_failed`）

服务端抛错位置：

- `lib/ai-sessions/preview-runtime.ts`
  - `waitForPreviewReachable(previewUrl)` 探测 `['/', '/index.html', '/health']`
  - 任一路径 2xx/3xx 才认为可达，否则最终抛 `PreviewRuntimeError(..., 'preview_healthcheck_failed')`

该错误由 preview route 转为稳定的 API 错误 contract：

- `app/api/chat/codex/sessions/[sessionId]/preview/route.ts`
- `lib/preview/preview-error-contract.ts`（`preview_healthcheck_failed` → HTTP 422）

> 备注：这条链路解释了“为什么会出现该错误码”，但不解释“为什么 Apply 会触发它”。后者是客户端状态抖动导致的额外 re-resolve。

### 1.2 关键触发点：Apply 期间 session 状态短暂变为 `checkpointing`

Apply 的后端流程中，session 会短暂进入 `checkpointing`：

- `lib/ai-sessions/service.ts`：`applyCheckpointForTurn(...)` 中更新 session status。

### 1.3 关键 bug：`/api/projects/[id]` 在 `checkpointing` 窗口返回 `codexPreviewSession: null`

项目详情接口会选一个“active” Codex session 作为 `codexPreviewSession`。旧逻辑中显式排除 `checkpointing`：

- `app/api/projects/[id]/route.ts` 旧版 predicate 里包含 `session.status !== 'checkpointing'`

于是当 Apply 正在执行（session=checkpointing）时，接口会返回：

- `codexPreviewSession: null`

### 1.4 客户端状态抖动：`loadProject()` 无条件清空 `previewSessionId`

在项目页，`loadProject()` 会把 `/api/projects/[id]` 返回的数据同步到 state。

旧逻辑是无条件执行：

- `setPreviewSessionId(restoredCodexSession?.sessionId ?? null)`
- `setActiveCodexTurn(...)`

当接口返回 `codexPreviewSession: null` 时，客户端会把 `previewSessionId` 清空，导致右侧 `GamePreview` teardown + re-resolve。

### 1.5 Race 放大器：ChatWindow `onFinish` 里有 800ms 延迟的 `loadProject()`

`app/project/[id]/page.tsx` 中 `ChatWindow onFinish`：

- `setTimeout(async () => { await loadProject(); ... }, 800);`

如果用户在 turn 刚结束后很快点击 Apply，容易出现：

- **Apply 进行中**（session checkpointing）
- 800ms timer 触发 `loadProject()`
- `/api/projects/[id]` 因 checkpointing 返回 `codexPreviewSession:null`
- 客户端清空 previewSessionId → Preview 进入不可恢复错误

### 1.6 为什么 Retry 无法恢复、刷新能恢复？

- Retry 触发的是 `GamePreview` 内部 reloadNonce 逻辑，但当 sessionId 被清空/状态机进入 sticky error 组合时，往往无法重新走到正确的 resolve。
- 刷新页面会重置内存状态（包含缓存、in-flight map、React state），并且此时 Apply 通常已经完成、session 回到 ready，`/api/projects/[id]` 返回稳定数据，因此初始化路径成功。

---

## 2. 修复策略与技术路线（不靠拉长 timeout）

修复遵循的核心原则：

1) **Apply 是 durable 归档动作**：不应让 live preview 失去 sessionId。
2) **保持 previewSessionId 单调稳定**：不可因 transient backend window 写成 null。
3) **解决根因而非掩盖**：不通过简单拉长 healthcheck/iframe timeout 来“看起来不红”。

对应落地为“两层修复”：

### 2.1 服务端：`codexPreviewSession` 在 checkpointing 窗口仍然返回稳定 sessionId

修改文件：

- `app/api/projects/[id]/route.ts`

关键变化：

- 新增 `previewCodexSession`：选择 session 时 **不再排除** `checkpointing`，确保 sessionId 稳定。
- 新增 `interactiveCodexSession`：当 `previewCodexSession.status === 'checkpointing'` 时置为 `null`。
- `latestTurn` 只从 `interactiveCodexSession` 计算：
  - **checkpointing 时 latestTurn 强制为 null**，避免 UI 在 apply 期间暴露“可再次 apply 的 turn”。

结果：

- Apply 执行中的短窗口里，`/api/projects/[id]` 仍会返回 `codexPreviewSession.sessionId`（sessionStatus=checkpointing）。
- 前端不会再因为接口返回 null 而 teardown 预览。

### 2.2 客户端：`loadProject()` 增加 request sequencing + Apply 窗口忽略 transient null

修改文件：

- `app/project/[id]/page.tsx`

关键变化：

1) **乱序保护**：`loadProjectSeqRef`

- 每次 `loadProject()` 开始时 `seq += 1`，fetch/parse 后如果 `seq` 不是最新则直接 return。
- 避免“慢请求/延迟 timer”覆盖最新状态。

2) **Apply 窗口 guard**：`isApplyingCodexTurnRef`

- 当 `isApplyingCodexTurn === true` 且 `codexPreviewSession == null`：
  - 不清空 `previewSessionId`
  - 不清空 `activeCodexTurn`

结果：

- 即使后端在极短窗口内偶发返回 null（例如读写延迟/边缘一致性），也不会把右侧 preview 的关键状态清掉。

### 2.3 验证方式（按当时要求：纯静态/构建验证）

- `npm run build` 通过。
- 针对改动文件做 eslint：无 error。

> 注：仓库全量 lint 本来就存在大量历史 error/warn，本次仅保证不引入新 error 且 build 可过。

---

## 3. “老板版本”对照研究：`playmimi-main` 为什么不会出现同类问题

对照目录：

- `L:\intern_26\playmimi_main\playmimi-main`

关键结论：

1) 老板版本的 Preview 主要是 **Sandpack 浏览器内预览**：

- `playmimi-main/components/GamePreview.tsx` 使用 `@codesandbox/sandpack-react`。
- SandpackPreview 常驻渲染，仅通过 CSS/Tab 切换显示，不依赖 Codex sessionId / 外部 preview url healthcheck。

2) 老板版本存在 “恢复旧版本”（restore），但与 Codex apply 无关：

- `playmimi-main/app/api/projects/[id]/restore/route.ts`：将旧版本文件复制到新版本（`currentVersion+1`）。
- UI：`playmimi-main/components/project/VersionsPanel.tsx`。

3) 本仓库的 restore 会终止 Codex sessions（durable 线强制推进）：

- `app/api/projects/[id]/restore/route.ts`：`terminateProjectSessions` + append event。

---

## 4. 追加需求：Codex 模式下底部“模型选择器”应显示 Codex 占位（先默认模型）

### 4.1 背景

用户在 project 页（`?engine=codex`）的输入区看到的下拉框仍显示 `Mimo Tiny+ / Mimo Strong`，期望：

- Codex 模式下下拉只显示 `Codex`（先默认模型）；后续再扩展 Codex 多模型。
- 顶部 `Legacy/Codex` 继续作为“是否走 Upstash Box Codex engine”的区分。

### 4.2 现状分析

- `components/ModelSelectorButton.tsx` 本身支持 engine 选项（`selectedEngine/onEngineChange/showEngineOptions`），并会根据 `/api/user/model-config` 返回的 `codexExecutionEntitlement.connected` 决定是否显示 Codex。
- 但 project 页未使用 engine props，仅把它当“legacy 模型选择器”使用。

另外：Codex turn 提交时仍会带 `model=${selectedModel}`：

- `components/ChatWindow.tsx` 的 codex request：`/api/chat?...&engine=codex&model=${selectedModel}`
- `lib/chat-engine.ts` 把它写到 turn.requestedModel。

因此如果 UI 继续让用户选 legacy 模型，会造成“引擎=codex，但 UI 表现像在选 legacy 模型”的认知混乱。

### 4.3 选择与改动（技术路线）

本次选择：**不改全局 selector 组件，不引入 Codex 多模型**，只在 project 页做最小改动。

修改文件：

- `app/project/[id]/page.tsx`

改动点：

1) 新增 `effectiveModelForChat`：

- `chatEngine === 'codex' ? DEFAULT_MODEL : selectedModel`

并将 `ChatWindow selectedModel` 改为 `effectiveModelForChat`。

2) 修改 `ChatWindow inputSlot`：

- `chatEngine === 'codex'`：渲染一个禁用的 ghost Button，仅显示 `Codex`。
- `chatEngine === 'legacy'`：继续渲染原有 `ModelSelectorButton`。

结果：

- Codex 模式下用户不再看到 Mimo Tiny+/Strong。
- Codex 模式下先固定用默认模型，后续扩展多模型时，只需把 codex 分支从 DEFAULT_MODEL 替换为 codex-model-state。

---

## 5. 变更文件清单（本次对话涉及的实际代码修改）

> 以下为核心代码变更（不含生成的计划/草稿文件）。

1) Apply 预览红屏修复：

- `app/api/projects/[id]/route.ts`
- `app/project/[id]/page.tsx`

2) Codex 模式下模型选择器占位：

- `app/project/[id]/page.tsx`

> 注：`next-env.d.ts` 会在 build 时被 Next 自动重写，本次未将其作为功能变更的一部分。

---

## 6. 后续扩展建议（非本次实现）

### 6.1 Codex 多模型

当前已经预留了结构：

- `effectiveModelForChat` 可以替换为 `selectedCodexModel` 映射。
- UI 也可以替换“Codex 占位按钮”为真正的 Codex model picker。

建议届时把“Codex 模型列表”与 legacy 模型列表分离，避免把 legacy MODELS 直接复用到 Codex。

### 6.2 更强的 UI 自愈

Apply 红屏已解决根因（sessionId 抖动），但如果未来仍出现外部 preview URL 抖动，可考虑：

- `GamePreview` 在 `preview_healthcheck_failed` 时保持 last good iframe + 更长的自动重试，而不是立刻 setResolvedPreview(null)。

---

## 7. 结果回顾（用户验证）

- 用户确认：Apply 后右侧 Preview 只会短暂卡一下，不再报错红屏。
- 随后完成 Codex 模式下输入区 selector 改为 Codex 占位（默认模型）。
