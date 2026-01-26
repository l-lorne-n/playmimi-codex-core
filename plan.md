# PlayMimi MVP 产品计划（技术评审后更新版）

## 产品定位

**一句话描述**：让内容创作者通过对话，零门槛创建 AI 原生游戏

**目标用户**：

- 文游/Roleplaying 游戏创作者
- 有创意但不想碰技术的内容创作者
- 核心痛点：不想安装 nodejs、npm、搞懂 AI IDE

**核心价值**：

- 零安装、零配置、纯浏览器体验
- 对话式创作，像和设计师聊天一样
- 基于 PlayKit SDK，天然支持 AI 原生玩法

---

## 技术架构

```mermaid
graph TB
    subgraph frontend [前端]
        HomePage[首页: 输入框 + 项目列表]
        EditorPage[编辑器页]
        ChatWindow[AI Elements 对话窗口]
        Preview[iframe 游戏预览]
        Console[控制台面板]
    end
    
    subgraph backend [后端 API]
        ChatAPI["/api/chat"]
        ProjectsAPI["/api/projects"]
        PlayKitAPI["/api/playkit/config"]
    end
    
    subgraph agent [AI Agent]
        StreamText[streamText + stopWhen]
        Tools[Agent 工具集]
        SystemPrompt[System Prompt]
    end
    
    subgraph storage [存储]
        PostgreSQL[(PostgreSQL)]
        VercelBlob[(Vercel Blob)]
        PlayKitServer[PlayKit Server]
    end
    
    EditorPage --> ChatWindow
    EditorPage --> Preview
    EditorPage --> Console
    
    ChatWindow --> ChatAPI
    ChatAPI --> StreamText
    StreamText --> Tools
    Tools --> VercelBlob
    
    Preview --> VercelBlob
    Console -.->|postMessage| Preview
    
    PlayKitAPI --> PlayKitServer
    SystemPrompt -.->|动态注入| PlayKitAPI
```

---

## 技术决策汇总

| 决策项 | 选择 | 备注 |
|--------|------|------|
| UI 框架 | Next.js 15 + React 19 + Tailwind 4 | 用户已初始化 |
| 聊天组件 | AI Elements | Vercel 官方组件库 |
| AI SDK | Vercel AI SDK 6 | streamText + tool |
| 认证 | Clerk | PlayKit 底层也用 Clerk |
| 数据库 | Drizzle + PostgreSQL | 类型安全 |
| 文件存储 | Vercel Blob | 游戏代码托管 |
| 图像生成 | google/gemini-2.5-flash-image via AI Gateway | 不用 generateImage |
| Workflow DevKit | MVP 不使用 | 后续迭代考虑 |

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

---

## Agent 工具集

| 工具名 | 描述 | 参数 |
|--------|------|------|
| `writeFile` | 写入/更新文件 | `path: string`, `content: string` |
| `readFile` | 读取文件内容 | `path: string`, `version?: number` |
| `listFiles` | 列出项目所有文件 | `version?: number` |
| `deleteFile` | 删除文件 | `path: string` |
| `generateImage` | 生成图片并保存 | `prompt: string`, `filename: string`, `size?: string` |
| `getPlayKitConfig` | 获取 PlayKit 配置 | 无参数，返回可用模型 + agent rule |

**文件操作范围**：可读取任何版本，只能写入当前版本

---

## Agent 上下文工程

```mermaid
flowchart TB
    subgraph systemPrompt [System Prompt 构成]
        A[1. 角色定义: PlayMimi 游戏开发助手]
        B[2. PlayKit SDK 文档摘要]
        C[3. 用户 PlayKit 配置: gameId + 可用模型]
        D[4. PlayKit Agent Rule: 动态获取]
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

# PlayKit SDK 文档（从 PlayKit API 动态获取）
{playkitDocumentation}

# 用户配置
- Game ID: {gameId}
- Developer Token: {developerToken}（开发环境）
- 可用 AI 模型: {availableModels}

# PlayKit Agent Rule（从 PlayKit API 动态获取）
{playkitAgentRule}

# 当前项目
- 版本: v{currentVersion}
- 文件列表: {fileList}

# 工具使用规则
- 生成代码时必须使用 UMD 方式引入依赖
- 必须引入 PlayKit SDK: <script src="https://unpkg.com/playkit-sdk@latest/dist/playkit-sdk.umd.js"></script>
- 优先使用 AI 原生能力（NPC 对话、图像生成）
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

### 控制台实现

在生成的 HTML 中注入 console 拦截脚本：

```javascript
// 注入到每个生成的 HTML 头部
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
  
  // 捕获未处理错误
  window.onerror = function(msg, url, line, col, error) {
    parent.postMessage({
      type: 'playmimi-console',
      method: 'error',
      args: [`${msg} at line ${line}:${col}`],
      timestamp: Date.now()
    }, '*');
  };
})();
```

父窗口监听 `message` 事件，显示在控制台面板。

---

## 数据模型

```typescript
// projects 表
interface Project {
  id: string;              // UUID
  userId: string;          // Clerk 用户 ID
  title: string;           // 项目标题
  currentVersion: number;  // 当前版本号
  messages: Message[];     // 完整对话历史（JSON）
  playkitGameId: string;   // PlayKit Game ID
  createdAt: Date;
  updatedAt: Date;
}

