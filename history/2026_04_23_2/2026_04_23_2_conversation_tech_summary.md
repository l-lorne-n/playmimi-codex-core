# 2026-04-23（续）对话记录整理：Codex Plan/Build 切换、sandboxPolicy 协议对齐、Preview 触发治理

> 位置：`playmimi/history/2026_04_23_2/`
>
> 范围：本次续集聚焦“Plan→Build 仍只读”的根因定位与修复，以及 Plan 模式下 Preview 面板不应被拉起的体验治理。

---

## 1. 背景与问题陈述

项目已有 **Plan / Build** 两种执行模式：

- **Plan**：chat-only / read-only（不应产生可 apply 的 workspace 改动；Apply 永久禁止；但 assistant 回复需要落库到 `messages`）。
- **Build**：危险写入（workspace 可写，产生可 promotable checkpoint，用户可点击 Apply 将 workspace 的可提升文件提交到 durable version）。

### 1.1 关键异常（用户复现）

- 复现：**先 Plan 模式聊一轮 → 切到 Build 模式让其做东西**，Codex 仍提示“工作区只读/无法写入”。
- 对照：**一上来就 Build** 则正常可写。

结论：**UI 的 executionMode 切换是成功的，但 Codex runtime 的权限策略没有在同一会话 thread 内正确升级。**

---

## 2. 根因定位与技术判断（核心决策点）

### 2.1 关键技术判断：threadId 与权限策略应解耦

依据 Codex app-server 协议（以及你提供的官方摘录/论证）：

- `threadId` 是会话身份（上下文/rollout 连续性）。
- sandbox 权限是 turn 级配置，协议允许在 `turn/start` 覆盖，并能影响后续 turn 的默认值。

因此：**Plan→Build 不应以“换 threadId / 重开会话”作为默认解法**，否则会引入上下文断裂。

### 2.2 真实根因：turn/start 字段与协议不一致

我们在集成中：

- `thread/start` 使用 `sandbox: 'read-only' | 'workspace-write' | 'danger-full-access'`（字符串）。
- 但 **`turn/start` 的协议字段应为 `sandboxPolicy`（对象，type 枚举）**，而不是简单 `sandbox: string`。

症状吻合：

- 若首次 `thread/start` 是只读（Plan），后续 `turn/start` 没有正确发出“升级权限”的协议字段，runtime 会继续保持只读。
- 直接 Build 没问题：因为初始 thread/start 就是危险权限。

---

## 3. 解决方案（已执行的改动摘要）

### 3.1 修复 1（优先）：保持 threadId 不变，修正 `turn/start` 的协议字段

**目标**：Plan→Build 时仍复用同一 threadId，通过 `turn/start` 覆盖 sandbox policy 完成权限升级。

实现要点（按你给出的最终实现说明）：

- 文件：`lib/ai-sessions/app-server-stdio.ts`
- 在 `createTurnStartMessage` 中：
  - 将原先的 `sandbox: <string>` 替换为：
    - `sandboxPolicy: { type: toSandboxPolicyType(sandbox) }`
  - 映射关系：
    - `read-only` → `readOnly`
    - `workspace-write` → `workspaceWrite`
    - `danger-full-access` → `dangerFullAccess`
  - **不能同时发送** `permissionProfile`（协议互斥）。
- `createThreadStartMessage` 仍保持使用 `sandbox: <string>`（协议中 thread/start 与 turn/start 字段不同）。

代码现状（仓库真值已核对）：

- `createThreadStartMessage`：`params.sandbox = <string>`
- `createTurnStartMessage`：`params.sandboxPolicy = { type: 'readOnly' | 'workspaceWrite' | 'dangerFullAccess' }`

> 这一步的设计目标：**不换 threadId、不丢上下文，同时保证 build turn 真正得到危险权限。**

### 3.2 修复 2：Plan 模式不应触发 Preview 拉起（体验治理）

问题：

- Plan 模式 turn 被 accepted 后，项目页右侧 preview 会尝试渲染/拉取 preview session，出现 preview 提示框（甚至 `Preview unreachable`），影响“Plan=只聊天”的体验。

根因定位（按最终定位结论）：

1) `app/project/[id]/page.tsx` 的 `handleCodexTurnAccepted` 之前会无条件 `setPreviewSessionId(turn.sessionId)`。
   - 第一次 plan turn 时 `previewSessionId: null → sessionId`，触发 `GamePreview` 的 preview fetch。
2) `loadProject` 恢复逻辑也会把 plan-only 的 sessionId 塞回 `previewSessionId`，导致 preview 继续被拉起。

