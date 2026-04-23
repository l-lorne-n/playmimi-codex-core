# 2026-04-23 对话记录整理（技术要点 / 技术路径 / 卡点）

> 位置：`playmimi/history/2026_04_23/`
> 
> 范围：本次会话从「Codex 多轮修改 rollout 连续性」到「Plan/Build 模式」再到「Codex+Plan 500 修复」的全部技术脉络。

---

## 1. 背景与目标

本次迭代包含两个主目标：

1) **Codex 多轮编辑上下文丢失修复（rollout 连续性）**
- 症状：第一次创建游戏的 rollout 和后续修改的 rollout 不是同一个，导致上下文断裂。
- 参考：`L:\game_edit_lorne` 项目里已经解决过该问题（按项目长期复用同一 rollout / aiSession）。

2) **新增 Plan / Build 模式选择（首页 + 项目页）**
- Build：保持现有“危险写入/会改项目”的行为。
- Plan：只聊天、不尝试写入（仍需把聊天记录写入 `messages` 表）。
- Codex engine 下也允许选 Plan，但后端必须强制执行安全语义（chat-only / no apply）。

---

## 2. 阶段 A：Codex rollout 连续性（已完成并验证）

### 2.1 根因（playmimi 内部语义）
- playmimi 的 Codex “rollout identity” 实际对应 **ai_session（sessionId）**。
- 旧逻辑在复用 session 时存在关键限制：
  - session 的 `baseVersion` 必须等于 `projects.currentVersion` 才会被认为“可复用”。
  - Apply 之后 `projects.currentVersion` 会 bump，但如果 session 没有 rebase（`session.baseVersion` 没更新），下一轮就会创建新的 session → 新 rollout → 上下文丢失。
- Apply 窗口里 session 可能处于 `checkpointing`，如果 selection 逻辑排除了它也会误创建新 session，导致 rollout 抖动。

### 2.2 修复策略（对齐 game_edit_lorne 的“按项目长期复用”）
核心原则：**同一项目长期复用同一 aiSession/rollout**（跨刷新），Apply 后对 session 进行 **baseVersion rebase**，确保后续仍复用。

关键措施：
- `/api/chat` 支持 `codexSessionId`（pinned session），前端透传，避免后端 session 选择不稳定。
- Apply 后对 session 执行 rebase（无论 applied/no-op 都 rebase），保证 `session.baseVersion === project.currentVersion`。
- Apply 时允许 preview 继续使用 `checkpointing` sessionId（保证 preview 不闪断）；但在 `checkpointing` 状态下新 turn 直接 409（`codex_session_not_ready`），**不 fork 新 session**。
- 加强校验：
  - `codexSessionId` UUID 校验，避免 PG UUID 解析 500。
  - pinned session baseVersion mismatch → 409 `codex_session_unusable`。
  - applyCheckpointForTurn 增加 durable head 与 session.baseVersion 对齐 guard。
  - preview route 增加 Codex entitlement gate。

### 2.3 验证
- LSP diagnostics（关键文件）无报错。
- `npm run build` 通过。
- 增加 Playwright smoke 覆盖：Apply 后 pinned session 不 fork + baseVersion rebased。

---

## 3. 阶段 B：Plan / Build 模式（目标达成，但中途出现关键卡点并已修复）

### 3.1 需求确认（对话中明确）
- UI：在首页与项目页，模型下拉旁边增加 **Plan/Build** selector。
- 语义：
  - Build：保持现有“危险写入”。
  - Plan：只聊天，不尝试写入；**聊天记录仍写入 `messages` 表**。
- Codex engine 下也允许选 Plan：**后端强制 chat-only**。

### 3.2 初版实现（出现卡点）
初版为了让 Codex+Plan “不写 Box / 不 submit codex turn”，实现成：
- Codex+Plan 分支在服务端直接 `generateText()` 生成 assistantText。
- 写入 `messages` 表。
- 额外写 `ai_session_turns`（`phase: 'plan-only'`）复用 Codex UI 的 events polling。
- Apply route 对 `phase: 'plan-only'` turn 返回 409。
- events route 对 `phase: 'plan-only'` turn 跳过 daemon sync。

**卡点（用户早上复现）**：
- `POST /api/chat?...engine=codex` 频繁 500；UI 报错 “Google Generative AI API key is missing ...”。
- 之前 Codex 基本 200，这次为何变差：
  - 因为初版 Codex+Plan 改成了 host `generateText()`，而 `DEFAULT_MODEL` 是 Google/Gemini provider，需要 `GOOGLE_AI_API_KEY`（或等价 key）。本地缺 key 就会 `AI_LoadAPIKeyError` → 500。
