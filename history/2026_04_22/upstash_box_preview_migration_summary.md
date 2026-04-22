# 2026-04-22 预览迁移与问题排查总结

## 一、背景与目标

本轮工作的核心目标，是把项目 `playmimi-main-retry/playmimi` 的预览体系从 **Sandpack 浏览器内预览**，逐步迁移到 **Upstash Box live workspace 预览**，并同时理顺 Codex/Box 引入后带来的预览、版本管理、恢复、模板完整性等问题。

这次问题的起点并不是「Codex 写不出代码」，而是：

- Codex / Upstash Box 内部代码生成和回传基本是通的；
- 前端 editor 右侧 Preview 经常空白、404、422、白屏或者长时间 loading；
- 同一项目在点击左侧 `Code / Versions`、刷新页面、执行 apply 等动作之后，预览稳定性进一步下降；
- 原本依赖 Sandpack 的预览链路在当前网络/运行条件下并不稳定；
- 即便切到 Upstash Box Preview，仍暴露出 session 恢复、preview URL 健康检查、preview port 管理、模板缺少入口文件等一系列问题。

因此，本次工作的真实目标实际上分为四层：

1. 明确 Sandpack 方案为什么不再适合作为主预览方案；
2. 把预览链路切到 Upstash Box + iframe；
3. 保持版本管理继续兼容原始仓库的 durable version 语义；
4. 保证默认模板本身就是可运行工程，而不是让 runtime 去猜测、补壳。

---

## 二、前期排查结论：Sandpack 不是这次问题的正确方向

### 2.1 初始现象

最早的用户现象是：

- Upstash Box / Codex 可以正常生成并回传代码；
- 前端文件树也能看到新代码；
- 但 Preview 区域看不到游戏，或者直接是黑/白屏。

进一步查看浏览器控制台与网络后，发现了大量与 Sandpack / CodeSandbox 运行时相关的问题，例如：

- `col.csbops.io/data/sandpack` 请求失败；
- `ERR_PROXY_CONNECTION_FAILED` / `ERR_CONNECTION_CLOSED`；
- 部分 Sandpack/CodeSandbox 相关域名可访问，部分不可访问；
- `csb.app` 可打开，但 `col.csbops.io` 不可达。

### 2.2 代码级确认

本地仓库中，`components/GamePreview.tsx` 原先确实是基于 `@codesandbox/sandpack-react`：

- 使用 `SandpackProvider`
- 使用 `SandpackPreview`
- 使用 `SandpackConsole`

没有自定义 bundler/runtime 地址，也没有 self-host fallback。

### 2.3 最终判断

这一阶段的关键结论是：

> 当前 blank preview 的主要根因，不是「代码没有生成」，而是 **Sandpack 运行时依赖链不可靠**。

也就是说：

- Codex 写代码成功 ≠ Sandpack 一定能预览成功；
- 现有网络环境/代理环境下，继续围绕 Sandpack 修修补补并不划算；
- 老板提出的方向——直接使用 Upstash Box Preview——在架构上更合理。

---

## 三、对原始仓库与相关项目的对比结论

为了避免错误地“修现象”，中途做了三类对比：

### 3.1 `playmimi-main-retry` vs `playmimi-main`

结论：

- 原始仓库 `playmimi-main` 使用的是 **Sandpack + durable version copy-on-write**；
- 原始仓库没有 `previewReadsDurableProjectVersionOnly` 这个强约束；
- 当前 retry 版在引入 Codex/Box 后，新增了更强的 apply / durable-only preview contract；
- 因此，retry 版的预览语义不是“祖传铁律”，而是 Codex/Box 接入过程中强化出来的一套 contract。

也就是说：

> 如果要改成 live workspace preview，并不算违背原始仓库设计。

### 3.2 `L:\game_edit_lorne`

结论：

- 这个项目 **不是**使用 Upstash Box Preview URL；
- 它的预览主要是 iframe `srcDoc`；
- 但它证明了 Upstash Box 里是可以长期跑 daemon/server 的；
- 所以它提供的是“Box 可长期运行”的经验，而不是现成的 Box Preview URL 接法。

