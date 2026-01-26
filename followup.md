# PlayMimi × PlayKit 协作需求

> 本文档用于 PlayMimi 团队与 PlayKit 团队的对齐，列出 PlayMimi MVP 开发过程中需要 PlayKit 团队支持的事项。
>
> **更新**：PlayKit 团队已回复，见 `reply_playmimi.md`。本文档已更新状态。

---

## 项目背景

**PlayMimi** 是一个 AI 原生游戏创作平台，目标是让内容创作者（文游/Roleplaying 群体）通过自然语言对话，零门槛创建基于 PlayKit SDK 的 HTML 游戏。

### 什么是 AI 原生游戏？

在游戏玩法中深度融入 AI 能力的游戏类型：
- **自由对话**：玩家可与 NPC 进行不受预设剧本限制的自然语言对话
- **动态图像生成**：根据游戏情境实时生成图像资源
- **动态规则生成**：AI 根据玩家行为和上下文动态调整游戏规则或剧情走向

### 核心流程

用户描述想做的游戏 → AI 生成代码 → 实时预览 → 对话迭代修改

### 技术栈

Next.js 15 + Vercel AI SDK 6 + PlayKit SDK (UMD)

---

## MVP 部署方案（已确认）

根据 PlayKit 团队回复，MVP 采用以下方案：

| 配置项 | 值 | 状态 |
|--------|-----|------|
| 部署域名 | `playmimi.playkit.ai` | **待 PlayKit 配置 DNS** |
| 认证方式 | 共享 PlayKit Clerk（Satellite Domain） | **待 PlayKit 配置 Clerk** |
| Game ID | MVP 统一使用的 gameId | **待 PlayKit 提供** |
| MACHINE_TOKEN | 不需要 | 已确认 |

**认证流程**：
1. 用户通过 PlayKit Clerk 登录
2. 获取 Clerk token：`useAuth().getToken()`
3. 调用 `POST /api/auth/get-player-global-token` 换取 player token
4. 存储到 `localStorage['shared_token']`
5. PlayKit SDK 自动使用此 token

---

## 待 PlayKit 团队完成的配置

### P0（阻塞 MVP 开发）

| 序号 | 配置项 | 描述 | 状态 |
|------|--------|------|------|
| 1 | **Clerk Satellite Domain** | 在 Clerk Dashboard 添加 `playmimi.playkit.ai` | 待配置 |
| 2 | **DNS 配置** | `playmimi.playkit.ai` 指向 Vercel | 待配置 |
| 3 | **MVP Game ID** | 提供 MVP 统一使用的 gameId | 待提供 |
| 4 | **Clerk Keys** | 提供 `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | 待提供 |

### P1（MVP 后可选）

| 序号 | 需求 | 描述 | MVP 处理方式 |
|------|------|------|--------------|
| 5 | **Agent Rule** | PlayKit 官方的 AI Agent 指令规则 | MVP 硬编码通用规则 |
| 6 | **可用模型列表 API** | 获取用户已配置的 AI 模型列表 | MVP 硬编码默认模型 |

---

## 已解决的问题

### SDK 文档

PlayKit 已提供公开的 SDK 文档 URL：
```
GET https://docs.playkit.ai/llms.mdx/en/javascript/vibe-coding
```

### Clerk 认证共享

已确认采用 Satellite Domain 模式，PlayMimi 使用 PlayKit 的 Clerk 实例。

---

## MVP 使用的 PlayKit API

### 获取 Player Token（已确认）

```http
POST https://playkit.ai/api/auth/get-player-global-token
Authorization: Bearer {clerkToken}
Content-Type: application/json
```

**响应**：
```json
{
  "success": true,
  "userId": "user_xxx",
  "globalToken": "player-xxx-xxx",
  "tokenName": "Global Player Token (clerk_auth)",
  "channel": "clerk_auth",
  "createdAt": "2025-01-26T12:00:00.000Z",
  "expiresAt": "2025-02-02T12:00:00.000Z"
}
```

### SDK 文档（无需认证）

```http
GET https://docs.playkit.ai/llms.mdx/en/javascript/vibe-coding
```

### Player Info

```http
GET https://playkit.ai/api/external/player-info
Authorization: Bearer {playerToken}
```

---

## 已确认的问题

| 问题 | 答案 |
|------|------|
| API 认证方式 | 使用 Clerk JWT Token 换取 player token，无需 MACHINE_TOKEN |
| Clerk 租户关系 | PlayMimi 使用 PlayKit 的 Clerk（Satellite Domain 模式） |
| 用户身份与 Game 映射 | MVP 使用统一 Game ID（选项 C） |

---

## MVP 简化决策

以下问题 MVP 阶段暂不处理，采用硬编码方案：

| 问题 | MVP 处理方式 | 后续优化 |
|------|--------------|----------|
| Agent Rule | 硬编码通用规则 | 从 API 动态获取 |
| 可用模型列表 | 硬编码默认模型 | 从 API 动态获取 |
| SDK 版本兼容 | 使用 `@latest` | 考虑版本锁定策略 |

---

## PlayMimi 的架构说明（供参考）

### Agent 上下文结构

PlayMimi 的 AI Agent 使用以下 System Prompt 结构：

```markdown
# 角色定义
你是 PlayMimi，一个 AI 游戏开发助手。你帮助用户创建基于 PlayKit SDK 的 HTML 游戏。

# PlayKit SDK 文档
{从 PlayKit API 获取的 sdkDocumentation}

# 用户配置
- Game ID: {gameId}
- Developer Token: {developerToken}
- 可用 AI 模型: {availableModels}

# PlayKit Agent Rule
{从 PlayKit API 获取的 agentRule}

# 工具使用规则
- 生成代码时必须使用 UMD 方式引入依赖
- 必须引入 PlayKit SDK
- 优先使用 AI 原生能力（NPC 对话、图像生成）
```

### AI 工具集

PlayMimi 的 AI Agent 有以下工具：

| 工具名 | 描述 |
|--------|------|
| `writeFile` | 写入/更新游戏文件 |
| `readFile` | 读取文件内容 |
| `listFiles` | 列出项目所有文件 |
| `deleteFile` | 删除文件 |
| `generateImage` | 生成图片并保存 |
| `getPlayKitConfig` | 获取 PlayKit 配置（调用上述 API） |

---

## 时间线

| 阶段 | 依赖 | 状态 |
|------|------|------|
| 技术验证 | 无 | 可开始 |
| MVP 核心开发 | Clerk 配置 + DNS + Game ID | 等待 PlayKit |
| 联调测试 | API 可用 | 待定 |

---

## 联系方式

如有问题，请联系：

- PlayMimi 负责人：[填写]
- 技术对接人：[填写]

---

## 附录：PlayMimi 完整技术方案

详见 `plan.md`
