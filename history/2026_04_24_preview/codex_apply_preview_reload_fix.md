# Codex Apply 后 Preview 非预期刷新问题修复记录

日期：2026-04-24

## 问题背景

在 Codex Build 模式下，Upstash Box 内的代码生成完成后，右侧 live preview 可以正常显示当前 Box workspace 的运行结果。

但存在一个不合理现象：点击 **Apply**，或者某些情况下点击 **Code** tab 后，右侧 preview 会出现刷新 / 重连 / 重新启动 live preview 的行为。这个刷新有一定概率导致 preview 连接不上，表现为一直停留在 `Starting live preview` 或类似 loading 状态。

这个行为不合理的原因是：

- Codex build 已经把代码写入当前 Box workspace。
- live preview 当前看的就是这个 Box workspace。
- Apply 的语义只是把当前 Box workspace commit 成 durable project version。
- 因此 Apply 不应该重启 live preview，也不应该切换 preview session。

## 目标行为

### 应该刷新 preview 的情况

以下场景刷新 preview 是合理的：

1. Codex build 产生了新的 workspace 文件变化，需要 live preview 展示最新 Box workspace。
2. 用户在版本管理中 restore 旧版本，因为这会创建新的 durable currentVersion，并需要重新建立对应 preview。
3. 用户在 CodeEditor 中手动保存 durable 文件，因为这会直接修改 durable version，并使当前 Codex Box session 状态失效。
4. 用户显式点击 preview reload。
5. 用户切换 historical preview / live preview。

### 不应该刷新 preview 的情况

以下场景不应该刷新 preview：

1. 单纯点击 Code tab。
2. Apply 当前 Codex turn。

Apply 后只应该更新：

- `project.currentVersion`
- messages / versions panel
- apply success message
- publish 相关状态

Apply 后应该保留：

- 当前 `previewSessionId`
- 当前 live preview iframe
- 当前 live Box preview session

## 根因分析

问题主要出现在 `app/project/[id]/page.tsx`。

修复前的链路大致是：

```text
Apply
  ↓
POST /api/chat/codex/sessions/[sessionId]/turns/[turnId]/apply
  ↓
project.currentVersion v1 -> v2
  ↓
handleApplyCodexTurn() 调用 loadProject()
  ↓
loadProject() 调用 loadGameFiles(v2)
  ↓
prewarm key 因 currentVersion 变化而变化
  ↓
可能触发新的 prewarm / session resolve
  ↓
GamePreview 进入重新解析 / iframe 重连
  ↓
preview 有概率连接失败
```

其中最关键的问题是：

```text
prewarm key = project.id + project.currentVersion + executionMode
```

Apply 会推进 durable `currentVersion`，但 live preview 实际仍然应该继续指向当前 Box workspace。把 durable version 直接作为 live preview prewarm identity 的一部分，会导致 Apply 这种 metadata commit 行为误触发 live preview 生命周期变化。

## 修改方式

本次只修改了：

```text
app/project/[id]/page.tsx
```

### 1. 给 `loadProject()` 增加选项参数

新增类型：

```ts
interface LoadProjectOptions {
  refreshFiles?: boolean;
  preserveCodexPreview?: boolean;
  syncPrewarmVersion?: boolean;
}
```

含义：

- `refreshFiles`：是否重新加载 durable game files。
- `preserveCodexPreview`：是否保留当前 Codex preview session / active turn，不被 project payload 覆盖。
- `syncPrewarmVersion`：是否把当前 durable `project.currentVersion` 同步成 Codex prewarm 的基准版本。

默认行为保持原样：

```ts
refreshFiles = true
preserveCodexPreview = false
syncPrewarmVersion = true
```

因此普通初始化加载、restore、历史预览等原有路径仍按旧逻辑刷新。

### 2. Apply 后改为“只刷新 metadata，不刷新 live preview”

修复前：

```ts
await loadProject();
loadSidebarProjects();
```

修复后：

```ts
await loadProject({
  refreshFiles: false,
  preserveCodexPreview: true,
  syncPrewarmVersion: false,
});
loadSidebarProjects();
```

这样 Apply 成功后：

- 会更新项目元数据和消息。
- 不会调用 `loadGameFiles()`。
- 不会覆盖当前 `previewSessionId`。
- 不会清掉当前 Codex preview 状态。
- 不会因为 durable `currentVersion` 变化而触发新的 prewarm key。

### 3. 引入独立的 Codex prewarm 基准版本

新增状态：

```ts
const [codexPrewarmVersion, setCodexPrewarmVersion] = useState<number | null>(null);
```