### 3.3 `sample` 模板族对比

结论：

- 默认被项目创建接口使用的 `sample/react_pixijs` 原本只有：
  - `App.tsx`
  - `styles.css`
  - `game/*`
  - 一个只有 dependencies 的 `package.json`
- 它原本 **没有**：
  - `index.html`
  - `main.tsx`
  - `vite.config.ts`
  - `tsconfig.json`
  - `scripts.dev`
- 而 `sample/avoid_similarity/*` 目录下存在完整 Vite 壳模板，说明仓库并不是没有可运行工程模板，而是默认 seed 模板没有用那类结构。

这个结论非常关键，因为它把问题从“文件是不是在 apply/restore 过程中丢了”收敛成：

> 默认模板本来就不是一个可直接启动的完整前端工程。

---

## 四、版本管理语义最终选择

### 4.1 保留的原始语义

最终选择是：

- 保持原始仓库的 **append-only durable versions** 模型；
- preview 某个历史版本时，不改变当前 durable head；
- restore 某个旧版本时，使用 **copy-forward**：
  - `newVersion = currentVersion + 1`
  - 把旧版本内容复制到这个新版本
  - 再更新 `currentVersion`

### 4.2 重新定义的语义

改变的是“预览到底看哪里”：

- 当前编辑态 preview：看 **live workspace**；
- durable history：仍然只存源码/资源/config，不存运行产物；
- `apply` / `commit`：从“解锁预览的前置条件”，重定义为“把当前 workspace 源码固化成新的 durable version”。

### 4.3 为什么这不冲突

因为 durable version 的职责从始至终都只是：

- 存历史源码快照
- 支持 restore / compare / history preview

而 runtime 的职责是：

- 负责当前正在运行的项目
- 负责 `node_modules`
- 负责 `.next` / dev server / cache / preview 进程

两层职责分开后，反而更清楚。

---

## 五、本次已完成的核心代码改动

下面是已经落下去的主要改动方向。

### 5.1 预览后端：从 Sandpack 改成 Upstash Box Preview

新增/改造了 Box preview 运行时相关逻辑，使得系统支持：

- 稳定的 live workspace 路径
- 独立的 history preview workspace 路径
- 通过 Upstash Box 端口暴露 preview URL
- 使用 iframe 加载 preview URL，而不是继续依赖 Sandpack

涉及的核心文件包括：

- `lib/sandbox/paths.ts`
- `lib/sandbox/config.ts`
- `lib/sandbox/types.ts`
- `lib/sandbox/index.ts`
- `lib/sandbox/providers/upstash-box.ts`
- `lib/ai-sessions/preview-runtime.ts`
- `app/api/chat/codex/sessions/[sessionId]/preview/route.ts`

### 5.2 路径模型：稳定 live workspace 与独立 history preview workspace

新的路径设计里，把当前运行工作区和历史预览工作区明确分离：

- 当前编辑态使用稳定的 `live-workspace`
- 历史版本预览使用独立的 `history-preview/v{version}`

这样避免了：

- 看历史版本时覆盖当前 live workspace
- 当前编辑和历史预览互相污染
- restore 后 runtime 状态混乱

### 5.3 durable commit / apply 语义重做

现在的 durable 提交逻辑改成：

- 从 workspace 源码快照构造新的 durable version；
- 不再保留“preview 只能看 durable head”的强前置；
- apply/commit 会创建新的 durable version，而不是覆盖旧版本；
- restore 继续按 copy-forward 走。

### 5.4 GamePreview / 项目页 / play 页切换到 iframe 预览

`GamePreview` 已经从 Sandpack 路径切换成 iframe 预览模型：

- 当前 live preview 使用 session preview URL
- 历史 preview 使用 history preview URL
- session 丢失时，不再无限 loading，而是显示明确 unavailable
- 预览失败时显示具体错误卡片，而不是黑/白屏空面板

主要涉及：

