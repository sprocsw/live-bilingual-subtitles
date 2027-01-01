# Live Bilingual Subtitles

**English** · [中文](README.md)

If a video plays in a browser tab, click **Sub** for dual subtitles. On X there’s more: translate posts, ask about them, clean up drafts and save media. Subtitles and post translation work even without an API key. Free to use, source available, [no commercial use](#licence).

It’s a helper: it makes videos and posts on X easier to understand.

**[Download the latest zip](https://github.com/sprocsw/live-bilingual-subtitles/releases/latest)** · Chrome on Windows, Mac and Linux

> The menus follow your browser's language: Chinese in a Chinese browser, English everywhere else. You can switch at the top right of the settings page.

<p><img src="images/en-1-poster.webp" width="100%" alt="All features and how to use each button"></p>

## What it does

| Where | Click | You get |
|---|---|---|
| Video on any website | **Sub** | Dual subtitles, on live streams too |
| Next to Sub, once subtitles are on | **Dub** | A voice-over |
| X posts | Translate icon | The post in your language, right in place. **Show original** brings it back |
| X posts | Click the question bubble | The context, key points and stance. Then keep asking follow-ups |
| X posts | Hold the question bubble | A text box. Ask your own question and get just that answer |
| X posts | Click the eye | Why someone likely posted this and what they’re after, with the evidence. You can ask follow-ups too |
| X posts | Copy icon | The full text, links and quoted post |
| X posts | ↓ | The best-quality video or full-size images. GIFs are saved as real GIFs |
| X reply and post box | **Fix** | Your rough or dictated draft, cleaned up in the same language. Past 280, click Short to trim it |
| X reply and post box | **EN** | Your draft rewritten in natural English (other languages available) |
| X article editor | **Import** | Your .md or .html article in the draft, with its title, formatting and images in place |

When a question needs it, Ask searches the web first and lists its sources. It also suggests your next question in gray; press Tab to use it. You can turn off either one in the settings.

Posts you've asked about or translated are remembered for 90 days after you last open them, so you can come back and keep asking without paying again. Everything you've asked about is listed under "Asked" on X's History page, where you can search, delete, or copy posts with all their answers in one click and hand them to another AI. They're saved only in your browser. In the settings you can change how long, delete them all, or turn saving off.

Translate can use X’s own translation too: pick **X’s own** under Settings → X posts → Which model to use. It’s free, needs no key, and shows the translation under the original. Works on replies too, right in the list; they take a few seconds longer. Posts X doesn’t translate use Chrome’s built-in translation, also free. The models you’ve added keys for aren’t used.

Import needs an X account that can write articles. It takes no key, costs nothing and only fills in the draft. **You still publish it yourself.**

Fix and EN only change the text in the box. **They never post for you.** Subtitles you've already made are kept on your computer, so watching again costs nothing, and you can export them as SRT.

**Tested on real pages:** YouTube, X, Bilibili, TED, CNN, BBC and Twitch live streams. DRM video like Netflix isn’t supported.

## Install (about 3 minutes)

1. Get `live-bilingual-subtitles-….zip` from the [download page](https://github.com/sprocsw/live-bilingual-subtitles/releases/latest) and **unzip it** somewhere you won't delete it.
2. Open `chrome://extensions` and turn on **Developer mode** in the top right.
3. Click **Load unpacked** and pick the **`extension`** folder from the zip.
4. The settings page opens by itself. Paste one API key and click **Test**, or skip it and use the [free local mode](#no-key-at-all).
5. Refresh any pages you already had open.

A new install translates into your browser's language. To change it, click the extension icon and pick another one under **Translate to**.

It's worth pinning the icon: click the puzzle piece in Chrome's toolbar, then the pin.

## Which API key?

With a key you get the big AI models: better translations, plus Ask, Fix, EN and Dub. If you only want one, take [Gemini](https://aistudio.google.com/apikey), which has a free tier.

| | Videos without subtitles, live streams | Videos that already have subtitles | X posts | Voice-over |
|---|---|---|---|---|
| Gemini | ✓ | ✓ | ✓ | Live only |
| OpenAI | ✓ | ✓ | ✓ | Live only |
| Qwen (Alibaba Cloud Model Studio) | ✓ | ✓ | ✓ | ✓ |
| Claude | | ✓ | ✓ | |
| DeepSeek, Kimi and others | | ✓ | ✓ | |
| **No key ([free local mode](#no-key-at-all))** | ✓ | ✓ | Translate only | |

DeepSeek, Kimi and similar services go under **Other model**. Any OpenAI-compatible address works too: pick **Enter an address**.

### No key at all?

With no key, or when none of your providers work, your own computer does the job: [TinyASR](https://github.com/dkaraush/tinyasr) transcribes and Chrome's built-in translation translates. It's free, and the sound and subtitles stay on your computer.

- **Works:** videos without subtitles, live streams, videos that already have subtitles, and translating X posts. **Doesn't work:** Ask, Fix, EN and Dub.
- You need Chrome 138 or newer. The first time you use a language, it downloads a speech pack of about 35 MB, and Chrome downloads its own translation pack. After that it works offline.
- It translates line by line, so it reads less smoothly than the big models. English has had the most testing. Chinese and Japanese only got one short clip each, and other languages haven't been tested.

**Have keys but don't want to spend right now?** Turn on **Turn off all keys** at the top of the API keys page. Everything switches to the free local mode. Your keys stay saved and come back when you turn it off.

### Codex

You can also connect a ChatGPT account that has Codex, through a separate open-source program. OpenAI doesn't officially support this, and your account could be restricted. The steps and risks are in the [Chinese guide](README.md#有-codex-的可以不买-key).

## Before you use it

**Cost**
- The extension is free. **You pay the API providers yourself.** Prices and usage shown in the extension are estimates, so go by your bill, and set a spending limit with each provider.
- It assumes your Gemini key is on the free tier. **If your key is linked to a paid account, open More key options and turn off "My Gemini key is on the free tier"**. Otherwise it always uses that key first.
- If you add several keys and one stops working, it switches to the next one, which may cost money there. Untick any you don't want under Advanced, or turn on **Turn off all keys** to use none of them.
- When Ask searches the web, Claude, OpenAI and Gemini may charge about 1 cent per search, plus usage for what it finds. Suggesting your next question uses a little more each time.

**Keys**
- Keys are stored unencrypted in your browser on this computer. **Don't enter them on a shared computer.**
- **Never send anyone an `extension` folder that has `keys.local.json` in it with your keys.** Share the link to this page instead.

**Privacy**
- There is no server of mine and no data collection.
- When you use a key, the sound, subtitles, posts and images you translate go straight to the AI provider you picked. When you ask why someone posted something, the author's public profile and some of the replies go too. In the free local mode, the sound and subtitles stay on your computer. Google may use free-tier Gemini content to improve its products.
- When a newer version of the model used for X posts comes out at the same or a lower price, the extension switches to it. If it costs more, you're asked first. Prices come from [OpenRouter](https://openrouter.ai/models)'s public list, and none of your content is sent. You can turn this off or switch back in the X posts settings.
- To fetch long posts, conversations, author profiles, replies and download links, the post's ID is sent to [FxTwitter](https://github.com/FxEmbed/FxEmbed), a third-party service.
- **Don't use it on private or confidential calls and videos.**

**Everyday use**
- **Don't move or delete the unzipped folder**, or the extension stops working.
- It doesn't update itself. Download the new version, replace the old folder's contents, then click reload in `chrome://extensions`. Your keys stay.
- AI mishears, mistranslates and misreads. Check the original when it matters.
- Videos and images belong to their creators. Ask before you repost them or use them commercially.
- When X changes its layout, the buttons may stop working until the next update.

## Questions

<details><summary>I can't find Sub on a video</summary>

Refresh the page, then move the mouse over the video. On X, YouTube and Bilibili it's in the player's control bar. On other sites it's in the video's top right corner. If it still isn't there, click the extension icon and start from the small window.
</details>

<details><summary>I clicked it and got no subtitles</summary>

There's usually a message on the video. Most often the key is wrong, out of credit, or can't connect. Click Test next to the key in settings. Some sites don't allow access to the video's sound: click "Use the whole tab's audio" in the small window.
</details>

<details><summary>Does it work on Windows, Edge or phones?</summary>

It installs on Windows, and nothing in it is Mac-only, but so far I've only fully tested it in Chrome on a Mac. If something breaks on Windows, please [tell me](https://github.com/sprocsw/live-bilingual-subtitles/issues). Edge uses the same extension format and should work, but I haven't tried it. You need Chrome 116 or newer. Phones, Safari and Firefox aren't supported.
</details>

<details><summary>Has it been tested in English?</summary>

The English menus are checked automatically on every page. Translating posts, subtitles and drafts into English works in my checks, but most real-world use so far has been into Chinese. The English voice-over hasn't been tested yet.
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

**Free to use, source available, no commercial use.** From 0.16.0 the code is under the [PolyForm Noncommercial License 1.0.0](LICENSE). In short (the licence text is what counts):

- Personal use, study, research and tinkering are fine, no need to ask. So is use by schools, charities and government bodies
- **No commercial use**: don’t sell it, put it in a paid product or service, or use it to make money for a company. For anything commercial, [ask me first](https://github.com/sprocsw/live-bilingual-subtitles/issues) and get written permission
- **Credit is required** if you share it, change it or reuse any of the code: include the [LICENSE](LICENSE) or its URL, and keep the two `Required Notice` lines at the top, which name the author Roc and this project
- Breaking the terms ends your licence, and I reserve the right to take legal action

Version 0.15.0 and earlier were released under MIT, and copies of those versions stay under MIT.

The Chinese rules for making text sound less like AI are adapted from someone else's work and are also **for non-commercial use only**: see [NOTICE.md](NOTICE.md). Import is based on the idea and workflow of [X Article Bridge](https://github.com/mizzlelover/x-article-bridge) by 谁是专家 (MIT).

Not affiliated with X, Google, OpenAI, Anthropic, Alibaba Cloud, DeepSeek or any other company named here. Names and trademarks belong to their owners.