修复策略（最小改动 + 语义清晰）：

- **只有 build 模式才设置 previewSessionId**；plan 模式保持原值。
- 引入 gating：`codexHasBuild`（客户端 state） + `hasBuildTurn`（服务端返回）。
- 当 `chatEngine==='codex' && codexHasBuild===false`：
  - preview 栏完全不渲染，不发任何 `/preview` 请求。

改动点（仓库真值已核对）：

#### 服务端：`app/api/projects/[id]/route.ts`
- 计算 `previewSessionHasBuildTurn`：检查 preview session 下是否存在 `resultPayload.executionMode === 'build'` 的 turn。
- `codexPreviewSession` 返回新增字段：`hasBuildTurn`。

#### 客户端：`app/project/[id]/page.tsx`
- 新增 state：`codexHasBuild`。
- `handleCodexTurnAccepted`：仅 `executionMode==='build'` 分支设置 `previewSessionId` + `setCodexHasBuild(true)`。
- `loadProject` 恢复：仅当服务端返回 `hasBuildTurn` 为 true 才恢复 `codexHasBuild=true`；否则保持为 false 并清掉 preview。
- 引入 `codexPreviewEligible = chatEngine !== 'codex' || codexHasBuild`：
  - 串入 `shouldRenderDesktopPreview / shouldRenderMobilePreview` 等渲染条件。

最终行为（按最终验收表述）：

| 场景 | 预期行为 |
|---|---|
| 新 session，只发 plan | `codexHasBuild=false` → preview 栏完全不渲染，不发任何 `/preview` 请求 |
| 首次切 build | build accepted → `codexHasBuild=true` + `previewSessionId` 设置 → preview 开始渲染 |
| Build 后切回 plan | plan 分支不改 `previewSessionId` / `codexHasBuild` → preview 保持上一次 build 结果，不新拉取 |
| 刷新页面恢复 | 服务端 `hasBuildTurn` 决定是否恢复 `codexHasBuild`；plan-only session 刷新后仍无 preview |

---

## 4. 今日关键“技术要点选择”

1) **Plan/Build 的核心语义必须由后端强制执行**
   - Plan：read-only + Apply 409
   - Build：danger/full access + Apply 可用

2) **Plan→Build 不应通过换 threadId 解决（默认路径）**
   - threadId = 上下文身份
   - sandboxPolicy = turn 级权限配置
   - 修复应对齐协议：在 `turn/start` 使用 `sandboxPolicy`。

3) **UI 体验：Plan 不应拉起 Preview**
   - preview 面板应表达“可执行/可 apply”的 workspace 语义；Plan 只聊天。
   - 通过 `hasBuildTurn/codexHasBuild` 做端到端 gating。

---

## 5. 验收建议（最小集）

### 5.1 Plan→Build 权限升级
1) `/project/<id>?engine=codex&mode=plan`
2) 发一条 Plan 消息（仅建议，不改文件）
3) 切到 Build，发一条明确要求改文件/产出变更的消息
4) 预期：
   - Codex 不再提示“workspace 仍只读”
   - 产生可 apply 的 turn（UI Apply 可用且不被 409 拒绝，前提是存在 promotable checkpoint）

### 5.2 Preview gating
1) 新 session 只发 plan：右侧 preview 栏不出现，且无 `/preview` 请求
2) 发生一次 build：preview 出现并正常渲染
3) build 后切 plan：preview 保持（不刷新、不新拉取）
4) 刷新页面：
   - plan-only session 仍无 preview
   - 有 build turn 的 session 恢复 preview

---

## 6. 关键文件清单（本次续集）

- 协议字段修复（权限升级不丢上下文）：
  - `lib/ai-sessions/app-server-stdio.ts`
  - `lib/ai-sessions/service.ts`（仍负责 plan/build → sandbox 字符串映射，供 turn 级 override 使用）

- Preview gating（Plan 不拉起 preview）：
  - `app/api/projects/[id]/route.ts`（返回 `hasBuildTurn`）
  - `app/project/[id]/page.tsx`（`codexHasBuild` gating + 仅 build 设置 `previewSessionId`）

---

## 7. 备注：next-env.d.ts 的变更

`next-env.d.ts` 是 Next.js 自动维护的文件（文件内也写了 “should not be edited”）。
你截图里看到的 `./.next/dev/types/routes.d.ts` ↔ `./.next/types/routes.d.ts` 的切换，通常来自 Next 在 dev/build 阶段生成 route types 时的差异，属于**工具生成的变更**，不是业务逻辑改动。