- `components/GamePreview.tsx`
- `components/ai-elements/web-preview.tsx`
- `app/project/[id]/page.tsx`
- `app/play/[id]/page.tsx`
- `messages/en.json`
- `messages/zh-CN.json`

### 5.5 测试与验证基础

已接入最小化的 Playwright smoke harness：

- 加入 Playwright 配置与脚本
- 增加 preview/version smoke 的基础脚手架
- 支持 env-gated 执行

这部分主要用于后续补强，而不是当前问题的根因。

---

## 六、本次已解决的关键问题

### 6.1 `previewSessionId` 丢失导致根本不发 `/preview` 请求

之前的问题：

- `previewSessionId` 只依赖某次 `Codex turn accepted` 回调设置；
- 一刷新、切 tab、页面状态恢复后可能丢失；
- `GamePreview` 拿不到 sessionId 就不会发 `/preview` 请求；
- 但 UI 还会显示 loading，导致“假 loading”。

修复后：

- 项目接口会返回当前可复用 session 信息；
- 项目页加载时恢复 `previewSessionId` / `activeCodexTurn`；
- `GamePreview` 在没有 session 时直接显示 unavailable，而不是无限 loading。

### 6.2 preview runtime 把错误 URL / 404 误判成成功

之前的问题：

- preview port 与真实 server 进程存在错位/冲突可能；
- `waitForPreviewReachable()` 曾经会把某些非 5xx 响应当成“可达”；
- 结果是返回给前端的 preview URL 实际上可能是 404，但 UI 仍然当成功；
- 用户看到的就是白屏。

修复后：

- supervisor reuse 更严格；
- 健康检查更严格；
- restart 时处理 supervisor/preview 相关端口更谨慎；
- 只有真正健康的 preview URL 才会返回给前端。

### 6.3 现在暴露出来的新问题不是 runtime 掉文件，而是模板缺失入口

这一步其实是好事，因为它说明系统不再“错误地把坏项目跑起来”，而是能明确报出：

- `preview_entrypoint_missing`

这帮助我们最终锁定：

> 当前默认模板本身不完整，是后续 preview 启动失败的结构性根因。

---

## 七、模板修复：按方案 A 从源头补齐完整可运行壳

用户最终选择了：

> **方案 A：从模板层面补齐完整工程，不依赖 runtime 自动补壳。**

这是最合理的方向，因为：

- 模板决定了 durable v1 的初始结构；
- durable version 本来就应该保存源码/config；
- preview runtime 应该“启动项目”，而不是“猜测项目长什么样”。

### 已做的模板补齐

针对 `sample/react_pixijs`，已补齐：

- `index.html`
- `main.tsx`
- `vite.config.ts`
- `tsconfig.json`
- 扩展 `package.json`

并保留原有结构：

- `App.tsx`
- `styles.css`
- `game/MainScene.ts`
- `game/entities.ts`

没有强行改成 `src/` 结构，而是做了最小增量壳，保持当前代码布局兼容。

### 模板补齐后的 `package.json`

现在默认模板的 `package.json` 已具备：

- `type: module`
- `scripts.dev`
- `scripts.build`
- `scripts.preview`
- `react`
- `react-dom`
- `vite`
- `typescript`

因此新 seed 的项目将不再只是“源码片段集合”，而是**可直接启动的前端工程**。

---

## 八、为什么模板补齐与多版本管理完全兼容

这是本轮决策里最关键的架构确认之一。

### 8.1 durable versions 里允许存什么

durable version 里本来就应该存：

- 源码
- 配置
- manifest
- 资源

而本次新增的这些文件：

- `index.html`
- `main.tsx`
- `vite.config.ts`
- `tsconfig.json`
- 增强后的 `package.json`

全都属于：

> **源码/配置层**

因此它们理应进入 durable version，不会破坏 append-only history 语义。

### 8.2 durable versions 里不应存什么

仍然不应进入 durable 的是：

- `node_modules`
- `.next`
- `dist`
- build cache
- preview 运行日志
- runtime daemon 状态

这条边界本次没有改变。

### 8.3 restore / materialize / history preview 是否会被影响

