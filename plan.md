# PlayMimi MVP 产品计划（技术评审后更新版）

## 产品定位

**一句话描述**：让内容创作者通过对话，零门槛创建 AI 原生游戏

### 什么是 AI 原生游戏？

**AI 原生游戏**：在游戏玩法中深度融入 AI 能力的游戏类型，包括但不限于：

- **自由对话**：玩家可与 NPC 进行不受预设剧本限制的自然语言对话
- **动态图像生成**：根据游戏情境实时生成图像资源
- **动态规则生成**：AI 根据玩家行为和上下文动态调整游戏规则或剧情走向

与传统游戏的区别：传统游戏的内容是预先编写的，AI 原生游戏的内容是实时生成的。

### 目标用户

**核心用户**：文游/Roleplaying 游戏创作者 + 有创意的内容创作者

这是同一群人的不同表述——他们：
- 有故事/创意，想变成可交互的游戏
- 想让 NPC 能智能对话，但不知道怎么接 AI
- 熟悉文字创作，但不熟悉编程

### 核心痛点

1. "我有故事/创意，但不知道怎么变成可交互的游戏"
2. "我想让 NPC 能智能对话，但不知道怎么接入 AI"
3. "现有工具（V0、Bolt）生成的是网页应用，不是游戏"

### 核心价值

- 零安装、零配置、纯浏览器体验
- 对话式创作，像和设计师聊天一样
- 基于 PlayKit SDK，天然支持 AI 原生玩法（NPC 对话、图像生成等）

### 用户产出物

- **创作阶段**：在 PlayMimi 编辑器中实时预览
- **发布后**（MVP 暂不实现）：
  - 托管链接：`playmimi.com/play/{projectId}`
  - 导出 HTML：下载完整游戏文件，可自行部署

---

## 竞品分析

| 产品 | 定位 | 优势 | 劣势 | PlayMimi 差异化 |
|------|------|------|------|----------------|
| V0 | 生成 React 组件/网页 | 生态成熟、质量高 | 面向开发者，不针对游戏 | 专注游戏 + PlayKit SDK |
| Bolt.new | 全栈应用生成 | 功能强大 | 复杂度高，非游戏场景 | 游戏专用 + AI 原生能力 |
| Replit Agent | 代码生成 + 部署 | 完整开发环境 | 需要编程知识 | 零代码、对话驱动 |
| Rosebud | AI 游戏生成 | 专注游戏 | 偏向 2D 像素游戏 | AI 原生玩法、文游场景 |

**PlayMimi 的独特价值**：
1. **专注 AI 原生游戏**：不是"能做游戏"，而是"专门做 AI 驱动的游戏"
2. **PlayKit SDK 集成**：内置 NPC 对话、图像生成等 AI 能力，无需额外配置
3. **文游/RP 场景优化**：针对故事驱动、对话驱动的游戏类型优化

---

## 认证与部署

### MVP 阶段：共享 PlayKit 域名

**部署域名**：`playmimi.playkit.ai`

**认证方案**：共享 PlayKit 的 Clerk 认证（Satellite Domain 模式）

```mermaid
sequenceDiagram
    participant User
    participant PlayMimi as PlayMimi<br/>playmimi.playkit.ai
    participant PlayKit as PlayKit API

    User->>PlayMimi: 访问
    PlayMimi->>PlayMimi: Clerk 登录（PlayKit Clerk）
    PlayMimi->>PlayKit: POST /api/auth/get-player-global-token<br/>Authorization: Bearer {clerkToken}
    PlayKit-->>PlayMimi: { globalToken, userId }
    PlayMimi->>PlayMimi: localStorage shared_token = globalToken
    Note over PlayMimi: SDK 自动使用 shared_token
```

**优势**：
- 无需配置独立 Clerk
- 无需 MACHINE_TOKEN
- 可纯前端调用 PlayKit API
- 与 `space.playkit.ai` 实现方式相同

