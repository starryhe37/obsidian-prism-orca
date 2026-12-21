# Obsidian Prism × PowerTools for Orca

[English](README.md) · [下载发布包](https://github.com/starryhe37/obsidian-prism-orca/releases/latest) · [联系接手维护](https://github.com/starryhe37/obsidian-prism-orca/issues/new)

> **招募维护者**
>
> 我不再参与后续开发和日常维护。如果你愿意接手，请在 [Issues](https://github.com/starryhe37/obsidian-prism-orca/issues/new) 里简单介绍你的维护计划和偏好的接手方式。你可以作为**协作者**负责维护，仓库仍保留在我名下。如果你愿意长期维护，也希望拥有仓库，我可以把**仓库所有权转给你**，自己退为协作者。
>
> [Orca 以仓库所有者作为插件发布者](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-catalog.md#publisher-names-and-trust)。已收录的仓库转让后，社区目录会暂停收录新版本，直到 Stably 确认变更。转让前我们会先和 Stably 确认是否需要重新上架。

这是基于两款 Antigravity 插件 [RMvdesi 的 Obsidian Prism](https://github.com/RMvdesi/obsidian-prism) 和 [WhiteBr1ck 的 agy-powertools](https://github.com/WhiteBr1ck/agy-powertools) 制作的 Orca 社区移植版。主题通过 Orca 官方插件 API 加载。聊天、统计和桌宠互动需要单独安装 Windows 本地增强。

## 语言

默认使用英语。安装聊天增强后，在左侧打开 **Obsidian Prism × PowerTools**，在页顶的 **Language** 选择语言。选择 **Follow Orca** 可跟随 Orca 界面语言变化。也可以从 Orca 插件原生设置中的 **Language · Chat enhancements** 指定偏好。支持英语、简体中文、繁體中文（台灣）、韩语、日语、西班牙语、法语、葡萄牙语（巴西）、俄语、土耳其语和德语。无可用译文时回退英语。聊天内容、Bot 名称和模型名称保持原样。Orca 渲染的清单字段使用固定文案。

## 安装选择

可在 Orca 的社区插件目录查找本插件，或从 GitHub 安装。也可按下文使用一个本地文件夹加载。两种方式任选其一，避免同时启用两份。若要在更新 Orca 后自动重新接入聊天增强，请使用同一个外部文件夹加载插件并运行安装器。

![Horizon 深色与折叠侧栏](images/cover.png)

## 本地使用

1. **先把插件与工作区放在 Orca 安装目录以外。** Windows 更新器可能清空整个安装目录，包括 `workspaces` 和 `.git`。本地增强会拒绝从安装目录内部接入。请在 Orca 开发插件目录中加载解压后的项目根目录。也可以用 `orca plugin dev load . --json`，查看并确认它请求的权限。插件使用 Orca 官方插件 API，包含深空和暖岩各自的深浅主题、配套终端与状态栏。
2. 安装本地聊天增强后，进入左栏「Obsidian Prism × PowerTools → 美化 → 外观与版面」，选择深空或暖岩，再独立选择深色、浅色或系统自动。仅安装主题时，可在 Orca 外观设置中分别选应用与终端主题。背景视频需关闭 **Reduce Visual Effects**，建议 **Background Opacity** 设为 0.35–0.65。
3. **可选本地聊天增强**已在 Windows Orca 1.4.314、1.4.316 上验证，需 Node.js 22.18+ 和可写安装目录。打开 Orca，保存草稿，运行 `Install.cmd` 后按 Ctrl+Shift+R。它备份并改写解包的渲染入口 `resources/app.asar.unpacked/out/renderer/index.html`，从 `resources/obsidian-prism-chat` 加载界面脚本。脚本拥有页面权限，请只安装信任的源码。不会改动 Orca.exe 或 app.asar。
4. 卸载增强可运行 `Remove.cmd` 再重载。若 Orca 无法启动，可执行 `node tools/chat-renderer.mjs remove "C:/Apps/Orca"`（替换为本机安装目录）。卸载插件和移除原生增强是两个独立操作。

## 跟随本机 Orca 更新

在左栏「美化 → 配置与更新」打开 **跟随 Orca 更新**。默认关闭，须先运行过本目录的安装器。安装记录只存放在本机的 `.horizon-local/follow.json`，包含目录、版本和校验值。不要共享这个文件。

- 开启开关和插件启动时都会检查。检查范围包括版本、入口、备份与增强文件。更新替换入口、同版本重装或缺少增强文件时，会按已确认的目录与源码重新接入。启动时如果窗口已经打开，状态栏显示「Reload Orca」时保存草稿再按 Ctrl+Shift+R。
- 兼容性判断从当前版本的入口查找实际引用的模块，检查聊天输入框、原生消息滚动区和工作区接口。兼容的 1.x 稳定版可复用同一插件。Bot 跳转优先使用侧栏，未找到唯一的可用接口时不猜测。跨主版本、缺少必要接口、源码或已安装文件被外部修改时停止自动写入。
- 此开关只维护本机的聊天增强。它不会备份工作区、迁移仓库或自动确认新增权限。
- 不兼容会停止并在状态栏提示。用 `orca plugin logs local.obsidian-prism-orca --json` 查看原因。升级后的卸载恢复新版入口，绝不手动覆盖旧版备份。
- 备用方式是通过 `Horizon.cmd` 启动，或运行 `Horizon.cmd "C:/Apps/Orca"` 指定位置。它在启动前用本地文件检查并安装增强，检查失败仍允许开启 Orca。无网络下载、常驻服务或系统计划任务。卸载后请使用 Orca 自己的快捷方式。

## 聊天与 PowerTools

- 在左边栏打开 **Obsidian Prism × PowerTools**，标题后的「工具 / 美化」可以切换页面。也可以在概览中悬停「插件」，选择本插件后点击「打开工具与美化」。加载本地增强后，原插件详情保留简介、权限与启停。
- 输入框常驻不透明渐变，鼠标靠近 120 像素内逐渐出现边缘光。在模型选择器悬停或点击「查看用量明细」，先查看 Orca 已提供的额度和会话用量，再点「打开完整统计」查看分模型与子智能体用量。未返回的数值以 — 表示。上下文和速率与模型选择器同行，估算来源在悬停提示和详情里标明，不能作为账单。旧消息缺少模型标记时单列，不按当前模型回填。新回复可在生成时按当时选中的模型归类，刷新后只保留宿主提供的信息。
- 顶栏的概览按钮控制面板开合。项目聊天的交接、拆分和设置收在顶栏「窗格操作」内。Bot 聊天在同一位置提供「聊天操作」菜单。消息跳转圆点在左，原生滚动条贴聊天区最右边。固定概览只给消息内容和输入区留白。概览的三点菜单可自定义分区。在「美化 → 外观与版面」中可选默认或稍大图标。
- 「工具 → 设置 → 协作星图」可指定最多 10 个本机 Bot，留空自动选取。空闲时最多 10 颗无名小星，工作或通信时最多同时展示 5 颗大星球（含工作中的主聊），各有独立的隐形轨道。点击 Bot 星球或星星前往会话。任务进度优先显示 Orca 的清单，展开可见派发关系、回复状态及模型与 Bot 列表，星图筛选不影响列表。
- 连接线按发送方着色。打开概览时，从已加载消息中识别最近 24 个本机请求，通过 `bots.request.outcome` 核对送达和结束状态。用 `agentSession.history` 读取对应收件会话末尾 64 项，等待期间查找转派，先收到确认时再跟踪 90 秒。已完成的本轮请求可回查一次。回复沿反向短暂流动。仅在内存使用请求与会话标识、时间和状态，不保存正文。关闭概览即停止轮询。跨设备、未送达或无法确定双方的请求不显示连线。
- 「工具」展示当前加载的对话、任务、用量与工具分布。趋势图、热力图和模型时间线支持按模型筛选。缺少上下文分类时，单独列出按已加载文字估算的构成。最近 200 条事件可筛选，关闭「会话事件」可停用。上下文余量来自 Orca 会话，与账号额度分开。未保存聊天日志。
- 「美化」可选深空、暖岩和自设定三种配色，深空与暖岩同时设置 Orca 两套应用与终端主题，编辑器改为使用应用主题。自设定仅调整聊天和插件界面。明暗模式、背景不透明度和「减少视觉效果」也会更新 Orca。背景不透明度同时影响终端和聊天背景，输入框始终保持不透明。关闭或重载窗口前，可用「还原本次外观修改」撤销本窗口的更改，保留之后在 Orca 中手动改过的值。「聊天桌宠」的预览下方可选上阵成员，调整虎鲸、披风、栖息地与面板效果。支持点击跳跃和拖动。可选原生组合桌宠在 `pets/prism-trio`。
- 「美化 → 节日氛围」开启后，仅在输入框上沿显示窄景。冬季、春节和圣诞共享覆雪大树、灌木和轻摆的秋千，春节加上灯笼与财神，圣诞还会出现星星、彩灯和礼物，指针移入输入框或其上沿才会飘雪，离开即停。其他季节显示不同颜色的树、秋千与草地。场景按本地日期在零点切换，预览选择不改变聊天。按 3、6、9、12 月划分季节。春节、端午、七夕和中秋使用系统 ICU 农历，跳过闰月。复活节采用西方公历算法，感恩节为 11 月第四个星期四。地球日、万圣节和圣诞节按固定月日。每个节日从前 13 天到后 2 天，当天优先，其次选窗口开始最晚者，同日中国节日优先。
- `test/preview.html` 使用示例会话和真实组件渲染。可切换 #dark、#light、#overview、#events、#skin 和 #forest。图片不含用户聊天记录。

[浅色预览](images/preview-light.png) · [概览](images/preview-overview.png) · [事件](images/preview-events.png) · [美化](images/preview-skin.png) · [节日森林](images/preview-forest.png) · [桌宠与栖息地](images/preview-pets.png)

## 项目与许可

- 上游项目：**Obsidian Prism** — `@RMvdesi / RMvdesi/obsidian-prism`（Copyright (C) 2026 RMvdesi；上游运行包版本 v1.0.9-beta.2）
- 原作者与仓库署名：**RMvdesi / obsidian-prism**（<https://github.com/RMvdesi/obsidian-prism>）
- 移植信息：**2026-12-19** 移植为 Orca 官方插件 API 版本（`obsidian-prism-orca` 0.1.0 / manifestVersion 2 / trusted-worker / sandboxed-ui panel）。主要 Orca 改造：以 `src/worker.ts` + `panel/` 原生 ES modules 重写宿主集成；移除 CDP 注入、守护进程/侧车与 Antigravity 私有 DOM 选择器；新增 Orca 主题/终端主题映射、状态栏与命令、五态聚合与 done 脉冲、右侧栏微缩景箱（WebGL2 光幕、字符波纹、桌宠、贴壁试管、边框流光）以及纯 Node 程序化背景与图标生成器；桌宠/水波/光幕算法移植自上游并保留原署名。
- 上游许可：**GPL-3.0-only**（含 Section 7 归属要求）；本插件沿用 **GPL-3.0-only**。`LICENSE` 在 GPL-3.0 原文前增加了修改声明（GPL 正文保持原样），`THIRD_PARTY_NOTICES.md` 保留上游全部第三方声明并追加 Orca 移植修改说明。
- 上游组件声明：Obsidian Prism 吸收了若干 MIT 许可的开源组件（`0DNANCY/agy-claude-style` 等），其原始版权与 MIT 许可声明原样保留在 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) 中。**原发行包未附带独立的 `NOTICE` 文件，本移植也不依赖或引用任何单独的 `NOTICE` 文件**；许可与归属声明以本仓库的 `LICENSE` 与 `THIRD_PARTY_NOTICES.md` 为准。
- 本插件是独立开源项目，与 Google LLC / Antigravity 无关联；原插件中面向 Antigravity 的 CDP 注入、守护进程、侧车与私有 DOM 选择器**均未搬运**，主题使用 Orca 官方插件 API。聊天、概览和系统外观联动依赖本地增强与 Orca 渲染进程的内部接口，版本升级后需要复核。

## 插件设置

在「美化 → 聊天桌宠」调整成员和栖息地，在「美化 → 交互与动效」调整输入框光效。旧版独立舞台已取消注册。

| key | 类型 | 默认 | 说明 |
|---|---|---|---|
| `language` | string enum | `en` | 选择 11 种语言之一，或用 `auto` 跟随 Orca |
| `activeTheme` | string enum | `obsidian-horizon` | 深色或 horizon-light |
| `motion` | string enum | `auto` | `auto`（跟随系统）/ `on` / `off` |
| `showMascots` | boolean | `true` | 显示聊天桌宠，独立于原生宠物 |
| `activeMascots` | string enum | `k,d,w` | 从 15 种桌宠阵容中选择 |
| `orcaWhale` | boolean | `false` | true：Orca 黑白虎鲸眼斑 + 棱镜水花；false：Deepy 蓝鲸 |
| `showHabitats` | boolean | `true` | 11 种时段栖息地摆件 |
| `rainbowCoat` | boolean | `false` | 猫猫彩虹披风 |
| `followUpdates` | boolean | `false` | 升级后检查本机聊天增强 |
| `overview` | boolean | `true` | 侧栏概览 |
| `expandStats` | boolean | `false` | 默认展开会话详情 |
| `edgeGlow` | boolean | `true` | 靠近侧栏时亮起 |
| `eventLog` | boolean | `true` | 在会话页显示事件 |

## 验证

```sh
node tools/build-themes.mjs
node tools/generate-backgrounds.mjs --verify
node test/run-tests.mjs
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
```

通过本地静态服务器打开 test 目录下的 native-browser、rig-browser 和 stage-browser 三个 HTML 页面，检查 PASS。生成背景需本机 FFmpeg 支持 libx264 和 libwebp，可通过 FFMPEG_PATH 指定，不会覆盖截图封面。