不会。

因为：

- restore 本来就是 whole-version copy-forward；
- materialize 本来就是按 durable version 把文件写回 workspace；
- 历史预览本来就是从 durable version 恢复到独立只读 workspace。

现在只是 durable 里多了几个本就应该存在的工程入口文件，
不会破坏这些操作，反而会让 preview 更像“恢复一个完整工程”。

---

## 九、当前还存在的问题 / 风险点

下面这些是现阶段仍需注意的点：

### 9.1 需要确认生产环境实际使用的是 repo sample 还是 blob sample

当前代码里 `copySampleToProject()` 的逻辑是：

- 优先使用 blob 里的 `samples/<template>`
- 如果 blob 为空，再 fallback 到 repo 本地 `sample/<template>`

这意味着：

> 如果线上/部署环境已经有一份旧的 blob sample，
> 那么只改 repo 里的 `sample/react_pixijs` 还不一定能立刻影响新项目创建。

这是目前最需要确认的部署风险点。

### 9.2 当前已存在项目不会自动获得新模板

模板补齐会影响：

- 新创建的项目

但已经在模板修复之前创建的项目，仍然保持旧的 durable v1 文件结构。

这意味着：

- 旧项目依然可能缺 `index.html` / `main.tsx`
- 旧项目是否需要单独补壳/迁移，后续还要决定

### 9.3 preview runtime 还有继续验证的价值

虽然 session 恢复和 404 误判问题都已经被针对性修过，
但 runtime 这条链路仍然复杂，特别是在：

- 反复 apply
- 频繁切 tab
- 历史版本 preview 与 live preview 来回切换
- 长时间运行后的 stale process / stale tunnel 状态

这些场景下，仍值得继续观察。

### 9.4 文档与历史说明里仍有 Sandpack 遗留描述

运行时预览已经往 Box 迁移了，
但仓库里仍然有：

- `CHANGELOG.md`
- `plan.md`
- 历史目标文档
- 某些注释/表述

继续保留 Sandpack 的旧描述。

这不会直接造成运行错误，但会带来认知混乱。

---

## 十、当前最推荐的后续动作

### 10.1 先验证“新项目创建后模板是否生效”

这是当前最关键的验证点。

建议用一个全新项目测试：

1. 新建 Codex 项目
2. 看初始 workspace 是否已经包含：
   - `index.html`
   - `main.tsx`
   - `vite.config.ts`
   - `tsconfig.json`
   - 新版 `package.json`
3. 看 `/preview` 是否还会报 `preview_entrypoint_missing`

如果这一步通过，说明：

> 模板补齐已经从源头修复了新项目 preview 启动问题。

### 10.2 再决定是否处理旧项目迁移

如果确认新项目已经正常，下一步才值得决定：

- 旧项目要不要自动补壳
- 还是手动/按需迁移

### 10.3 继续收敛 preview runtime 的边界条件

建议继续重点观察：

- 频繁 apply 后 preview 是否稳定
- 切换 versions / code / chat 后 session 是否仍能恢复
- 历史版本 preview 是否与 live workspace 完全隔离

---

## 十一、最终总结

本轮工作已经把问题从一个混乱的“右侧预览总是坏”逐步拆解成了几个明确层次：

1. **Sandpack 不是当前正确方向**，因为网络/运行链路不稳定；
2. **Upstash Box Preview 是合理方向**，但需要清晰区分 live workspace 与 durable history；
3. **retry 版原先的 durable-only preview contract 不是必须保留的祖传规则**；
4. **session 恢复和 preview runtime 误判**是导致 loading / 白屏的重要中间 bug；
5. **真正的结构性根因**在于：默认模板 `react_pixijs` 原本并不是完整工程；
6. **按模板层面补齐完整可运行壳**，是当前最正确、最干净、且与多版本管理兼容的解决方案。

如果后续新建项目已经能直接预览成功，那么这次迁移的主线就算真正跑通；
接下来处理的就不再是“根因不明的大问题”，而是更明确的历史项目迁移和 runtime 细节加固问题。
