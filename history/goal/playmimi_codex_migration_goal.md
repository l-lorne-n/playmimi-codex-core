# playmimi Codex 迁移总目标

## 总体目标

把当前 `playmimi` 里基于 `chat-workflow.ts` 的自研 agent 执行路径，逐步替换为基于 **Codex + Upstash Box** 的新执行内核，同时尽量保留现有产品形态、项目结构、版本体系、PlayKit/Pixi 生成风格与前端使用体验。

---

## 核心目标

### 1. 保留 `playmimi` 产品外壳
不推翻现有：

- Next.js 页面结构
- 项目页 / 首页 / 设置页
- Sandpack 预览
- 项目版本管理
- 现有 PlayKit/Pixi 模板风格

也就是说，用户仍然主要在现在这套 `playmimi` UI 里使用产品，而不是跳去另一个独立系统。

### 2. 用 Codex 替换执行内核
把原本主要依赖：

- `app/api/chat/route.ts`
- `lib/agent/chat-workflow.ts`

的自研 agent 路径，逐步替换为：

- Codex 会话/turn 体系
- Upstash Box 工作区
- skill 驱动的生成风格约束
- 显式 apply/checkpoint 边界

### 3. 让 Box 成为“工作副本”，不是最终版本真相源
迁移后应保持：

- **Box**：工作区、session、中间态、可试错版本
- **playmimi 持久项目版本**：正式版本、预览稳定源、发布基础

即：

> Box 可以有自己的 working versions，但只有显式 Apply/Commit 后，结果才进入 `projects/{projectId}/v{version}` 这套持久版本体系。

### 4. 保留 `playmimi` 现有生成特色
将当前 `playmimi` 中体现产品风格的部分迁移为 skills / instruction package，而不是简单丢掉：

- 游戏设计
- 架构规划
- 美术风格
- 角色设计
- Prompt engineering
- PlayKit 约定
- Pixi / Three / React 模板约定
- `.mimo/*` 项目内文档产物约定

### 5. 图片能力留在 Box 外
图片生成不进入 Box 内执行层，而是走 host-side 能力：

- 预览图生成
- 用户确认
- 持久化到项目资产

这样可以避免：

- provider key 进入 Box
- 图片资产绕远路
- agent 执行层职责过重

### 6. Codex 路径与 PlayKit 执行计费解耦
迁移后需要做到：

- legacy 路径仍可保留现有 PlayKit balance/cooldown 逻辑
- codex 路径不再依赖 PlayKit 执行计费 gate

但同时尽量保留 PlayKit 运行时约定本身（例如 `playkit-sdk`、`playkitGameId` 等）。

### 7. 前端必须同步演进
凡是新增功能涉及用户交互，都必须同步补前端，而不是只做后端：

- 引擎切换
- Codex 状态
- Apply/Commit
- provider 状态
- 后续的图片 preview/confirm
- 后续的真实 Codex turn 状态

---

## 阶段性目标

### Phase 1（当前阶段）
先做出一个可运行的 Codex phase-1 路径：

- legacy / codex 双引擎并存
- ai session / turn / checkpoint / event 持久化
- Codex entitlement/provider scaffold
- Upstash Box sandbox foundation
- in-repo `playmimi_skills`
- 伪流式
- Apply 边界
- 前端可切换 / 可看到 Codex 状态

### Phase 2
补齐“真正可用”的核心能力：

- 真实 OAuth / host-token service
- 真实 Codex daemon / app-server bootstrap
- 真实 Box workspace 执行
- 真正把 Box 变更 promote 回 durable project version
- 图片聊天闭环
- 更完整的 UX

### Phase 3
做真正的稳定化与验收：

- PlayKit/Pixi 模板联调
- 真正双向流式/更接近真实 token stream
- rollback / cancel / error recovery
- multi-session / multi-tab 行为
- 生产级 rollout 与回归测试

---

## 目标完成时应达到的状态

当迁移真正完成时，应达到：

1. 用户仍然在 `playmimi` 原有产品界面中工作
2. Codex 成为主要执行内核
3. Box 成为工作副本环境
4. 持久版本仍由 `playmimi` 项目版本体系管理
5. `playmimi` 的生成风格、PlayKit/Pixi 特色没有丢
6. 图片能力、技能体系、会话体系、执行路径都可持续维护
7. legacy 可以逐步退场，而不是一次性硬切换导致全盘不稳

---

## 一句话总结

> 这个迁移的真正目标，不是“把模型换成 Codex”这么简单，而是：**在保留 `playmimi` 产品体验和游戏生成特色的前提下，用 Codex + Upstash Box 重建它的执行内核，并建立起清晰的工作区、技能、版本、图片和前端交互边界。**