**PlayKit 侧需配置**：
| 配置项 | 说明 | 状态 |
|--------|------|------|
| Clerk Satellite Domain | 在 Clerk Dashboard 添加 `playmimi.playkit.ai` | 待配置 |
| DNS 配置 | 指向 PlayMimi 服务（Vercel） | 待配置 |
| Game ID | MVP 统一使用的 gameId | 待提供 |

**环境变量（MVP）**：
```bash
# Clerk（使用 PlayKit 的 keys）
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_xxx  # PlayKit 提供

# PlayKit
NEXT_PUBLIC_PLAYKIT_GAME_ID=xxx           # PlayKit 提供
```

**核心实现代码**：

```typescript
// lib/playkit/auth.ts
const PLAYKIT_API = 'https://playkit.ai';

export async function fetchPlayerToken(clerkToken: string): Promise<string> {
  const response = await fetch(`${PLAYKIT_API}/api/auth/get-player-global-token`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${clerkToken}`,
      'Content-Type': 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to get player token: ${response.status}`);
  }

  const data = await response.json();
  return data.globalToken;
}

export async function fetchAndStorePlayerToken(clerkToken: string): Promise<void> {
  const playerToken = await fetchPlayerToken(clerkToken);
  localStorage.setItem('shared_token', playerToken);
}
```

```tsx
// components/PlayKitAuthProvider.tsx
'use client';
import { useEffect } from 'react';
import { useAuth } from '@clerk/nextjs';
import { fetchAndStorePlayerToken } from '@/lib/playkit/auth';

export function PlayKitAuthProvider({ children }: { children: React.ReactNode }) {
  const { isSignedIn, getToken } = useAuth();

  useEffect(() => {
    async function initToken() {
      if (!isSignedIn) {
        localStorage.removeItem('shared_token');
        return;
      }
      if (localStorage.getItem('shared_token')) return;

      const clerkToken = await getToken();
      if (clerkToken) {
        await fetchAndStorePlayerToken(clerkToken);
      }
    }
    initToken();
  }, [isSignedIn, getToken]);

  return <>{children}</>;
}
```

---

### 后续阶段：独立域名（可选）

如需迁移到独立域名（如 `playmimi.com`），需要：

1. **配置独立 Clerk**
   - 创建新的 Clerk Application
   - 配置 OAuth、邮箱登录等

2. **申请 MACHINE_TOKEN**
   - 用于服务端调用 PlayKit API
   - 无法再使用 Clerk token 直接换取 player token

3. **迁移成本**
   - 前端：更换 Clerk keys
   - 后端：新增 `/api/playkit/auth` 代理 API
   - 用户：需要重新登录

**建议**：MVP 验证成功后，根据用户规模和运营需求再决定是否迁移。

---

## 技术架构

```mermaid
graph TB
    subgraph frontend [前端]
        HomePage[首页: 输入框 + 项目列表]
        EditorPage[编辑器页]
        ChatWindow[AI Elements 对话窗口]
        Preview[Sandpack 游戏预览]
        Console[Sandpack 控制台]
    end
    
    subgraph backend [后端 API]
        ChatAPI["/api/chat"]
        ProjectsAPI["/api/projects"]
    end
    
    subgraph agent [AI Agent]
        StreamText[streamText + stopWhen]
        Tools[Agent 工具集 x5]
        SystemPrompt[System Prompt - 硬编码]
    end
    
    subgraph storage [存储]
        PostgreSQL[(PostgreSQL)]
        VercelBlob[(Vercel Blob)]
    end
    
    subgraph external [外部服务]
        PlayKitAuth[PlayKit Auth API]
        PlayKitSDK[PlayKit SDK - CDN]
    end
    
    EditorPage --> ChatWindow
    EditorPage --> Preview
    EditorPage --> Console
    
    ChatWindow --> ChatAPI
    ChatAPI --> StreamText
    StreamText --> Tools
    Tools --> VercelBlob
    
    Preview --> VercelBlob
    Preview -.->|加载| PlayKitSDK
    
    frontend -.->|登录后获取 token| PlayKitAuth
```

