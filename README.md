# Obsidian Prism × PowerTools for Orca

[简体中文](README.zh-CN.md) · [Download a release](https://github.com/starryhe37/obsidian-prism-orca/releases/latest) · [Community catalog](https://www.onorca.dev/plugins/starryhe37/obsidian-prism-orca)

> **Maintainer wanted**  
> I am stepping away from development and maintenance. If you would like to take over, [open a GitHub issue](https://github.com/starryhe37/obsidian-prism-orca/issues/new) and describe what you would like to maintain. I will coordinate the handover there and invite the incoming maintainer as a repository collaborator.

> **招募维护者**　我不再参与后续开发和维护。有意接手的朋友请在 [Issues](https://github.com/starryhe37/obsidian-prism-orca/issues) 联系我，我会邀请接手者成为仓库协作者，由其负责后续维护。

This independent community port brings together two Antigravity plugins, [RMvdesi’s Obsidian Prism](https://github.com/RMvdesi/obsidian-prism) and [WhiteBr1ck’s agy-powertools](https://github.com/WhiteBr1ck/agy-powertools). It pairs editor and terminal colors with an optional Windows chat interface for watching bot handoffs, checking usage by model and customizing the composer.

![Dark chat with a task list, active bot handoffs and a seasonal scene above the composer](images/cover.png)

## Choose what to install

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

Reports use the loaded portion of the conversation. Missing output may be estimated from visible text. Missing input is excluded. Subagents are shown separately to avoid double counting. These figures can differ from your bill. Translation and reporting do not send conversations to a translation or analytics service.

[Light mode](images/preview-light.png) · [Event filters](images/preview-events.png) · [Appearance](images/preview-skin.png) · [Four seasons and nine holidays](images/preview-forest.png) · [Pets](images/preview-pets.png)

## Source and credits

The initial Orca port was made on 2026-12-19. The combined work is licensed under [GPL-3.0-only](LICENSE). [RMvdesi/obsidian-prism](https://github.com/RMvdesi/obsidian-prism) provides the visual foundation. [WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools) provides the reference for usage tools and MIT-licensed UI components. See [third-party notices](THIRD_PARTY_NOTICES.md) for the original credits, license texts and modifications. This independent community project has no affiliation with or endorsement from Google, Stably or the upstream authors.

本项目通过 Orca 官方插件 API 提供主题。原发行包未附带独立的 `NOTICE` 文件，相关许可和署名见 [第三方声明](THIRD_PARTY_NOTICES.md)。
