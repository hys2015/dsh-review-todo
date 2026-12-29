<div align="center">

<h1>复核待办本 · dsh-review-todo</h1>

<p><strong>把复核时冒出来的问题，变成 agent 的待办队列</strong></p>
<p>划词采集 · 提问分组 · 批量交办 · 自动归档 · 归档汇总 · DSH &amp; DS Bot 双界面原生适配</p>

<p>
  <a href="https://github.com/hys2015/dsh-review-todo/releases/tag/v0.5.1"><img alt="version" src="https://img.shields.io/badge/version-0.5.1-4D6BFE?style=flat-square"></a>
  <img alt="DSH compatibility" src="https://img.shields.io/badge/DSH-%3E%3D0.3.0--rc.2-4D6BFE?style=flat-square">
  <img alt="DSH and DS Bot dual UI" src="https://img.shields.io/badge/UI-DSH%20%2B%20DS%20Bot%20%E5%8F%8C%E5%85%BC%E5%AE%B9-4D6BFE?style=flat-square">
  <img alt="zero token injection" src="https://img.shields.io/badge/Token%20%E6%B3%A8%E5%85%A5-0%20%E5%BC%80%E9%94%80-2ea043?style=flat-square">
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-green?style=flat-square"></a>
  <a href="https://github.com/hys2015/dsh-review-todo/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/hys2015/dsh-review-todo?style=flat-square&color=4D6BFE"></a>
</p>

<p>
  <a href="#快速安装">快速安装</a> ·
  <a href="#为什么选它">为什么选它</a> ·
  <a href="#ds-bot-双界面兼容">DS Bot 双界面兼容</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#60-秒上手">60 秒上手</a> ·
  <a href="#常见问题">常见问题</a>
</p>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/panel-light.png">
  <img src="docs/screenshots/panel-overview.png" alt="复核待办本面板总览" width="480">
</picture>

<p><sub>「全部」页签：同一提问下的记录合并成组，默认单行浏览；已归档分组带徽标排在末尾（自动适配深浅色主题）</sub></p>

</div>

复核代码时，看到疑点就问、问完接着看——别让「等 agent 回完再继续」打断你的思路。
**复核待办本**把你划选过的回答、当时的提问、要改的地方收进右侧待办本；攒够一批后勾选发送，让当前会话的 agent 一次改完；全部完成后自动归档，还支持一键汇总复盘。

```text
① 划词收藏           →   ② 整理备注            →   ③ 批量交办             →   ④ 归档 & 复盘汇总
选中回答一键记入           按提问合并、单行浏览         勾选多条一次发给 agent        全完成自动归档，一键汇总复盘
```

## 快速安装

要求：DSH `>=0.3.0-rc.2 <0.4.0-0 || >=0.4.0-rc.1 <0.5.0-0`（在 DSH `0.3.0-rc.4` / `0.4.0-rc.1` 的原生界面与 DS Bot 界面实测验证）。纯 JS 零编译依赖，无需构建授权。

**方式一：图形化安装（桌面应用 / Web 设置页，推荐）**

打开 `设置 → 插件 → 添加插件`，填入固定版本（已验证 `0.5.1`）：

```text
github:hys2015/dsh-review-todo#v0.5.1
```

**方式二：命令行安装**

```sh
# 桌面端（DeepSeek Harness Desktop / DS Bot 桌面版）
dsh plugin --profile desktop add github:hys2015/dsh-review-todo#v0.5.1

# Web 端（dsh web）
dsh plugin --profile web add github:hys2015/dsh-review-todo#v0.5.1
```

<details>
<summary>更多安装方式（跟随 main 最新版 / 本地源码开发安装 / 历史版本）</summary>

跟随 `main` 最新提交：

```text
github:hys2015/dsh-review-todo
```

本地目录开发安装：

```sh
dsh plugin --profile desktop add "file:<本仓库路径>"
```