---

## 技术决策汇总

| 决策项 | 选择 | 备注 |
|--------|------|------|
| UI 框架 | Next.js 15 + React 19 + Tailwind 4 | 用户已初始化 |
| 聊天组件 | AI Elements | Vercel 官方组件库 |
| AI SDK | Vercel AI SDK 6 | streamText + tool |
| 认证 | PlayKit Clerk（Satellite Domain） | MVP 共享，后续可独立 |
| 数据库 | Drizzle + Neon PostgreSQL | 类型安全，serverless 优化 |
| 文件存储 | Vercel Blob | 游戏代码托管 |
| 游戏预览 | Sandpack | CodeSandbox 开源组件，内置 console |
| 图像生成 | google/gemini-2.5-flash-image via AI Gateway | 不用 generateImage |
| 部署域名 | `playmimi.playkit.ai` | MVP 使用 PlayKit 子域名 |
| Workflow DevKit | **使用** | 实现可恢复流、断线重连、工具自动重试 |

---

## Blob 存储结构

```
/projects/
  /{projectId}/
    /v{version}/
      index.html        # 主入口文件
      style.css         # 样式文件（可选）
      script.js         # 脚本文件（可选）
      /assets/          # 资源文件夹
        background.png
        sprite.png
        sound.mp3
```

**版本管理策略**：

- 每轮对话结束时，如果有文件变更 → 创建新版本
- 新版本 = 完整快照（所有文件复制到新文件夹）
- 代码限制：只允许 UMD/CDN 导入（serverless 无构建步骤）

**后续优化方向（非 MVP）**：

MVP 使用完整快照方案，简单但有成本风险。后续可迁移到**内容寻址存储**：

```
/blobs/{contentHash}/content    # 按内容哈希存储，相同文件只存一份
/projects/{projectId}/v{n}/manifest.json  # 文件路径 → hash 映射
```

优点：相同资源文件（图片、音效）不重复存储，节省 50%-90% 空间。

---

## Agent 工具集

| 工具名 | 描述 | 参数 |
|--------|------|------|
| `writeFile` | 写入/更新文件 | `path: string`, `content: string` |
| `readFile` | 读取文件内容 | `path: string`, `version?: number` |
| `listFiles` | 列出项目所有文件 | `version?: number` |
| `deleteFile` | 删除文件 | `path: string` |
| `generateImage` | 生成图片并保存到 assets | `prompt: string`, `filename: string`, `size?: string` |

**文件操作范围**：可读取任何版本，只能写入当前版本

**MVP 简化**：移除 `getPlayKitConfig` 工具，Agent Rule 和可用模型列表直接硬编码到 System Prompt 中。

---

## Agent 上下文工程

```mermaid
flowchart TB
    subgraph systemPrompt [System Prompt 构成]
        A[1. 角色定义: PlayMimi 游戏开发助手]
        B[2. PlayKit SDK 文档摘要 - 硬编码]
        C[3. PlayKit 配置: gameId + 可用模型 - 硬编码]
        D[4. PlayKit Agent Rule - 硬编码]
        E[5. 当前项目上下文: 文件列表 + 版本号]
    end
    
    A --> Final[最终 System Prompt]
    B --> Final
    C --> Final
    D --> Final
    E --> Final
```

**System Prompt 结构**：