// Message 类型（存储在 messages JSON 字段中）
interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: ToolCall[];
  createdAt: Date;
}
```

**存储分工**：

- PostgreSQL: 项目元数据 + 对话历史
- Vercel Blob: 游戏代码文件（按版本快照存储）

---

## 页面结构

### 1. 首页 `/`

- 中央：游戏描述输入框（V0 风格）
- 侧边：用户项目列表
- 顶部：导航栏（Logo + 用户头像）

### 2. 编辑器页 `/project/[id]`

- 左侧：AI Elements 对话窗口
- 右侧上：iframe 游戏预览
- 右侧下：控制台面板（显示 console 输出）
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
│       ├── projects/
│       │   └── route.ts           # 项目 CRUD
│       └── playkit/
│           └── config/
│               └── route.ts       # 获取 PlayKit 配置
├── components/
│   ├── chat-window.tsx            # AI Elements 封装
│   ├── game-preview.tsx           # iframe 预览
│   ├── console-panel.tsx          # 控制台面板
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
│       └── client.ts              # PlayKit API 客户端
├── middleware.ts                   # Clerk 认证
└── next.config.ts
```

---

## MVP 不做的事情

- Template / Remix 功能
- 角色配置表单
- 发布功能
- 版本回退 UI（只保留最新版本可编辑）
- Workflow DevKit 集成

---

## 成功标准

MVP 完成后，用户应该能够：

1. 登录后，用一句话描述想做的游戏
2. 看到 AI 生成的可运行游戏（多文件结构）
3. 通过对话迭代修改
4. 在控制台查看游戏运行日志
5. 保存项目，下次继续编辑
6. 全程无需任何技术知识

---

## 沙箱方案决策

**选择：混合方案**

- **MVP 阶段**：使用同源注入方案（成本为 0，实现简单，无第三方依赖）
- **后续迭代**：评估是否需要迁移到 CodeSandbox SDK

| 方案 | 成本 | 复杂度 | 功能 | 风险 |
|------|------|--------|------|------|
| 同源注入 | $0 | 低 | Console 捕获、错误捕获 | iframe sandbox 安全限制 |
| CSB Browser | $0 | 中 | 内置更完善 | 第三方依赖 |
| CSB VM | $1000+/月 | 高 | 终端、完整 FS | 成本高、复杂 |

**同源注入的潜在问题及应对**：

| 问题 | 应对方案 |
|------|----------|
| PlayKit SDK 需要 localStorage | 使用 `sandbox="allow-scripts allow-same-origin"` |
| Promise rejection 捕获 | 额外监听 `unhandledrejection` 事件 |
| 某些库覆盖 console | 在 HTML 最前面注入拦截脚本 |

---

## TODO

- [ ] 配置 AI Elements、Clerk、Drizzle、Vercel Blob
- [ ] 创建 projects 表的 Drizzle schema（messages 存项目级别）
- [ ] 实现 Blob 存储服务（版本快照、文件 CRUD）
- [ ] 实现 getPlayKitConfig API（获取可用模型、agent rule）
- [ ] 实现 6 个 Agent 工具（writeFile, readFile, listFiles, deleteFile, generateImage, getPlayKitConfig）
- [ ] 实现 /api/chat：streamText + 工具调用 + 版本创建
- [ ] 构建首页：游戏描述输入框 + 项目列表
- [ ] 构建编辑器页：AI Elements 对话 + iframe 预览 + 控制台
- [ ] 实现游戏控制台：捕获 iframe console 输出
