# playmimi (mimo cloud)

闭源云端版 mimo（Vercel 部署），核心功能围绕 **Codex + Upstash Box/Preview** 实现“对话式改游戏 / 预览试玩 / 多轮编辑”。

## 本地开发

启动开发服务器：

```bash
npm run dev
```

浏览器打开：`http://localhost:3000`

## 已完成清单

- OAuth 登录已可用（可通过 OAuth 获取 Codex 执行所需凭证/额度）。
- 可自动接入 **Upstash Box**，并在首次登录新 Box 时自动解压/初始化 Codex 框架与运行所需文件。
- 已将核心“设计/规划”能力 **tool skill 化**：
  - 登录新 Box 时会自动注入 Codex 的 skill 库。
  - 说明：写文件、编辑文件等已被 Codex 原生能力覆盖的技能除外（避免重复/冲突）。
- Codex 模式支持选择 **Plan / Build**：
  - Plan：chat-only / read-only（只聊天，不做危险写入；Apply 禁用）。
  - Build：dangerous full access（可在 workspace 产生可 apply 的改动）。
- Preview 已连接 **Upstash Preview**：支持浏览与试玩（Live/Historical 预览）。
- 支持多轮编辑并保留上下文（同一项目/会话可连续多轮修改，不丢 rollout 上下文）。

## 注意要点（非常重要）

- **OAuth 登录走 1455 端口**（与 opencode 一致）。
  - 因此进行 OAuth 登录时需要开启 **TUN 模式**，否则可能无法正确获得 token/额度。
- **登录完成后，生成游戏前建议关闭 TUN 模式**。
  - 否则 Clerk 等组件可能出现握手异常，影响后续登录态与功能稳定性。

## 未完成功能 / 已知问题

- 图片生成逻辑尚未完整移植。
- Preview 偶尔卡顿或白屏：出现白屏时建议刷新网页重试。
- 当前与 Codex 的对话采用“伪流式”输出（非真正 token stream），速度相对较慢。

## 术语速记

- **Plan / Build**：执行模式选择（安全边界：只读聊天 vs 危险写入）。
- **Upstash Box**：承载 Codex daemon/workspace 的运行环境。
- **Upstash Preview**：承载游戏预览运行时的环境。
