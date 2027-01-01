# 实时双语字幕

[English](README.en.md) · **中文**

网页里能看的外语视频，点「译」就出双语字幕。刷 X 还有一套专属功能：翻译、提问、改草稿、下载。不填 Key 也能翻字幕和帖子。免费用，源码公开，[禁止商用](#许可)。

它是个辅助工具，帮你更方便地看懂视频和 X 上的信息。

**[下载最新版压缩包](https://github.com/sprocsw/live-bilingual-subtitles/releases/latest)** · Windows、Mac、Linux 的 Chrome 都能装

<p><img src="images/1-poster.webp" width="100%" alt="全部功能和每个按钮怎么用"></p>

## 能做什么

| 在哪 | 点什么 | 得到什么 |
|---|---|---|
| 任何网页的视频 | 「译」 | 双语字幕，直播也行 |
| 字幕开着时 | 「同」 | 中文配音 |
| X 帖子 | 「翻」 | 当场变成中文，点「显示原文」换回来 |
| X 帖子 | 点一下「问」 | 讲清背景、要点和立场，看完能一直追问 |
| X 帖子 | 按住「问」半秒 | 弹出输入框，写你想问的，只答这一个问题 |
| X 帖子 | 「分」 | 分析发帖动机：为什么发这条、多半想要什么，写明依据，看完也能追问 |
| X 帖子 | 复制图标 | 全文、链接和引用，一次复制 |
| X 帖子 | 下载箭头 | 最高清视频、原图，动图存成 GIF |
| X 回复框、发帖框 | 「改」 | 把随手写的、语音说的草稿改顺；超过 280 时可以点「短」压短 |
| X 回复框、发帖框 | 「英」 | 写中文，变成地道英文（能换别的语言） |
| X 写文章的页面 | 「导入」 | 把 .md 或 .html 文章放进草稿，标题、排版、图片一次到位 |

「问」需要时会先上网查再答，下面列出来源；还会用灰字猜你下一句想问什么，按 Tab 就能用。这两样在设置页「刷 X」里都能关。

问过、翻过的帖子会记 90 天（从最后一次打开算起），翻回来能接着问，不用重新花钱。问过的都列在 X 左边栏「历史」页的「提问」里，能搜、能删，也能一键复制帖子和全部问答，拿去交给别的 AI。记录只存在你的浏览器里，设置页能改天数、清空或不保存。

「翻」也能用 X 自带的翻译：设置页「刷 X」→「用哪家模型」里选「X 自带翻译」，免费，不用填 Key。原文留着，译文放在下面对照。回复也能在列表里直接翻，要多等两三秒。X 没翻的，用 Chrome 自带的翻译补上，也免费。不会用到你填了 Key 的模型。

「改」和「英」只换框里的字，**不会替你发出去**。翻过的视频会存在本机，再看不花钱，也能导出 SRT。

「导入」要有能写 X 文章的账号。不用 Key，不花钱，只写草稿，**发布还是你自己点**。

**在真实页面上测过能用的：** YouTube、X、B 站、TED、CNN、BBC、Twitch 直播。Netflix 这类加密视频不支持。

## 安装，大约 3 分钟

1. 到[下载页](https://github.com/sprocsw/live-bilingual-subtitles/releases/latest)下载 `live-bilingual-subtitles-….zip`，**解压**到一个以后不会删的地方。
2. Chrome 地址栏输入 `chrome://extensions`，打开右上角的「开发者模式」。
3. 点「加载已解压的扩展程序」，选解压出来的 **`extension`** 文件夹。
4. 会自动打开设置页。有 Key 就填一把，点「测试」；没有就跳过，直接用[本机免费的](#不填-key-也能用)。
5. 已经开着的网页刷新一下，就能用了。

建议点浏览器右上角的拼图图标，把插件固定出来。

界面有中文和英文，第一次装好会跟着浏览器的语言走，「翻译成」也一样。想换界面语言，到设置页右上角选。

## 填哪家的 Key

填了 Key，用的是大模型：翻得更准，「问」「改」「英」「同」也才能用。只想填一把就选 [Gemini](https://aistudio.google.com/apikey)，它有免费额度。

| | 没字幕的视频、直播 | 自带外文字幕的视频 | X 帖子 | 中文配音 |
|---|---|---|---|---|
| Gemini | ✓ | ✓ | ✓ | 只有直播 |
| 千问（阿里云百炼） | ✓ | ✓ | ✓ | ✓ |
| OpenAI | ✓ | ✓ | ✓ | 只有直播 |
| Claude | | ✓ | ✓ | |
| DeepSeek、Kimi、智谱、豆包等 | | ✓ | ✓ | |
| Codex（ChatGPT 账号，[要多装一个程序](#有-codex-的可以不买-key)） | | ✓ | ✓ | |
| **不填 Key（[本机免费](#不填-key-也能用)）** | ✓ | ✓ | 只有「翻」 | |

Gemini、OpenAI、Claude 在中国大陆一般连不上，可以用千问或 DeepSeek。

### 不填 Key 也能用

没填 Key，或者填的几家都用不了时，插件会让你的电脑自己听、自己翻：听写用 [TinyASR](https://github.com/dkaraush/tinyasr)，翻文字用 Chrome 自带的翻译。不花钱，声音和字幕不发给别人。

- **能用：** 没字幕的视频、直播、自带外文字幕的视频、X 帖子「翻」。**不能用：**「问」「改」「英」「同」。
- 要 Chrome 138 或更新的版本。每种语言第一次用时会自动下语言包，约 35 MB，另外 Chrome 还要下自己的翻译包。下好以后断网也能用。
- 译文是一句一句直译的，没有大模型通顺。英文试得最多，中文、日文只各试了一小段，别的语言还没试过。

**填了 Key，但暂时不想花钱？** 打开设置页「API Key」最上面的「关闭所有 Key」，就只用本机免费的。Key 都还存着，关掉这个开关就恢复。

### 不想自己填？让 AI 帮你

点设置页的「复制给 AI 的话」，连同你的 Key 发给 Claude Code、Codex 这类能改电脑文件的 AI。它写好后，点一下插件图标就生效。给 AI 看的说明在 [AI-SETUP.md](AI-SETUP.md)。

### 有 Codex 的，可以不买 Key

能用 Codex 的 ChatGPT 账号，可以借开源程序 [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)（简称 CPA）接进来，用 Codex 的额度翻字幕、翻帖子、提问（能联网）、改草稿。它听不了声音，**没字幕的视频和直播还是要填 Gemini 或千问**。

> **先看风险。** 这不是 OpenAI 官方提供的接法。[OpenAI 的条款](https://openai.com/policies/terms-of-use/)没有点名 CPA，但禁止共用账号、绕过限制。2026 年 8 月有[媒体转述](https://0dev.duckdns.org/en/posts/openai-clarifies-codex-limits-subscription-to-api-sharing-triggers-anti-fraud-systems) Codex 负责人的话，说正在限制把订阅转成 API 的用法。账号可能被限制，这个接法也可能哪天就失效。重要的账号别用，只给自己用，不要分享或转卖。

1. 下载 CPA 的桌面版 [EasyCLIProxyAPI](https://github.com/router-for-me/EasyCLIProxyAPI/releases/latest)，Windows 选 `Windows` 的 zip，Mac 选 `Darwin` 的 dmg。打开后跟着「新手模式」把代理启动起来。
2. 点左边的「OAuth」，在「Codex OAuth」下面点「添加账号」，登录你的 ChatGPT。
3. 回到「首页」，在「连接到 CPA」里选 OpenAI，复制「API Base URL」和「访问密钥」。
4. 打开插件设置页的「其他模型」，选「自己填地址」。地址填刚才的 API Base URL（一般是 `http://127.0.0.1:8317/v1`），Key 填访问密钥，模型填 `gpt-6.2-sol`，点「测试」。

用的时候 CPA 要一直开着。「其他模型」只能填一家，填了它就不能同时填 DeepSeek。

我在 Mac 上用命令行版的 CPA 测过：字幕、帖子翻译、看图和改草稿都能用，一次两三秒。桌面版的步骤是照它的官方说明写的，没有实际装过。

<p>
<img src="images/popup.webp" width="34%" alt="点图标弹出的小窗">
<img src="images/settings.webp" width="60%" alt="设置页">
</p>

## 用之前请看

**钱**
- 插件不收费，**各家 API 的费用由你自己付**，插件里的价格和用量只是估算，以账单为准。建议先在各家后台设一个消费上限。
- 插件默认当你的 Gemini Key 是免费的。**绑过付费账号的，请到「更多 Key 选项」关掉「Gemini Key 是免费层」**，不然会一直先用它。
- 填了好几家时，一家用不了会自动换下一家，也就可能花到别家的钱。不想用哪家，在「高级」里取消勾选；一家都不想用，打开「关闭所有 Key」。
- 「问」联网查一次，Claude、OpenAI、Gemini 可能另收 1 美分左右，搜到的内容另算用量。猜下一句每次也多用一点。

**Key**
- Key 没有加密，存在你这台电脑的浏览器里。**不要在公用电脑上填。**
- 填过 `keys.local.json` 的 `extension` 文件夹**不要发给别人**，里面有你的 Key。想分享就发这个页面的链接。

**隐私**
- 没有自己的服务器，不收集数据。
- 用 Key 的时候，要翻译的声音、字幕、帖子和配图会直接发给你选的那家模型公司；点「分」时，还有发帖人的公开资料和部分评论。Gemini 免费层的内容，Google 可能拿去改进产品。用本机免费的，声音和字幕留在你的电脑上。
- X 帖子用的模型出了同系列新版、价格不涨，会自动换上；更贵的先问你。价格取自 [OpenRouter](https://openrouter.ai/models) 的公开价目表，不会发送你的内容。设置页「刷 X」里能关掉或换回。
- 取长帖全文、对话、发帖人资料、评论和下载地址时，会把帖子编号发给第三方服务 [FxTwitter](https://github.com/FxEmbed/FxEmbed)。
- **私密、涉密的会议和视频不要用它翻。**

**使用**
- 解压后的文件夹**不能删、不能挪**，不然插件会失效。
- 不会自动更新。更新时下载新版，覆盖原来的文件夹，再到 `chrome://extensions` 点一下重新加载。Key 会留着。
- AI 会听错、翻错、理解错，上网查到的也可能不对，重要内容请核对原文和来源。
- 下载的视频和图片，版权归原作者，转发、商用前要先得到同意。
- X 改版后，帖子上的按钮可能会失灵，等更新就行。

## 常见问题

<details><summary>在视频上找不到「译」</summary>

先刷新网页，再把鼠标移到视频上。X、YouTube、B 站的「译」在播放器控制栏里，其他网站在视频右上角。还是没有，就点浏览器右上角的插件图标，从小窗里开始。
</details>

<details><summary>点了没有字幕</summary>

看视频上的提示，多半是 Key 不对、没额度或网络不通，可以到设置页点「测试」。有的网站取不到视频的声音，在小窗里点「改用整页声音」。
</details>

<details><summary>快捷键 Alt+Shift+Y 没反应</summary>

Windows 上 Alt+Shift 可能被用来切换输入法。到 `chrome://extensions/shortcuts` 换一个。
</details>

<details><summary>Windows 能用吗？Edge 呢？手机呢？</summary>

Windows 能装，插件里没有只认 Mac 的东西。不过目前只在 Mac 的 Chrome 上完整测过，Windows 上遇到问题请[告诉我](https://github.com/sprocsw/live-bilingual-subtitles/issues)。Edge 用的是同样的插件格式，应该能装，没测过。需要 Chrome 116 或更新的版本。手机、Safari、Firefox 不行。
</details>

<details><summary>为什么要那么多权限？</summary>

- **读取所有网站**：要在任何网页的视频上加字幕，也要连接你选的模型。
- **录制标签页声音**：只在你开始翻译整页声音时用。
- **下载**：存 X 上的视频和图片。
- **修改网络请求**：给语音接口带上你的 Key，浏览器的语音连接没有别的办法带。
</details>

## 反馈

有问题到 [Issues](https://github.com/sprocsw/live-bilingual-subtitles/issues) 说，写清楚系统、浏览器版本和网址。**截图前先遮住 Key。**

## 许可

**免费用，源码公开，禁止商用。** 从 0.16.0 起，代码用 [PolyForm Noncommercial 1.0.0](LICENSE) 协议。下面是大意，以协议原文为准：

- 自己用、学习、研究、改着玩：随便，不用问我。学校、公益机构和政府部门也可以用
- **不能商用**：不能卖，不能放进收费的产品或服务，也不能拿去给公司赚钱。想商用，先到 [Issues](https://github.com/sprocsw/live-bilingual-subtitles/issues) 联系我，拿到书面同意
- **转发、改编、用了其中的代码，必须标明出处**：带上 [LICENSE](LICENSE) 全文或它的网址，并原样保留最上面两行 `Required Notice`，写着作者 Roc 和本项目地址
- 违反协议的，授权按协议终止，我保留追究法律责任的权利

0.15.0 和更早的版本是按 MIT 发布的，已经拿到的那几版仍按 MIT。

其中「去掉 AI 味」的中文改写规则改编自别人的作品，**同样只能非商业使用**；「导入」的想法和流程来自 [X Article Bridge](https://github.com/mizzlelover/x-article-bridge)（作者「谁是专家」，MIT）。这两部分仍按原作者的许可，见 [NOTICE.md](NOTICE.md)。

和 X、Google、OpenAI、Anthropic、阿里云、DeepSeek 等公司没有关系，名字和商标归各自所有。
