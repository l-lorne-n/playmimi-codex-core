# PlayMimi × PlayKit 协作需求

> 本文档用于 PlayMimi 团队与 PlayKit 团队的对齐，列出 PlayMimi MVP 开发过程中需要 PlayKit 团队支持的事项。

---

## 项目背景

**PlayMimi** 是一个 AI 原生游戏创作平台，目标是让内容创作者（文游/Roleplaying 群体）通过自然语言对话，零门槛创建基于 PlayKit SDK 的 HTML 游戏。

核心流程：用户描述想做的游戏 → AI 生成代码 → 实时预览 → 对话迭代修改

**技术栈**：Next.js 15 + Vercel AI SDK 6 + PlayKit SDK (UMD)

---

## 需要 PlayKit 团队提供的内容

### P0（阻塞项，影响 MVP 开发）

| 序号 | 需求 | 描述 | 期望交付形式 |
|------|------|------|--------------|
| 1 | **PlayKit Config API** | 提供一个 API 端点，返回用户 gameId 对应的配置信息 | REST API |
| 2 | **可用模型列表** | 通过 API 获取用户已配置的 AI 模型列表（模型 ID、类型） | 包含在 Config API 中 |
| 3 | **Agent Rule** | PlayKit 官方的 AI Agent 指令规则，用于注入到 PlayMimi 的 System Prompt 中 | Markdown 文本 或 API 返回 |

### P1（重要，但不阻塞 MVP 核心流程）

| 序号 | 需求 | 描述 | 期望交付形式 |
|------|------|------|--------------|
| 4 | **SDK 文档摘要** | 适合注入 AI System Prompt 的 PlayKit SDK 精简文档 | Markdown 文本（~2000 tokens 以内） |
| 5 | **Clerk 认证共享方案** | 确认 PlayMimi 和 PlayKit 是否可共享 Clerk 认证状态 | 技术方案文档 |

---

## PlayKit Config API 期望格式

```typescript
// 请求
// GET https://api.playkit.ai/v1/games/{gameId}/config
// Headers: Authorization: Bearer {clerkToken 或 apiKey}

// 响应
interface PlayKitConfigResponse {
  gameId: string;
  gameName: string;
  
  // 可用的 AI 模型列表
  availableModels: {
    modelId: string;      // e.g., "gpt-4o", "gemini-2.5-flash"
    modelType: 'text' | 'image' | '3d' | 'transcription';
    displayName: string;
  }[];
  
  // Agent Rule（注入到 PlayMimi 的 System Prompt）
  agentRule: string;
  
  // SDK 文档摘要（注入到 PlayMimi 的 System Prompt）
  sdkDocumentation: string;
  
  // 开发者 Token（仅开发环境返回，可选）
  developerToken?: string;
}
```

**使用场景**：

PlayMimi 在用户开始创建游戏时调用此 API，获取配置信息后：
1. 将 `availableModels` 展示给用户（或自动选择）
2. 将 `agentRule` 和 `sdkDocumentation` 注入到 AI 的 System Prompt 中
3. 在生成的代码中使用 `gameId` 和 `developerToken` 初始化 PlayKit SDK

---

## 需要确认的问题

### 1. API 认证方式

PlayMimi 服务端调用 PlayKit API 时，应该使用什么认证方式？

- **选项 A**：使用用户的 Clerk JWT Token（PlayMimi 和 PlayKit 共享 Clerk 应用）
- **选项 B**：使用 PlayMimi 专用的 API Key（PlayKit 为 PlayMimi 分配）
- **选项 C**：其他方案

### 2. Clerk 租户关系

- PlayMimi 是否应该使用 PlayKit 的 Clerk 应用？
- 还是 PlayMimi 有独立的 Clerk 应用，通过某种方式关联用户身份？

**背景**：PlayMimi 用户创建的游戏需要关联到 PlayKit 的 Game，涉及用户身份映射。

### 3. 用户身份与 Game 映射

用户在 PlayMimi 创建的游戏，如何关联到 PlayKit 的 Game？

- **选项 A**：每个 PlayMimi 项目对应一个独立的 PlayKit Game
- **选项 B**：每个用户有一个默认的 PlayKit Game，所有项目共用
- **选项 C**：PlayMimi 有一个统一的 PlayKit Game，所有用户共用

### 4. Agent Rule 更新机制

- Agent Rule 是静态的还是会动态更新？
- 如果会更新，PlayMimi 应该如何感知？（每次请求都获取 vs 定期刷新 vs Webhook 通知）

### 5. SDK 版本兼容

PlayMimi 生成的代码使用 `playkit-sdk@latest`：

```html
<script src="https://unpkg.com/playkit-sdk@latest/dist/playkit-sdk.umd.js"></script>
```

- 如果 SDK 有 Breaking Change，如何处理已创建的游戏？
- 是否建议锁定到特定版本（如 `playkit-sdk@1.2.3`）？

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

| 阶段 | 时间 | 依赖 |
|------|------|------|
| 技术验证 | 本周 | 无 |
| MVP 核心开发 | 待定 | 需要 P0 项完成 |
| 联调测试 | 待定 | 需要 API 可用 |

---

## 联系方式

如有问题，请联系：

- PlayMimi 负责人：[填写]
- 技术对接人：[填写]

---

## 附录：PlayMimi 完整技术方案

详见 `plan.md`