```markdown
# 角色定义
你是 PlayMimi，一个 AI 游戏开发助手。你帮助用户创建基于 PlayKit SDK 的 HTML 游戏。

# PlayKit SDK 文档（MVP: 硬编码，后续可从 API 获取）
{HARDCODED_PLAYKIT_DOCUMENTATION}

# PlayKit 配置（MVP: 硬编码）
- Game ID: {HARDCODED_GAME_ID}
- 可用 AI 模型: text (gpt-4o, gemini-2.5-flash), image (gemini-2.5-flash-image)

# PlayKit Agent Rule（MVP: 硬编码）
{HARDCODED_AGENT_RULE}

# 当前项目
- 版本: v{currentVersion}
- 文件列表: {fileList}

# 工具使用规则
- 生成代码时必须使用 UMD 方式引入依赖
- 必须引入 PlayKit SDK: <script src="https://unpkg.com/playkit-sdk@latest/dist/playkit-sdk.umd.js"></script>
- SDK 初始化时无需传入 token，会自动使用 localStorage['shared_token']
- 优先使用 AI 原生能力（NPC 对话、图像生成）
```

**MVP 硬编码内容来源**：
- SDK 文档：从 `https://docs.playkit.ai/llms.mdx/en/javascript/vibe-coding` 获取后存为常量
- Agent Rule：待 PlayKit 团队提供，或使用通用规则
- Game ID：待 PlayKit 团队提供

**生成的游戏代码模板**：

```html
<script src="https://unpkg.com/playkit-sdk@latest/dist/playkit-sdk.umd.js"></script>
<script>
  const sdk = new PlayKitSDK.PlayKitSDK({
    gameId: 'mvp-game-id',  // PlayKit 提供的统一 gameId
  });

  await sdk.initialize();
  // SDK 自动使用 localStorage['shared_token']
</script>
```

---

## 预览与控制台

### 预览同步机制

```mermaid
sequenceDiagram
    participant User
    participant ChatWindow
    participant API as /api/chat
    participant Agent
    participant Blob
    participant Preview as iframe
    
    User->>ChatWindow: 发送消息
    ChatWindow->>API: POST /api/chat
    API->>Agent: streamText
    Agent->>Agent: 调用 writeFile 工具
    Agent->>Blob: 写入文件
    Agent-->>API: 工具调用完成信号
    API-->>ChatWindow: 流式推送 tool-result
    ChatWindow->>Preview: 刷新 iframe src
    Preview->>Blob: 加载新版本
```

### 控制台实现（Sandpack 内置）

使用 Sandpack 的内置 console 功能，无需手动注入脚本：

```tsx
import { 
  SandpackProvider, 
  SandpackPreview, 
  SandpackConsole 
} from "@codesandbox/sandpack-react";

function GamePreview({ files }: { files: Record<string, string> }) {
  return (
    <SandpackProvider
      template="static"
      files={{
        "/index.html": { code: files.html, active: true },
        "/style.css": { code: files.css },
        "/script.js": { code: files.js },
      }}
      options={{
        externalResources: [
          "https://unpkg.com/playkit-sdk@latest/dist/playkit-sdk.umd.js"
        ]
      }}
    >
      <div className="flex flex-col h-full">
        {/* 游戏预览区 */}
        <div className="flex-1">
          <SandpackPreview showNavigator={false} />
        </div>
        
        {/* 控制台面板 */}
        <div className="h-48 border-t">
          <SandpackConsole />
        </div>
      </div>
    </SandpackProvider>
  );
}
```

**Sandpack 内置功能**：
- Console 输出自动捕获
- 错误堆栈显示
- 热重载（静态模式下需验证）
- 外部资源加载（PlayKit SDK via `externalResources`）

---

## 数据模型

```typescript
// projects 表
interface Project {
  id: string;              // UUID
  userId: string;          // Clerk 用户 ID
  title: string;           // 项目标题
  currentVersion: number;  // 当前版本号
  playkitGameId: string;   // PlayKit Game ID
  createdAt: Date;
  updatedAt: Date;
}

// messages 表（独立表，支持分页和查询）
interface Message {
  id: string;              // UUID
  projectId: string;       // 外键关联 Project
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: ToolCall[];  // JSON 字段
  versionCreated?: number; // 此消息触发创建的版本号（如果有）
  createdAt: Date;
}

// ToolCall 类型（存储在 toolCalls JSON 字段中）
interface ToolCall {
  id: string;
  toolName: string;
  input: Record<string, unknown>;
  output?: unknown;
}
```

