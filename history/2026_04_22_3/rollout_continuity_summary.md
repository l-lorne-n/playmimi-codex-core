# 2026-04-22（Part 3）Codex 多轮上下文：同 rollout 连续性（create/edit 不再分叉）

> 位置：`playmimi/history/2026_04_22_3/rollout_continuity_summary.md`

## 背景与问题
在 `?engine=codex` 模式下，虽然已经支持多轮修改，但实际会出现：

- **第一次创建游戏**的 rollout / 线程上下文
- 与**后续修改**的 rollout / 线程上下文

不是同一个，导致 Codex 的上下文很容易丢失（用户感知为“重新开了一轮新的 rollout”）。

参考项目 `L:\game_edit_lorne` 在 26_4_16 的修复结论（见：`L:\game_edit_lorne\history\26_4_16\game_edit_codex_box_history.md`）：

> 用户关心的稳定身份应是 **our aiSession（rollout identity）**；thread 可以断，但默认应留在同一个 rollout 下做 resume / rebuild。

## 根因（playmimi）
`/api/chat` 在 Codex adapter 里复用 session 的条件包含：

- `session.baseVersion === project.currentVersion`

但 Apply 会推进 durable 版本：

- `projects.currentVersion` 在 Apply 成功后增加

同时 session 的 `baseVersion` **没有跟随 rebase**，导致下一轮 Codex 请求会因为 baseVersion 不匹配而 **新建 aiSession**，进而触发新的 Codex thread/rollout。

另外，在 Apply 过程中 session 会短暂进入 `checkpointing`，旧逻辑会在 session selection 时排除 `checkpointing`，也会触发误创建新 session。

## 修复策略（本次落地）
本次修复的目标是：**同一 project 的 Codex 多轮修改（包括 Apply 后）默认复用同一个 aiSession**，避免不必要的 rollout 分叉。

### 1) Apply 后 rebase session.baseVersion
在 `applyCheckpointForTurn` 成功路径里（包含 applied/no-op）：

- 将 `ai_sessions.baseVersion` 更新为 Apply 后的 durable `project.currentVersion`

这样下一轮 `/api/chat`（Codex）仍可复用同一个 session。

### 2) Apply 窗口不 fork：允许选中 checkpointing session，但拒绝新 turn
为了避免 Apply 期间误创建新 session：

- session 选择逻辑不再排除 `checkpointing`
- 但当 session `status !== ready` 时，直接返回 HTTP 409：`codex_session_not_ready`

即：**不 fork、新请求稍后重试**。

### 3) 前端显式传 `codexSessionId`
为避免“同项目多 session 时后端猜错 active session”的问题：

- Codex 请求体支持 `codexSessionId`
- Project 页在 Codex 模式下会把已知的 `previewSessionId` 透传给 `ChatWindow`，并在每次 Codex 提交时带上 `codexSessionId`

这样后端可以明确复用用户正在看的那条 rollout。

## 非目标（明确不做）
本次不实现任何“强制切换/重置 rollout”触发器或 UI：

- restore 旧版本后强制新 rollout
- legacy/codex engine 切换强制新 rollout
- disconnect/reconnect 强制新 rollout
- 用户手动 Reset 按钮

这些将作为后续扩展能力单独设计。

## 相关代码改动点（路径）
- API 入口：`app/api/chat/route.ts`（解析 `codexSessionId` 并透传给 adapter）
- Codex adapter：`lib/chat-engine.ts`（优先使用 pinned sessionId；session not ready 返回 409；增加诊断日志）
- Session 复用 predicate：`lib/ai-sessions/service.ts`（允许选中 checkpointing；Apply 后 rebase baseVersion）
- 前端透传：`components/ChatWindow.tsx` + `app/project/[id]/page.tsx`
- 回归测试：`tests/preview/box-preview.smoke.spec.ts`（Apply 后发起 pinned session 的 `/api/chat` 验证不 fork）

## 结果预期
- create → Apply → modify：不再因为 durable 版本推进或 checkpointing 窗口而自动分叉新的 aiSession/rollout。
- 刷新后仍能继续使用同一个 aiSession（依赖既有的 `codexPreviewSession` 恢复 + 新增的 `codexSessionId` 透传）。