- 同时 preview 面板显示 `preview_session_missing`：初版 Plan 不创建 Box session，预览本来也无法提供 live workspace（但这不是 500 的根因）。

### 3.3 技术路径选择（关键决策）
用户明确指出：
- “既然已经选择 codex模式 那就不应该再去找 legacy 的模型”
- “Codex 本身就有 Chat / Agent 模式，Plan/Build 应该对齐这个，不应走 host provider”

因此我们最终选择：

**最终路径：Codex+Plan 也走 Codex daemon，但用 read-only sandbox（Chat-like）**
- Plan → Codex app-server `sandbox: 'read-only'`
- Build → 维持现有 sandbox（默认 `danger-full-access`）
- Apply：Plan turn 仍永久禁止（server-side 强制）
- `messages`：Plan turn 完成后仍落库（满足产品需求）

这一决策的关键优势：
- **不依赖 GOOGLE key**（不再走 host `generateText()`）
- 与 Codex 真实交互模式一致（Chat vs Agent 的安全分层由 Codex sandbox 提供）

风险与边界：
- 即使 read-only sandbox，Codex daemon 仍会写入一些运行时文件（如 `.codex-turns/*`），但这属于 workspace 运行时痕迹，不进入 durable；真正“源文件只读”由 sandbox 控制。

---

## 4. Codex+Plan 500 的最终修复（已执行）

### 4.1 核心改动一览

#### (1) 让 app-server JSON-RPC 消息支持 sandbox override
- 文件：`lib/ai-sessions/app-server-stdio.ts`
- 改动：
  - `createThreadStartMessage(cwd, { sandbox })`
  - `createTurnStartMessage(threadId, prompt, cwd, { sandbox })`

#### (2) turn 提交层：submitCodexTurn 支持 executionMode，并映射 Plan→read-only sandbox
- 文件：`lib/ai-sessions/service.ts`
- 改动：
  - `submitCodexTurn({ executionMode?: 'build'|'plan' })`
  - `executionMode==='plan'` 时：`sandbox='read-only'`
  - turn.resultPayload 记录 `executionMode` 与 `sandbox`（作为稳定标记）

#### (3) runtime 初始化层：ensureCodexSessionRuntime 支持 thread/start sandbox override
- 文件：`lib/ai-sessions/service.ts`
- 改动：
  - `ensureCodexSessionRuntime(sessionId, { sandbox })`
  - thread/start 时传入 sandbox（Plan 会启动在 read-only sandbox）

#### (4) Codex adapter：删除 host generateText 的 Plan 分支，统一走 submitCodexTurn
- 文件：`lib/chat-engine.ts`
- 改动：
  - 删除 `generateText()`/Google provider 依赖
  - 调用 `submitCodexTurn({ executionMode })`
  - Plan 时返回 message：提示“read-only sandbox / apply disabled”

#### (5) Apply 永久禁止 Plan turn（兼容旧 phase 标记）
- 文件：`app/api/chat/codex/.../apply/route.ts`
- 改动：
  - 若 `resultPayload.executionMode==='plan'` 或旧 `phase==='plan-only'` → 409

#### (6) Events route：Plan turn **daemon-backed 时也要 sync**
- 文件：`app/api/chat/codex/.../events/route.ts`
- 改动：
  - 仅对“旧 host-only plan turn”（`isPlan && !codexRunId`）跳过 sync
  - daemon-backed plan turn 正常 sync

#### (7) Plan assistant 消息落 `messages` 表（幂等）
- 文件：`lib/ai-sessions/service.ts`
- 改动：
  - 在 `syncCodexTurn()` 完成分支：
    - 若 `executionMode==='plan'`，且未写入过（`persistedMessageId` 为空）
    - 插入 `messages`（role=assistant, content=agentText, toolCalls=[]）
    - 回写 `persistedMessageId` 防重复

#### (8) 项目路由合并消息：Plan turn 不用 pseudo transcript（避免重复显示）
- 文件：`app/api/projects/[id]/route.ts`
- 改动：
  - 过滤 `resultPayload.executionMode==='plan'`（并兼容旧 phase）