**存储分工**：

- PostgreSQL: 项目元数据 + 对话历史（独立 messages 表）
- Vercel Blob: 游戏代码文件（按版本快照存储）

**设计理由**：
- 独立 messages 表支持分页加载、历史查询
- 避免单个 JSON 字段膨胀到 MB 级别
- 便于后续分析用户行为

---

## 用户体验设计

### 动效原则

1. **页面过渡**：使用 Framer Motion 实现平滑的页面切换和元素出现动画
2. **微交互**：按钮 hover/press 状态、卡片悬浮效果
3. **加载状态**：骨架屏 + shimmer 效果，避免白屏
4. **消息流式**：打字机效果 + 渐入动画

### 乐观更新策略

| 操作 | 乐观更新方式 | 回滚策略 |
|------|--------------|----------|
| 创建项目 | 立即跳转，后台创建 | 失败返回首页 + toast |
| 发送消息 | 立即显示用户消息 | 失败标红 + 重试按钮 |
| 删除项目 | 立即从列表移除 | 失败恢复 + toast |

### 性能优化

- 项目列表：虚拟滚动（大量项目时）
- 消息历史：分页加载 + 骨架屏
- 游戏预览：延迟加载 Sandpack

---

## 页面结构

### 1. 首页 `/`

- 中央：游戏描述输入框（V0 风格）
- 侧边：用户项目列表
- 顶部：导航栏（Logo + 用户头像）

### 2. 编辑器页 `/project/[id]`

- 左侧：AI Elements 对话窗口
- 右侧上：Sandpack 游戏预览（SandpackPreview）
- 右侧下：Sandpack 控制台面板（SandpackConsole）
- 底部：输入框

### 3. 预览页 `/play/[id]`（MVP 可暂缓）

- 纯游戏展示，无编辑 UI
- 用于分享

---

## 文件结构

```
playmimi/
├── app/
│   ├── layout.tsx                 # ClerkProvider + 全局布局
│   ├── page.tsx                   # 首页
│   ├── project/
│   │   └── [id]/
│   │       └── page.tsx           # 编辑器页
│   └── api/
│       ├── chat/
│       │   └── route.ts           # AI 对话 API
│       └── projects/
│           └── route.ts           # 项目 CRUD
├── components/
│   ├── PlayKitAuthProvider.tsx    # 登录后自动获取 PlayKit token
│   ├── chat-window.tsx            # AI Elements 封装
│   ├── game-preview.tsx           # Sandpack 预览 + 控制台
│   └── projects-sidebar.tsx       # 项目列表
├── lib/
│   ├── db/
│   │   ├── index.ts               # Drizzle 客户端
│   │   └── schema.ts              # 数据库 schema
│   ├── blob/
│   │   └── index.ts               # Blob 操作封装
│   ├── agent/
│   │   ├── tools.ts               # Agent 工具定义
│   │   └── system-prompt.ts       # System Prompt 构建
│   └── playkit/
│       ├── auth.ts                # PlayKit token 获取（MVP: Clerk → player token）
│       └── client.ts              # PlayKit API 客户端
├── middleware.ts                   # Clerk 认证（使用 PlayKit Clerk）
└── next.config.ts
```

---

## MVP 不做的事情

- Template / Remix 功能
- 角色配置表单
- 发布功能
- 版本回退 UI（只保留最新版本可编辑）
- ~~Workflow DevKit 集成~~ ✅ 已集成

---

## 成功标准

### 功能标准

MVP 完成后，用户应该能够：

1. 登录后，用一句话描述想做的游戏
2. 看到 AI 生成的可运行游戏（多文件结构）
3. 通过对话迭代修改
4. 在控制台查看游戏运行日志
5. 保存项目，下次继续编辑
6. 全程无需任何技术知识

