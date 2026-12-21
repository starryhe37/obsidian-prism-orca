# Obsidian Prism × PowerTools for Orca

[简体中文](README.zh-CN.md) · [Download a release](https://github.com/starryhe37/obsidian-prism-orca/releases/latest) · [Community catalog](https://www.onorca.dev/plugins/starryhe37/obsidian-prism-orca)

This independent community port brings together two Antigravity plugins, [RMvdesi’s Obsidian Prism](https://github.com/RMvdesi/obsidian-prism) and [WhiteBr1ck’s agy-powertools](https://github.com/WhiteBr1ck/agy-powertools). It pairs editor and terminal colors with an optional Windows chat interface for watching bot handoffs, checking usage by model and customizing the composer.

> **A note from the account owner**
>
> I’m a hobbyist with no professional software development background. I set the requirements and directed **GPTAstra 6.3**, which handled implementation, testing and publication of this Orca port. AI-generated code can contain mistakes. This project comes without warranty. Review the permissions and back up your work before installing the optional Windows integration, which modifies Orca’s chat interface.

**Privacy** · The plugin processes chat context and token usage locally. It does not upload them. [See what it reads and stores](#privacy-and-local-data).

**仓库所有者说明**　我没有专业软件开发背景。我提出需求，由 **GPTAstra 6.3** 负责本 Orca 移植版的开发、测试和发布操作。AI 生成的代码可能出错，本项目按现状提供，不作担保。插件在本机处理聊天上下文和 Token 用量，不会将这些数据上传到外部。[查看数据读取与存储说明](README.zh-CN.md#隐私与本地数据)

> **Maintainer wanted**
>
> I’m stepping away from development and maintenance. If you’d like to take over, [open an issue](https://github.com/starryhe37/obsidian-prism-orca/issues/new) with your plans and preferred role. You can maintain the plugin as a **collaborator** while the repository stays under my account. If you’re committing to long-term maintenance and would prefer **ownership**, I’m happy to transfer the repository to you and stay on as a collaborator.
>
> [Orca uses the repository owner as the publisher](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-catalog.md#publisher-names-and-trust). After a transfer, the community catalog pauses new versions of a listed plugin until Stably confirms the change. We’ll check with Stably before transferring to see whether a new listing is needed.

> **招募维护者**　我不再参与后续开发和日常维护。如果你愿意接手，请在 [Issues](https://github.com/starryhe37/obsidian-prism-orca/issues/new) 里简单介绍你的维护计划和偏好的接手方式。你可以作为**协作者**负责维护，仓库仍保留在我名下。如果你愿意长期维护，也希望拥有仓库，我可以把**仓库所有权转给你**，自己退为协作者。
>
> [Orca 以仓库所有者作为插件发布者](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-catalog.md#publisher-names-and-trust)。已收录的仓库转让后，社区目录会暂停收录新版本，直到 Stably 确认变更。转让前我们会先和 Stably 确认是否需要重新上架。

![Dark chat with a task list, active bot handoffs and a seasonal scene above the composer](images/cover.png)

## Choose what to install

**macOS** · The themes use Orca’s plugin API, but have not been tested on macOS. The optional chat integration and its installer currently support Windows only.

| Feature | What you need |
| --- | --- |
| Obsidian and Alabaster in light and dark mode, matching terminal colors and a status bar switch | Orca plugin, version 1.4.254 or later of Orca |
| Interactive pets, seasonal scenes, chat lighting, the bot overview and local reports | Separate Windows chat integration, Node.js 22.18+ and a compatible Orca 1.x installation with a writable renderer directory |

### Themes

Find **Obsidian Prism × PowerTools** in the Orca community catalog, or install it from [this GitHub repository](https://github.com/starryhe37/obsidian-prism-orca). Review the trusted worker and permission prompts before enabling it. Choose the app and terminal themes under **Settings → Appearance**. For animated backgrounds, turn off **Reduce Visual Effects** and try **Background Opacity** between 0.35–0.65.

For a local installation, extract the [release](https://github.com/starryhe37/obsidian-prism-orca/releases/latest) to a permanent folder **outside the Orca application directory**. An app update may replace everything inside that directory. Load the folder containing `orca-plugin.json` in Orca’s plugin development settings, or run `orca plugin dev load . --json` from it. Use one installation method at a time. The catalog and local copies have separate settings.

### Optional Windows chat integration

**Review the source before running the installer.** The script backs up and modifies Orca’s unpacked renderer entry at `resources/app.asar.unpacked/out/renderer/index.html`. It loads files from `resources/obsidian-prism-chat` with access to the chat page. It leaves the executable and `app.asar` untouched. This integration depends on internal Orca interfaces and may stop working after an update.

1. Extract the release outside the application directory. With Orca running, save drafts, run `Install.cmd`, then press **Ctrl+Shift+R** in Orca.
2. Open **Obsidian Prism × PowerTools** on the left. **Tools** shows session usage, per-model totals, event filters and tool activity. **Appearance** controls themes, motion, pets and seasonal scenes. The overview shows task progress and bot handoffs. The previews below use synthetic conversations.
3. To remove the chat integration, run `Remove.cmd` and reload. If Orca cannot start, use `node tools/chat-renderer.mjs remove "C:/Apps/Orca"` with your install path. Remove the integration separately before deleting the plugin.

**Follow Orca updates** is off by default. For automatic compatibility checks, load the plugin from the same external folder used for `Install.cmd`. The local receipt in `.horizon-local` belongs to that folder. Keep it private. Supported updates can restore the integration. Incompatible interfaces and unexpected file changes stop automatic writes. Save drafts before reloading. See [verification notes](VERIFICATION.md).

## Language

**English is the default.** Use **Language** at the top of the plugin page. Choose **Follow Orca** to track the current Orca interface, or pick a language independently. The preference is also available in Orca’s plugin settings under **Language · Chat enhancements**.

English · 简体中文 · 繁體中文（台灣） · 한국어 · 日本語 · Español · Français · Português (Brasil) · Русский · Türkçe · Deutsch

The chat integration uses bundled translations and falls back to English. The language switch covers the plugin's interactive chat controls, tools and appearance screens. Orca displays fixed manifest text in its own settings and directory. Messages, bot names and model identifiers stay as written.

## What the reports measure

![Usage by model, token totals, activity charts and heatmap](images/preview-overview.png)

Reports use the loaded portion of the conversation. Missing output may be estimated from visible text. Missing input is excluded. Subagents are shown separately to avoid double counting. These figures can differ from your bill.

[Light mode](images/preview-light.png) · [Event filters](images/preview-events.png) · [Appearance](images/preview-skin.png) · [Four seasons and nine holidays](images/preview-forest.png) · [Pets](images/preview-pets.png)

## Privacy and local data

**The plugin reads chat context and token counts on your device. It does not send messages, context, bot handoffs or usage figures to the author, analytics services or any other external destination.** Reports run locally and the interface translations ship with the plugin.

| When | What the plugin reads from Orca | Why |
| --- | --- | --- |
| Base plugin | Workspace and branch information, terminal IDs and titles, agent status and, when available, total token counts for up to 24 sessions in the workspace | Show status and activity. The base plugin does not need chat text for this. |
| Optional Windows chat integration | Messages loaded in the chat pane, including prompts, replies, timestamps, tool calls and results, task steps, file paths, attachment names and links. Loaded messages can extend beyond the visible screen. | Build the overview and estimate missing usage figures. Tool results may contain code or other sensitive text. |
| Context meter and reports | Model and session IDs, context size, used tokens, category breakdown, input, output, cache reads and writes, and generation timing. The usage popover also asks Orca for account limits. | Show context remaining, speed, cache use, quota and per-model totals when available. |
| Bot overview | Local bot names, IDs, chat lists and status. To trace handoffs, the overview checks up to 24 recent requests and can read the last 64 entries of each associated receiving conversation, including one you’re not viewing. | Identify who is waiting for whom. The tracker keeps identifiers, times and status in memory. Closing the overview stops polling. |

### Where the data lives

- **Orca manages the original conversations and usage records.** The plugin computes reports in memory and creates no separate chat archive or token database. The event view shows up to 200 recent entries. Turning off **Session events** hides that list. The context meter and reports can still read the loaded messages.
- **Preferences** live in Orca’s plugin and appearance settings and in the chat window’s local storage (`obsidian-prism.chat.v1`, `obsidian-prism.pinned`, `obsidian-prism.overview.hidden`). These include the IDs of bots you select for the map, the pin state and hidden sections.
- **Installation files** include the Windows installer’s local receipt in the plugin folder (`.horizon-local/follow.json`) and a renderer backup and manifest under Orca’s `resources/obsidian-prism-chat/`. The receipt contains paths, a version and a fingerprint. Keep it private. Orca may also keep plugin diagnostics such as settings or compatibility errors.

**What this covers.** Orca and your model provider handle normal chat requests, history, sync and quota checks under their own settings and policies. Copying a conversation places text on your system clipboard, which may sync across devices. Remove sensitive content from logs and screenshots before posting a public issue.

[Worker](src/worker.ts) · [Context and reports](native/overview.js) · [Usage and bots](native/metrics.js) · [Handoffs](native/orbit.js) · [Preferences](native/chat.js) · [Windows installer](tools/chat-renderer.mjs)

## Source and credits

This independent Orca port began on **2026-12-19**. The combined work is distributed under [GPL-3.0-only](LICENSE). The two Antigravity projects retain their respective copyrights and licenses.

| Upstream project and version used | Copyright and license | What this port adapted |
| --- | --- | --- |
| [RMvdesi/obsidian-prism](https://github.com/RMvdesi/obsidian-prism) · v1.0.9-beta.2 | © 2026 RMvdesi · [GPL-3.0-only](https://github.com/RMvdesi/obsidian-prism/blob/main/LICENSE) | Themes, ambient lighting, ripple effects and desktop pets |
| [WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools) · v2.20.12 | © 2026 WhiteBr1ck and contributors · [MIT](https://github.com/WhiteBr1ck/agy-powertools/blob/main/LICENSE) | Usage dashboard design and five components from `lib/native-ui.js` — `OverviewPinButton`, `FolderIcon`, `GitBranchIcon`, `Ring` and `SpeedIcon` |

See the [PowerTools MIT notice](THIRD_PARTY_NOTICES.md#agy-powertools-22012) and [full third-party notices](THIRD_PARTY_NOTICES.md) for the original credits and changes. This community project has no affiliation with or endorsement from Google, Stably or the upstream authors.

本项目通过 Orca 官方插件 API 提供主题。原发行包未附带独立的 `NOTICE` 文件，相关许可和署名见 [第三方声明](THIRD_PARTY_NOTICES.md)。