发行说明与历史版本见 [Releases](https://github.com/hys2015/dsh-review-todo/releases)。

</details>

> [!TIP]
> **安装后 2 步生效**
> 1. **重载插件**：重启 DeepSeek Harness，或在「设置 → 插件」把「复核待办」关闭再打开（让宿主加载 `dsh.client`）。
> 2. **确认入口与 DS Bot 授权**：若 **DS Bot** 弹出「需要重新批准」，在「设置 → 插件」点击批准即可（DS Bot 授权闸门按内容指纹校验，首次安装或升级内容变化后需本人确认）；刷新页面后，**DSH 原生界面**在右侧栏标签页打开，**DS Bot 界面**点击屏幕右缘竖排「复核待办」浮标即可呼出抽屉。

## 为什么选它

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>DSH 原生 + DS Bot 双界面全兼容</h3>
      <p>DS Bot 接管了右侧栏与划词菜单，不少常规 DSH UI 插件切过去会「隐身」。本插件同时适配两套界面：原生走右侧栏与划词插槽，DS Bot 自动切到右缘浮标抽屉与消息划词浮条，切界面即无缝切换。</p>
    </td>
    <td width="50%" valign="top">
      <h3>不打断复核节奏，上下文自动补全</h3>
      <p>边看代码边问 agent，遇到要改的地方先划词记下继续往下看；宿主自动从会话事件流反查当时的原始提问、工作区与会话标题，同一会话重复划选自动去重。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>按提问合并，默认单行高密浏览</h3>
      <p>同一会话、同一提问下的多条记录合成一张组卡，工作区与会话只在组底展示一次；每条记录默认单行摘要（带备注铅笔标记），点击才展开引用与「要改的」输入框，手风琴式切换不杂乱。</p>
    </td>
    <td width="50%" valign="top">
      <h3>攒一波一次交办，可按需省去原提问</h3>
      <p>勾选待处理项，合并成一条带编号的结构化消息发给当前会话 agent；发送按钮左侧提供「附带原始提问」开关（本地记忆），需要精简上下文时一键关闭。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>全完成自动归档 + 归档一键复盘汇总</h3>
      <p>同一提问下任务全部完成后自动触发归档动画并移入「归档」页签（重开或新增自动解档）；在归档页签可单条或整组勾选，一键发到主对话让大模型汇总复盘，不改变归档状态。</p>
    </td>
    <td width="50%" valign="top">
      <h3>零 Token 注入，数据完全留在本地</h3>
      <p>不注册 agent 工具、不向系统提示词注入任何内容，平时 <strong>0 token 开销</strong>；无网络请求、无遥测，数据以纯 JSON 原子落盘于 <code>~/.dsh/storages/dsh-review-todo/items.json</code>，随时可备份。</p>
    </td>
  </tr>
</table>

**适合这样的你**：用 coding agent 写代码、再自己逐段复核的开发者；一次复核常攒下多个小问题、不想边看边等的团队；同时或长期使用 **DeepSeek Harness / DS Bot**（桌面端或 Web 端）的用户。

## DS Bot 双界面兼容

在 DSH 桌面端的 **DS Bot** 界面（`data-bt-layout`）里，右侧面板及其「+」菜单由 DS Bot 自己接管（固定为详情 / 浏览器 / 终端 / 文件 / 开始页），划词工具条也是 DS Bot 自绘，因此 DSH 的 `sidebarRightTabs` 与 `conversation.chat.selection-actions` 插槽都不会渲染。

`dsh-review-todo` 不依赖任何私有 hack，通过官方 `shell.overlay` 插槽实测侦测界面形态，实现两套界面的完整闭环：

| 交互维度 | DSH 原生界面（Desktop / Web） | DS Bot 界面（`data-bt-layout`） |
| --- | --- | --- |
| **面板入口** | 右侧边栏「复核待办」标签页（同步注册 `+` 引导页条目） | 屏幕右缘竖排「复核待办」浮动标签（带实时待处理角标），点击滑出抽屉 |
| **划词采集** | 接入原生 `conversation.chat.selection-actions` 划词浮条 | 在 Bot 消息（`[data-bt-message-role]`）内选中文字时自动弹出「记入复核待办」浮条，自动避开输入框与插件区域 |
| **宽度与布局** | 跟随右侧栏宽度，极窄自动隐藏页签数量角标 | 抽屉左边缘可拖拽自由调宽（`300–900px`），选择自动记入 `localStorage` |
| **主题适配** | 优先读取宿主 `--dsw-*` 设计变量，跟随深浅主题 | 自动回退 `--bt-*` 主题变量，与 DS Bot 深浅色界面融为一体的配色 |
| **零冲突切换** | 检测到原生界面时，`shell.overlay` 自动静默不渲染浮标 | 仅在 DS Bot 界面可见时启用浮标与划词监听，不与原生插槽冲突 |
| **会话定位与发送** | 绑定当前会话 `sessionId`，经 `agent.followup` 发送 | 自动追踪主视图会话（`retainedBy.mainView`），同样直发当前 Bot 主对话 |

## 界面预览

| 点击记录展开操作与「要改的」备注 | 归档页签勾选并一键汇总到当前会话 |
| :---: | :---: |
| <img src="docs/screenshots/panel-expanded.png" alt="点击记录展开回答引用、要改的备注和操作" width="380"> | <img src="docs/screenshots/panel-archive-summary.png" alt="在归档页签勾选记录并汇总到当前会话" width="380"> |

<details>
<summary>更多截图：独立「归档」页签 &amp; 浅色主题</summary>

| 独立「归档」页签 | 浅色主题总览 |
| :---: | :---: |
| <img src="docs/screenshots/panel-archive.png" alt="归档页签只显示已归档的提问分组" width="380"> | <img src="docs/screenshots/panel-light.png" alt="复核待办本浅色主题总览" width="380"> |

</details>

## 60 秒上手

1. **安装并重载**：按上方 [快速安装](#快速安装) 装好插件，重载后打开任意会话（DS Bot 下如提示重新批准，先点击批准）。
2. **划词记入**：在助手回答里划选一段文字，点浮出的 **记入复核待办**。
3. **补充备注**：打开「复核待办」面板（原生右侧栏标签页 / DS Bot 右缘浮标），点击某条记录展开，在「要改的」里写清楚希望 agent 怎么改（失焦自动保存）。
4. **批量交办**：重复第 2–3 步攒一波；勾选待处理记录（可跨组勾选，或点底栏「全选本组待处理」），再点 **发送到当前会话**。
5. **完成归档**：agent 处理完后点对应条目的 **标为已完成**；同一提问下的任务全部完成后，整组播放动画并自动归档。
6. **可选复盘**：切到 **归档** 页签，勾选单条或整组记录，点 **汇总到当前会话**，让大模型帮你整理总结。

### 发给 agent 的消息长什么样

勾选两条待处理项点击发送，当前会话的 agent 会收到一条合并后的用户消息：

```text
我在复核时记了下面 2 条待处理事项，请一起处理：

1. 我的提问：为什么这里要加锁？
   回答引用：因为两个线程会同时写这个 map，所以要加锁。
   要改的：改成用 sync.Mutex

2. 我的提问：这里要不要判空？
   回答引用：参数可能为空，直接调用会 panic。
   要改的：在入口处判空并返回错误

请逐条处理并简要说明每条的改动，编号与上面一致；改动要落到代码或文件里，而不只是解释。做完后告诉我哪些编号已经完成。
```

取消底栏的 **附带原始提问** 后，消息会省略每条记录的 `我的提问` 行，只保留「回答引用」和「要改的」。

<details>
<summary>查看「归档汇总」发给大模型的消息示例</summary>

```text
我在复核时已经完成了下面 2 条事项，请把它们汇总成一份简要总结（按提问归并，说明每项的结论或改动，并指出值得注意的地方）：

1. 我的提问：为什么这里要加锁？
   回答引用：因为两个线程会同时写这个 map，所以要加锁。
   要改的：改成用 sync.Mutex

2. 我的提问：这里要不要判空？
   回答引用：参数可能为空，直接调用会 panic。
   要改的：在入口处判空并返回错误

请用简洁的分点总结，编号与上面一致，不要遗漏任何一条；只做汇总，不需要修改代码。
```

</details>

## 功能详解

- **划词采集与上下文反查**：划选回答文字即可记入，宿主从会话事件流自动反查产生该回答的原始提问、工作区、会话标题与时间；同一会话重复选中同一段回答自动去重。
- **按提问分组与单行浏览**：同一会话 + 同一提问下的记录合成一张组卡，工作区和会话只在组底显示一次（不同会话的相同提问不会错误合并）；记录默认单行摘要（带备注铅笔标），点击手风琴式展开引用与操作；组头提问两行截断可展开；提供 **全部 / 待处理 / 已发送 / 已完成 / 归档** 五页签筛选、全文搜索与「仅当前工作区」过滤；勾选跨组保留，组头显示「已选 N」，底栏「全选本组待处理」只作用于当前展开记录所在的组。
- **批量交办与「附带原始提问」开关**：勾选待处理项一次合并成带编号消息发给当前会话 agent；发送按钮左侧的「附带原始提问」默认勾选并持久化到本地，取消后精简消息只发回答引用与「要改的」；发送成功后条目自动流转至「已发送」。
- **完成与自动归档**：备注失焦自动保存，删除需二次确认；同一提问下所有任务均标记「已完成」后整组自动归档（触发卡片缩放高亮 +「已归档」徽标弹入动画，非「全部」页签先短暂淡出离场）；重新打开任一条或给同一提问新增记录时整组自动取消归档；历史已全部完成的旧记录会在读取时自动补归档。
- **归档复盘与大模型汇总**：「归档」页签支持展开单条勾选、组头复选框整组全选与底栏「全选本组归档」；点击 **汇总到当前会话** 让大模型按提问归并总结，只读汇总不改代码、不改变归档状态，发送完成后清空归档选择；同样联动「附带原始提问」开关。

## 数据隐私与兼容性

### 数据与隐私

- **纯本地存储**：数据以原子写入方式落在 `$DSH_HOME/storages/dsh-review-todo/items.json`（默认 `~/.dsh/storages/dsh-review-todo/items.json`），不修改原会话；目前没有内置导出按钮，数据本身就是普通 JSON，可直接打开或复制备份。
- **同源路由鉴权**：客户端仅通过同源 `POST /dsh-review-todo/*` 与本机宿主通信，受宿主 `connection.requestRejection` 请求校验保护。
- **零后台开销**：不注册 agent 工具、不注入系统提示词、不发任何外网请求、无遥测；仅在你主动点击「发送到当前会话 / 汇总到当前会话」时，向当前会话发送一条用户消息。

### 兼容矩阵

| 项目 | 支持范围 / 说明 |
| --- | --- |
| DSH 版本 | `>=0.3.0-rc.2 <0.4.0-0 || >=0.4.0-rc.1 <0.5.0-0`（在 `0.3.0-rc.4` / `0.4.0-rc.1` 实测验证） |
| 运行端 | DeepSeek Harness Desktop（桌面端）、`dsh web`（Web 端） |
| 界面模式 | DSH 原生界面 + DS Bot 界面（自动侦测切换） |
| 安装形态 | 纯 JS Bundle，无 `postinstall` / 原生编译依赖 |

### 已知限制

- 批量发送与归档汇总依赖当前会话 agent 正在运行（`agents.get(sessionId).followup`）；会话未打开或未运行时会提示「当前会话不在运行中」。
- 自动归档按「同一会话 + 同一提问」分组；没有记录提问的待办各自独立归档。
- 发送后不会自动判定 agent 是否已改完，需要你手动点击「标为已完成」。

## 常见问题

**为什么 DS Bot 界面右侧栏「+」菜单里找不到「复核待办」？**
DS Bot 界面里的右侧面板和「+」菜单由 DS Bot 自己实现，菜单固定为内置的详情 / 浏览器 / 终端 / 文件 / 开始页，第三方插件无法加入。请使用屏幕右缘的竖排「复核待办」浮标；切回 DSH 原生界面时，它是右侧栏的一个标签页。

**首次安装或更新后，DS Bot 提示「需要重新批准」正常吗？**
正常。DS Bot 的授权闸门绑定插件内容指纹，首次安装或升级导致内容变化时都会要求你本人确认，在「设置 → 插件」点击批准即可。

**发送 / 汇总按钮是灰的怎么办？**
需要先勾选对应的待处理记录（或在「归档」页签勾选归档记录），同时确保当前有一个打开且 agent 正在运行的会话。

**怎么发送时不带「我的提问」？**
取消底栏发送按钮左边的「附带原始提问」勾选；该选择会记住在本地，下次发送或汇总继续生效。

**归档后去哪找？怎么取消归档？**
点筛选栏里的「归档」页签（或看「全部」页签末尾）；展开记录后点「重新打开」，整组会自动取消归档。给同一提问再记一条新记录也会自动取消归档。

**数据存在哪？如何备份？**
保存在 `~/.dsh/storages/dsh-review-todo/items.json`（若设置了 `DSH_HOME` 则位于 `$DSH_HOME/storages/dsh-review-todo/items.json`），直接复制该文件即可备份。

## 开发与测试

```sh
npm test
# 等价于 node --test test/store.test.js test/host.test.js test/client.test.js
```

| 路径 | 内容 |
| --- | --- |
| `index.js` | 宿主半区：`/dsh-review-todo/{list,add,update,remove,send,summarize}` 同源路由、反查提问与工作区、调用 `agent.followup()` |
| `lib/store.js` | 纯数据层：归一化、去重、状态迁移、自动归档 / 取消归档、批量提示词、归档汇总提示词、排序 |
| `client.js` | 客户端半区：右栏标签页、划词入口、DS Bot 浮标抽屉、面板界面与样式 |
| `test/` | 40 项测试：`store.test.js`（存储与提示词）、`host.test.js`（宿主路由全流程）、`client.test.js`（客户端注册与纯函数） |
| `docs/screenshots/` | README 界面截图（含深色 / 浅色总览、展开操作、归档与归档汇总） |

## 版本记录

- **0.5.1** 适配 DSH 0.4.0-rc.1，并新增系列化插件图标 `icon.svg`。
- **0.5.0** 新增归档汇总：归档页签可勾选已归档记录（支持整组全选），一键发到当前会话让大模型汇总，不改变归档状态。
- **0.4.1** 新增「归档」筛选页签，与全部 / 待处理 / 已发送 / 已完成并列；极窄面板隐藏页签计数。
- **0.4.0** 自动归档：提问下全部任务完成后整组归档、归档动画、旧数据自动补归档。
- **0.3.1** 发送按钮左侧新增「附带原始提问」选项，可省略原始提问。
- **0.3.0** 记录合并为单行、点击行内展开；提问分组卡片与组级来源展示。
- **0.2.x** 提问分组、两行折叠、默认浏览态与点击展开操作部件，支持 DS Bot 悬浮入口与面板宽度拖拽。
- **0.1.x** 初版：划词收藏、右侧栏待办面板、批量发送到当前会话、DS Bot 入口兼容。

## 参与贡献

如果你用起来顺手，欢迎点个 ⭐ Star；遇到问题或有改进想法，欢迎提 Issue / PR，也可以把它分享给同样「一边用 agent 写代码、一边逐段复核」的同事。

## 许可

MIT

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