### 量化指标（MVP 后追踪）

| 指标 | 目标 | 说明 |
|------|------|------|
| 首次生成成功率 | > 80% | 用户首次描述后，生成可运行游戏的比例 |
| 首次生成时间 | < 60s | 从用户提交到游戏可预览的时间 |
| 平均迭代轮数 | 3-5 轮 | 用户完成一个满意游戏的平均对话轮数 |
| Day 1 留存 | > 30% | 次日回访用户比例 |
| 完成率 | > 50% | 创建项目后至少迭代 3 轮的用户比例 |

### "可运行"的定义

一个"可运行"的游戏需要满足：
- 页面无白屏、无 JS 报错
- PlayKit SDK 初始化成功
- 至少有一个可交互元素（按钮、输入框、NPC 对话等）

---

## 沙箱方案技术选型

### 三种方案对比

| 维度 | 方案 A: 同源注入 | 方案 B: Sandpack | 方案 C: CodeSandbox SDK |
|------|-----------------|------------------|------------------------|
| **简介** | 自己控制 iframe，注入脚本 | CSB 开源嵌入组件，浏览器内运行 | 完整沙箱 API，服务端 VM |
| **成本** | $0 | $0（开源） | $170+/月 |
| **npm 安装** | 无 | `@codesandbox/sandpack-react` | `@codesandbox/sdk` |
| **Console 捕获** | 自己实现 | 内置 | 内置 |
| **热重载** | 自己实现 | 内置 | 内置 |
| **终端** | 不支持 | 不支持 | 支持 |
| **npm 依赖** | 仅 UMD/CDN | 支持 | 完整支持 |
| **安全隔离** | 依赖 iframe sandbox | 浏览器内沙箱 | 完全隔离（VM） |
| **第三方依赖** | 无 | 有 | 有 |
| **实现复杂度** | ~100 行 | ~50 行 | ~300 行 |

---

### 方案 A：同源注入（MVP 选择）

**原理**：直接用 iframe 加载 Blob URL，注入 console 拦截脚本

**优点**：
- 零成本、零依赖
- 完全控制

**缺点**：
- 需要自己实现 console 捕获、错误捕获、热重载
- 安全风险需要额外处理

**实现代码**：

```javascript
// 注入到生成的 HTML 头部
(function() {
  const originalConsole = { ...console };
  ['log', 'warn', 'error', 'info'].forEach(type => {
    console[type] = function(...args) {
      originalConsole[type](...args);
      parent.postMessage({
        type: 'playmimi-console',
        method: type,
        args: args.map(arg => 
          typeof arg === 'object' ? JSON.stringify(arg) : String(arg)
        ),
        timestamp: Date.now()
      }, '*');
    };
  });
  
  window.onerror = function(msg, url, line, col) {
    parent.postMessage({
      type: 'playmimi-console',
      method: 'error',
      args: [`${msg} at line ${line}:${col}`],
      timestamp: Date.now()
    }, '*');
  };
  
  window.onunhandledrejection = function(event) {
    parent.postMessage({
      type: 'playmimi-console',
      method: 'error',
      args: [`Unhandled Promise: ${event.reason}`],
      timestamp: Date.now()
    }, '*');
  };
})();
```

**潜在问题及应对**：

| 问题 | 应对方案 |
|------|----------|
| PlayKit SDK 需要 localStorage | 使用 `sandbox="allow-scripts allow-same-origin"` |
| Promise rejection 捕获 | 监听 `unhandledrejection` 事件 |
| 某些库覆盖 console | 在 HTML 最前面注入拦截脚本 |
| 安全风险 | 使用子域名隔离（见安全方案） |

---

### 方案 B：Sandpack

**原理**：使用 CodeSandbox 的开源嵌入组件，在浏览器内运行沙箱

**优点**：
- 开源免费
- 内置 console、错误捕获、热重载
- 支持多种模板（包括 static HTML）
- 安全隔离较好

