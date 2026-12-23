# Live Bilingual Subtitles

**English** · [中文](README.md)

A free Chrome extension for watching videos and reading X in other languages. You bring your own API key.

**[Download the latest zip](https://github.com/sprocsw/live-bilingual-subtitles/releases/latest)** · Chrome on Windows, Mac and Linux

> **The menus and buttons are in Chinese for now.** This page tells you what each one does. You only need to change one setting to get English: click the extension icon and set **翻译成** (translate into) to **English**.

<p>
<img src="images/en-1-overview.webp" width="32%" alt="All features and the four install steps">
<img src="images/en-2-buttons.webp" width="32%" alt="Where each button sits on X">
<img src="images/en-3-settings.webp" width="32%" alt="What each setting does">
</p>

## What it does

| Where | Click | You get |
|---|---|---|
| Video on any website | 译 | Dual subtitles, on live streams too |
| Next to 译, once subtitles are on | 同 | A voice-over |
| X posts | 翻 | A translation, right under the post |
| X posts | 析 | The context, key points and stance |
| X posts | ↓ | The best-quality video or full-size images |
| X reply and post box | 改 | Your rough draft, cleaned up in the same language |
| X reply and post box | 英 | Your draft rewritten in natural English (other languages available) |

改 and 英 only change the text in the box. **They never post for you.** Subtitles you've already made are kept on your computer, so watching again costs nothing, and you can export them as SRT.

## Install (about 3 minutes)

1. Get `live-bilingual-subtitles-….zip` from the [download page](https://github.com/sprocsw/live-bilingual-subtitles/releases/latest) and **unzip it** somewhere you won't delete it.
2. Open `chrome://extensions` and turn on **Developer mode** in the top right.
3. Click **Load unpacked** and pick the **`extension`** folder from the zip.
4. The settings page opens by itself. Paste one API key and click **测试** (Test).
5. Click the extension icon and set **翻译成** to **English**.
6. Refresh any pages you already had open.

It's worth pinning the icon: click the puzzle piece in Chrome's toolbar, then the pin.

## Which API key?

**Translation needs a key.** If you only want one, take [Gemini](https://aistudio.google.com/apikey), which has a free tier. Downloading and copying posts work without a key.

| | Videos without subtitles, live streams | Videos that already have subtitles | X posts | Voice-over |
|---|---|---|---|---|
| Gemini | ✓ | ✓ | ✓ | Live only |
| OpenAI | ✓ | ✓ | ✓ | Live only |
| Qwen (Alibaba Cloud Model Studio) | ✓ | ✓ | ✓ | ✓ |
| Claude | | ✓ | ✓ | |
| DeepSeek, Kimi and others | | ✓ | ✓ | |

DeepSeek, Kimi and similar services go under **其他模型** (Other models). Any OpenAI-compatible address works too: pick **自己填地址** (Enter my own address).

You can also connect a ChatGPT account that has Codex, through a separate open-source program. OpenAI doesn't officially support this, and your account could be restricted. The steps and risks are in the [Chinese guide](README.md#有-codex-的可以不买-key).

## The menus in English

**Small window (click the extension icon)**

| Chinese | English |
|---|---|
| 翻译这个视频 | Translate this video |
| 没反应？改用整页声音 | Not working? Use the whole tab's sound |
| 翻译成 | Translate into |
| 双语 / 译文 / 原文 | Both languages / translation only / original only |
| X 帖子按钮 | Buttons on X posts |
| X 写回复时帮忙 | Help when writing on X |

**Settings page (the icon in the top right of the small window)**

| Chinese | English |
|---|---|
| 看视频 | Video: language, text size, position |
| 刷 X | X: buttons, drafts, which model to use |
| 用量和字幕 | Usage and saved subtitles |
| 高级 | Advanced: provider order, sound source |
| 更多 Key 选项 | More key options |

## Before you use it

**Cost**
- The extension is free. **You pay the API providers yourself.** Prices and usage shown in the extension are estimates, so go by your bill, and set a spending limit with each provider.
- It assumes your Gemini key is on the free tier. **If your key is linked to a paid account, open 更多 Key 选项 and turn off "Gemini Key 是免费层"** (Gemini key is free tier). Otherwise it always uses that key first.
- If you add several keys and one stops working, it switches to the next one, which may cost money there. Untick any you don't want under 高级.

**Keys**
- Keys are stored unencrypted in your browser on this computer. **Don't enter them on a shared computer.**
- **Never send anyone an `extension` folder that has `keys.local.json` in it with your keys.** Share the link to this page instead.

**Privacy**
- There is no server of mine and no data collection.
- The sound, subtitles, posts and images you translate go straight to the AI provider you picked. Google may use free-tier Gemini content to improve its products.
- To fetch long posts, conversations and download links, the post's ID is sent to [FxTwitter](https://github.com/FxEmbed/FxEmbed), a third-party service.
- **Don't use it on private or confidential calls and videos.**

**Everyday use**
- **Don't move or delete the unzipped folder**, or the extension stops working.
- It doesn't update itself. Download the new version, replace the old folder's contents, then click reload in `chrome://extensions`. Your keys stay.
- AI mishears, mistranslates and misreads. Check the original when it matters.
- Videos and images belong to their creators. Ask before you repost them or use them commercially.
- When X changes its layout, the buttons may stop working until the next update.

## Questions

<details><summary>I can't find 译 on a video</summary>

Refresh the page, then move the mouse over the video. On X, YouTube and Bilibili it's in the player's control bar. On other sites it's in the video's top right corner. If it still isn't there, click the extension icon and start from the small window.
</details>

<details><summary>I clicked it and got no subtitles</summary>

There's usually a message on the video. Most often the key is wrong, out of credit, or can't connect. Click 测试 (Test) next to the key in settings. Some sites don't allow access to the video's sound: click 改用整页声音 in the small window.
</details>

<details><summary>Does it work on Windows, Edge or phones?</summary>

It installs on Windows, and nothing in it is Mac-only, but so far I've only fully tested it in Chrome on a Mac. If something breaks on Windows, please [tell me](https://github.com/sprocsw/live-bilingual-subtitles/issues). Edge uses the same extension format and should work, but I haven't tried it. You need Chrome 116 or newer. Phones, Safari and Firefox aren't supported.
</details>

<details><summary>Has it been tested in English?</summary>

Mostly it's been tested translating into Chinese. Translating posts, subtitles and drafts into English works in my checks. The English voice-over hasn't been tested yet.
</details>

<details><summary>Why does it need so many permissions?</summary>

- **Read all websites:** to put subtitles on video anywhere, and to reach the AI provider you choose.
- **Capture tab audio:** only when you start translating a whole tab's sound.
- **Downloads:** to save videos and images from X.
- **Modify network requests:** to attach your key to live speech connections, which browsers don't otherwise allow.
</details>

## Feedback

Open an [issue](https://github.com/sprocsw/live-bilingual-subtitles/issues) in English or Chinese, with your system, browser version and the page's address. **Cover your keys before you take a screenshot.**

## Licence

The code is under the [MIT licence](LICENSE). The Chinese rules for making text sound less like AI are adapted from someone else's work and are **for non-commercial use only**: see [NOTICE.md](NOTICE.md).

Not affiliated with X, Google, OpenAI, Anthropic, Alibaba Cloud, DeepSeek or any other company named here. Names and trademarks belong to their owners.