#### (9) 项目页 UI：Plan 下仍保留 previewSessionId，但不提供 Apply
- 文件：`app/project/[id]/page.tsx`
- 改动：
  - Plan 模式仍记录 previewSessionId（因为现在会创建 Box session，可以预览）
  - 但不设置 activeCodexTurn（UI 不显示 Apply）

#### (10) 降噪：title 路由缺 Google key 直接跳过
- 文件：`app/api/projects/[id]/title/route.ts`
- 改动：
  - 若 `!process.env.GOOGLE_AI_API_KEY` → 返回 `{title, skipped:true}`，避免日志刷屏

### 4.2 关键技术点总结
- **避免 host provider**：Codex engine 下的 Plan/Build 全部走 Codex daemon。
- **安全语义对齐 Codex**：用 app-server 的 `sandbox` 字段表达 Plan（read-only）与 Build（danger/full）。
- **durable 与 workspace 严格分层**：
  - Box workspace 里可能有运行痕迹；durable 写入必须走 Apply。
  - Plan turn server-side 禁止 Apply。
- **Plan 消息持久化策略**：由 `syncCodexTurn()` 在 turn completed 时写 `messages`，并用 `persistedMessageId` 幂等。

---

## 5. 当前状态与验收建议

### 5.1 当前状态
- Codex+Plan 不再依赖 Google key，理论上不会再出现“缺 Google key → /api/chat 500”。
- Plan/Build selector 已在首页与项目页生效，Plan 会通过 request body 传入后端。
- Plan turn：
  - UI 不显示 Apply
  - server apply 409
  - assistant 回复会落 `messages` 表

### 5.2 建议的手工验收场景（最小集）
1) `engine=codex&mode=plan`：发送消息
   - 预期：`/api/chat` 202 accepted + events 正常完成；无 500；无 Google key 报错
   - 刷新：回复仍存在（来自 messages）
2) `engine=codex&mode=build`：发送消息
   - 预期：行为与之前一致；可产生可 apply 的 turn；Apply 正常
3) Plan 模式下强行打 apply endpoint
   - 预期：409 “Apply is not available in Plan mode turns”

---

## 6. 仍可能的“任务卡点/风险点”

1) **sandbox 模式字符串是否被当前 codex app-server 完整支持**
- 我们使用 `sandbox: 'read-only'`（业界常见模式：`read-only` / `workspace-write` / `danger-full-access`）。
- 如果 Codex runtime 不支持该值，daemon 可能会报 protocol error。若出现：应在 server-side 增加降级策略或对 sandbox 值做能力探测。

2) **lint 基线问题**
- `npm run lint` 在仓库当前基线有大量历史错误，与本次改动无直接关系。
- 本次改动相关文件 lint 为 warnings-only（无 errors）。

3) **Plan 的“完全不写 Box”不可保证**
- daemon 自身会写 `.codex-turns/*` 等运行痕迹。
- 我们保证的是：Plan 的 sandbox 为 read-only，且 server-side 禁止 Apply，避免 durable 写入。

---

## 7. 关键文件清单（本次对话涉及）

### rollout 连续性修复（阶段 A）
- `app/api/chat/route.ts`
- `lib/chat-engine.ts`
- `lib/ai-sessions/service.ts`
- `app/api/projects/[id]/route.ts`
- `app/project/[id]/page.tsx`
- `components/ChatWindow.tsx`

### Plan/Build + Codex Plan 500 修复（阶段 B）
- `components/ExecutionModeSelectorButton.tsx`
- `app/page.tsx`
- `app/project/[id]/page.tsx`
- `components/ChatWindow.tsx`
- `lib/chat-engine.ts`
- `lib/ai-sessions/app-server-stdio.ts`
- `lib/ai-sessions/service.ts`
- `app/api/chat/codex/sessions/[sessionId]/turns/[turnId]/events/route.ts`
- `app/api/chat/codex/sessions/[sessionId]/turns/[turnId]/apply/route.ts`
- `app/api/projects/[id]/route.ts`
- `app/api/projects/[id]/title/route.ts`

---

## 8. 简短结论

- 这次最大的技术转折点在于：**Codex+Plan 必须对齐 Codex 原生 Chat/Agent 模式，不应回退到 host/legacy provider。**
- 最终实现方式：Codex+Plan 仍走 daemon，但设置 `sandbox: 'read-only'`，并通过 `executionMode==='plan'` 作为稳定标记来：
  - 永久禁止 Apply
  - 在 turn completed 时把 assistant 回复写入 `messages`（幂等）
  - UI 侧隐藏 Apply，同时仍可维持 sessionId（可预览）