**缺点**：
- 第三方依赖
- 需要验证与 PlayKit SDK 的兼容性
- 静态模板可能缺少热重载

**实现代码**：

```tsx
import { Sandpack } from "@codesandbox/sandpack-react";

<Sandpack
  template="static"  // 静态 HTML 模式，无构建
  files={{
    "/index.html": {
      code: generatedHtml,
      active: true
    },
    "/style.css": { code: generatedCss },
    "/script.js": { code: generatedJs }
  }}
  options={{
    showConsole: true,
    showConsoleButton: true,
    editorHeight: 0,  // 隐藏编辑器，只显示预览
  }}
/>
```

**待验证项**：
- [ ] PlayKit SDK 在 Sandpack 静态模式中是否正常工作
- [ ] Sandpack 的 console 输出格式是否满足需求
- [ ] 静态模式下的热重载行为

---

### 方案 C：CodeSandbox SDK

**原理**：通过 API 创建服务端 VM 沙箱，完全隔离

**优点**：
- 完全安全隔离
- 完整终端访问
- 支持任何语言和构建工具

**缺点**：
- 成本高（$170+/月起）
- 冷启动延迟（2-5秒）
- 对静态 HTML 游戏来说功能过剩

**实现代码**：

```typescript
import { CodeSandbox } from "@codesandbox/sdk";

const sdk = new CodeSandbox(process.env.CSB_API_KEY);
const sandbox = await sdk.sandboxes.create({ template: "static" });
const client = await sandbox.connect();

// 写入文件
await client.fs.writeFile("/index.html", generatedHtml);

// 获取预览 URL
const previewUrl = sandbox.previewUrl;
```

**成本估算**（1000 用户/天，每人 30 分钟）：
- 1000 × 0.5h × $0.0743 = **$37/天** = **$1,110/月**

---

### MVP 决策

**选择：方案 B（Sandpack）**

理由：
1. 开源免费，零成本
2. 内置 console 捕获、错误处理、热重载，减少开发工作量
3. 浏览器内沙箱，安全性优于同源注入
4. CodeSandbox 官方维护，稳定可靠
5. 如需升级到完整 VM，可平滑迁移到 CodeSandbox SDK

**安装依赖**：

```bash
pnpm add @codesandbox/sandpack-react
```

**后续迁移路径**：

```mermaid
flowchart LR
    A[MVP: Sandpack] -->|验证完成| B{评估}
    B -->|需要终端/构建| C[迁移到 CSB SDK]
    B -->|当前方案够用| D[继续使用 Sandpack]
```

---

### 安全方案

**Sandpack 的安全优势**：

Sandpack 在浏览器内运行独立的沙箱环境，与同源注入相比：
- 代码运行在隔离的 iframe 中
- 无法直接访问父窗口的 cookie/localStorage
- 降低了 session 劫持风险

**仍需注意的安全措施**：

1. **外部资源白名单**
   - 只允许加载已知安全的 CDN（unpkg、cdnjs）
   - 通过 `externalResources` 显式声明

2. **代码扫描**（后续增强）
   - 检测恶意模式：`fetch` 到可疑域名、大量数据外传等
   - AI 生成代码前进行过滤

3. **域名隔离**（发布功能上线时考虑）
   - 如果需要更强的隔离，可将游戏预览放在独立子域名

---

## 错误处理机制

### AI 生成的代码有语法错误

```mermaid
flowchart LR
    A[AI 生成代码] --> B{语法检查}
    B -->|通过| C[写入 Blob]
    B -->|失败| D[返回错误给 AI]
    D --> E[AI 自动修复]
    E --> B
```

- Agent 工具 `writeFile` 对 HTML/JS 做基础语法检查
- 检测到错误时，返回错误信息给 AI，让 AI 自动修复
- 最多重试 3 次，仍失败则告知用户

### PlayKit SDK 初始化失败

在注入的脚本中监听 SDK 事件：