修复前 prewarm key 使用：

```ts
const prewarmKey = `${project.id}:${project.currentVersion}:${executionMode}`;
```

修复后 prewarm key 使用：

```ts
const prewarmVersion = codexPrewarmVersion ?? projectCurrentVersionForCodexPrewarm;
const prewarmKey = `${projectIdForCodexPrewarm}:${prewarmVersion}:${executionMode}`;
```

普通 `loadProject()` 会同步：

```ts
setCodexPrewarmVersion(data.project.currentVersion);
```

但 Apply 调用 `loadProject()` 时传入：

```ts
syncPrewarmVersion: false
```

所以 Apply 后即使 `project.currentVersion` 从 v1 变成 v2，live preview 的 prewarm identity 仍保持在 Apply 前的基准上，不会因此重新 prewarm / 重新 resolve session。

### 4. 收窄 prewarm effect 的依赖

修复前 effect 依赖整个 `project` 对象：

```ts
}, [chatEngine, executionMode, project, previewSessionId]);
```

修复后改成只依赖必要标量：

```ts
}, [
  chatEngine,
  codexPrewarmVersion,
  executionMode,
  previewSessionId,
  projectCurrentVersionForCodexPrewarm,
  projectIdForCodexPrewarm,
]);
```

这样可以避免 project metadata 更新时，因为对象引用变化导致 prewarm effect 无意义重跑。

## Code tab 行为确认

代码核对后确认：单纯点击 Code tab 本身没有直接刷新 preview 的路径。

当前 Code tab 行为是：

- `ProjectIconRail` 调用 `setActiveTab('code')`。
- 第一次打开 Code tab 后设置 `codeTabMounted = true`。
- 桌面端 `CodeEditorPanel` 首次挂载后会保留 mounted，后续通过 CSS 显示 / 隐藏。
- `GamePreview` 的渲染条件不依赖 `activeTab === 'code'`。

因此：

```text
单纯点击 Code tab
  -> 只加载文件列表 / 文件内容
  -> 不应改变 previewSessionId
  -> 不应改变 previewVersion
  -> 不应 reload iframe
```

但 CodeEditor 保存文件是另一回事：

- 保存走 `PUT /api/projects/[id]/file`。
- 该接口会 terminate Codex sessions。
- 原因是 `durable_project_edited`。

所以“保存代码后 preview/session 失效或刷新”是合理行为。

## 技术路径总结

本次修复的核心技术路径是：

```text
区分 durable version metadata
和 live Box preview identity
```

具体来说：

```text
Apply 前：
  live preview 指向 Box workspace session A

Apply：
  session A 的 workspace 被 commit 成 durable version v2
  project.currentVersion 更新为 v2

Apply 后：
  UI 更新 currentVersion / messages / versions panel
  live preview 继续使用 session A
  不重新 prewarm
  不重新 resolve preview URL
  不重挂 iframe
```

而 Restore / 手动保存则仍然走刷新路径：

```text
Restore：
  durable currentVersion 改变
  Codex session 应该终止 / 重建
  preview 重新加载合理

CodeEditor 保存：
  durable 文件被直接编辑
  当前 Box session 状态不再可信
  preview/session 失效合理
```

## 验证结果

已执行验证：

```bash
lsp_diagnostics app/project/[id]/page.tsx
```

结果：无诊断。

```bash
npm run build
```

结果：通过。

另外执行过：

```bash
npm run lint
```

结果：失败，但失败来自仓库既有 lint 问题，不是本次修改引入。

也执行过：

```bash
npx tsc --noEmit
```

结果：失败在既有 `tests/preview/box-preview.smoke.spec.ts` 类型问题，不是本次修改文件。

## 预期修复效果

修复后，用户在 Codex Build 成功并看到 live preview 后：

1. 点击 Apply：
   - 右侧 preview 不应该进入 `Starting live preview`。
   - iframe 不应该因为 Apply 被重新挂载。
   - 当前 live preview session 应继续保持。

2. 点击 Code tab：
   - 只加载代码面板。
   - 不应该影响右侧 preview。

3. 保存 CodeEditor 文件：
   - preview/session 可以刷新或失效，这是符合设计的。

4. Restore 旧版本：
   - preview 可以重新建立，这是符合设计的。

## 后续建议

如果后续还需要进一步增强稳定性，可以继续做两件事：

1. 给 `GamePreview` 增加 iframe reload 计数日志，明确记录每次 reload 的原因。
2. 给 Apply / Code tab / Restore / Save 四条路径补 Playwright smoke case，防止以后回归。