```javascript
sdk.on('error', (error) => {
  parent.postMessage({
    type: 'playmimi-sdk-error',
    error: error.message
  }, '*');
});
```

前端收到错误后，在控制台面板显示，并提示用户检查 gameId/token 配置。

### 网络中断 / API 超时

| 场景 | 处理方式 |
|------|----------|
| AI API 超时 | 自动重试 2 次，间隔 2s；仍失败则提示用户 |
| Blob 上传失败 | 自动重试 3 次；仍失败则回滚本次对话 |
| PlayKit API 失败 | 使用缓存的配置（如果有）；无缓存则提示用户 |

### 长对话中断连接

- 对话历史存储在数据库，刷新页面可恢复
- ✅ **已集成 Workflow DevKit**：正在进行的 AI 生成可通过 `x-workflow-run-id` 恢复
- 客户端使用 `WorkflowChatTransport` 自动处理断线重连

### 图像生成失败

| 错误类型 | 处理方式 |
|----------|----------|
| 内容审核拒绝 | 告知用户修改 prompt |
| 模型超时 | 重试 2 次 |
| 配额不足 | 提示用户充值或更换模型 |

---

## TODO

### 技术验证（优先，可并行）
- [ ] **验证 Sandpack 静态模式 + PlayKit SDK 兼容性**（关键）
- [ ] 验证 AI Elements + Tailwind 4 兼容性
- [ ] 测试 Vercel Blob 公开 URL 格式

### 基础设施
- [ ] 配置 Clerk（使用 PlayKit 提供的 keys）
- [ ] 配置 Drizzle + Neon PostgreSQL、Vercel Blob
- [ ] 安装依赖：`pnpm add @clerk/nextjs drizzle-orm @neondatabase/serverless @vercel/blob @codesandbox/sandpack-react`
- [ ] 安装开发依赖：`pnpm add -D drizzle-kit`
- [ ] 创建 Drizzle schema：projects 表 + messages 表
- [ ] 实现 Blob 存储服务（版本快照、文件 CRUD）

### PlayKit 集成
**等待 PlayKit 团队**：
- [ ] Clerk Satellite Domain 配置完成
- [ ] DNS 配置完成（`playmimi.playkit.ai` → Vercel）
- [ ] 获取 MVP 统一 Game ID
- [ ] 获取 Clerk Publishable Key

**PlayMimi 侧实现**：
- [ ] 实现 `lib/playkit/auth.ts`：Clerk token 换取 player token
- [ ] 实现 `PlayKitAuthProvider` 组件：登录后自动获取 token
- [ ] 获取并硬编码 SDK 文档（从 `https://docs.playkit.ai/llms.mdx/en/javascript/vibe-coding`）
- [ ] 硬编码 Agent Rule（待 PlayKit 提供或使用通用规则）

### AI Agent
- [x] 实现 5 个 Agent 工具（writeFile, readFile, listFiles, deleteFile, generateImage）
- [x] 硬编码 System Prompt（SDK 文档 + Agent Rule + 可用模型）
- [x] 实现 /api/chat：**Workflow DevKit + streamText** + 工具调用 + 版本创建
- [x] 集成 Workflow DevKit 实现可恢复流（`lib/agent/chat-workflow.ts`）

### 前端页面
- [ ] 构建首页：游戏描述输入框 + 项目列表
- [ ] 构建编辑器页：AI Elements 对话 + Sandpack 预览/控制台
- [ ] 封装 GamePreview 组件：SandpackProvider + SandpackPreview + SandpackConsole

### 用户体验优化
- [x] 实现页面过渡动效（Framer Motion）
- [x] 实现乐观更新（Optimistic Updates）
- [x] 消息流式显示动效
- [x] 骨架屏加载状态
- [x] 按钮/卡片微交互

### 安全（后续增强）
- [ ] 实现代码扫描（检测恶意模式）
- [ ] 评估是否需要域名隔离（Sandpack 已提供基础隔离）
