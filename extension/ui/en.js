// 设置页、小窗里写死在 HTML 的中文 → 英文。界面是英文时，在页面画出来之前换掉（JS 里生成的文字用 T()，不在这里）
// 加了新的中文文字要在这里补一条，漏了 test/e2e-i18n.mjs 会报
(() => {
  const EN = {
    '实时双语字幕': 'Live Bilingual Subtitles', '实时双语字幕 · 设置': 'Live Bilingual Subtitles · Settings', '设置': 'Settings', '全部设置': 'All settings', '设置分类': 'Settings sections',
    // 小窗
    '先填一把 Key': 'Add an API key first', 'Gemini、OpenAI、Claude、千问，或 DeepSeek 这类，填一家就能用。': 'Gemini, OpenAI, Claude, Qwen, or one like DeepSeek. One provider is enough.', '去填 Key': 'Add a key',
    '这个页面': 'This page', '正在看这个页面上有没有视频…': 'Looking for a video on this page…', '翻译这个视频': 'Translate this video', '没反应？改用整页声音': 'Nothing happening? Use the whole tab’s audio',
    '翻译成': 'Translate to', '字幕显示': 'Subtitles', '双语': 'Both', '译文': 'Translation', '原文': 'Original',
    'X 帖子按钮': 'Buttons on X posts', '翻译、复制、下载、提问': 'Translate, copy, download, ask', 'X 写回复时帮忙': 'Help writing on X', '改顺，或写成外文': 'Clean up a draft or put it in English', 'API Key': 'API keys', '看视频': 'Videos', '刷 X': 'X posts',
    // 设置页：顶部和分类
    '改动自动保存': 'Changes save automatically', '跟随浏览器': 'Same as browser', '中文': '中文', '界面语言': 'Language', '用量和字幕': 'Usage & saved', '高级': 'Advanced',
    // API Key
    '填一家就能用。只想填一把的话选 Gemini，字幕和 X 帖子它都能做。Key 只存在这台电脑上。': 'One provider is enough. If you only want one key, pick Gemini: it does both subtitles and X posts. Keys stay on this computer.',
    '让 AI 帮你配': 'Let your AI set it up', '点右边复制一段话，连同你的 Key 发给电脑上的 AI（Claude Code、Codex 这种能改文件的）。它写好以后，你点开插件就生效。': 'Copy the message and send it, with your keys, to an AI that can edit files on your computer (Claude Code, Codex and so on). When it’s done, open the extension and everything works.', '复制给 AI 的话': 'Copy the message',
    '听声音、翻文字、X 帖子都能做，有免费额度。绑了付费账号的，到下面「更多 Key 选项」关掉「免费层」。': 'Listening, text translation and X posts, with a free tier. If your project has billing turned on, switch off “free tier” under “More key options” below.', '去拿 Key': 'Get a key', '测试': 'Test',
    '听声音、翻文字、X 帖子都能做。': 'Listening, text translation and X posts.', '翻文字、X 帖子。听不了声音。': 'Text translation and X posts. Can’t listen to audio.',
    '千问（阿里云百炼）': 'Qwen (Alibaba Cloud)', '千问（阿里云百炼） Key': 'Qwen (Alibaba Cloud) key', '都能做。「同」给回放视频配中文，要用这一家。': 'Does everything. “Dub” on recorded videos needs this one.',
    '其他模型': 'Other model', 'DeepSeek、Kimi、智谱、豆包这些，选一家填 Key。翻文字、X 帖子能用，听不了声音。': 'DeepSeek, Kimi, OpenRouter and others: pick one and add its key. Text translation and X posts only, no listening. ', '选哪一家': 'Choose a provider', '这一家的 Key': 'Key for this provider', '其他模型 Key': 'Other model key',
    '接口地址，例如 https://…/v1': 'API address, e.g. https://…/v1', '接口地址': 'API address', '模型名，点开选': 'Model name, click to pick', '模型名': 'Model name', '现在能用什么': 'What works right now',
    '更多 Key 选项': 'More key options', 'Gemini 付费 Key、百炼地域': 'Gemini paid key, Qwen region', 'Gemini Key 是免费层': 'My Gemini key is on the free tier', '在 Google 那边没绑付费账号就开着。绑了的关掉，不然会当成免费的一直先用它。': 'Leave this on if the project has no billing account at Google. Turn it off if it does, otherwise the key is treated as free and always used first.',
    'Gemini 付费 Key': 'Gemini paid key', '可不填': 'optional', '免费额度用完后换它。': 'Used when the free quota runs out.', '文字翻译专用 Gemini Key': 'Separate Gemini key for text translation', '不填就用上面的 Gemini Key。': 'Leave empty to use the Gemini key above.', '不填用上面的': 'Empty = use the one above',
    '百炼地域': 'Qwen region', 'Key 是哪个地域的就选哪个。': 'Choose the region your key belongs to.', '华北2（北京）': 'China (Beijing)', '新加坡': 'International (Singapore)', '百炼业务空间 ID': 'Qwen workspace ID', '留空用默认地址。': 'Leave empty for the default address.', '留空用默认': 'Empty = default',
    '本机 CPA': 'Local CPA', '把 ChatGPT、SuperGrok 订阅当接口用，要自己在这台电脑上装 CLIProxyAPI。只给 X 帖子用。': 'Uses a ChatGPT or SuperGrok subscription as an API. You need to install CLIProxyAPI on this computer. X posts only.', 'CPA config.yaml 里的 api-keys': 'api-keys from the CPA config.yaml',
    '备份': 'Backup', 'Key 备份文件': 'Key backup file', '删掉插件会连 Key 一起删。存一份到插件的': 'Removing the extension also removes your keys. Save a copy in the extension’s ', '文件夹（': ' folder (', '），重装后自动填回。这个文件别发给别人。': ') and they come back after a reinstall. Never share this file.', '保存到备份文件': 'Save to backup file', '从备份文件导入': 'Import from backup file',
    // 看视频
    '点视频上的「译」出字幕，再点「同」听中文配音。快捷键 Alt+Shift+Y 翻整个页面的声音。': 'Click “Sub” on a video for subtitles, then “Dub” to hear the translation. Alt+Shift+Y translates the whole tab’s audio.', '感谢大家今晚到场。': 'Thank you all for coming tonight.', '预览（视频宽 640 像素时的样子）': 'Preview (as on a video 640 pixels wide)',
    '显示内容': 'Show', '原文 + 译文': 'Original + translation', '只显示译文': 'Translation only', '只转录（只显示原文）': 'Transcription only (original)', '字号': 'Font size', '视频变大，字跟着变大。': 'Grows with the video.', '离底部': 'Distance from the bottom', '播放器按钮露着的时候。': 'While the player controls are showing.', '控制栏收起后': 'When the controls hide', '字幕往下挪，少挡画面。': 'Subtitles move down and cover less of the picture.',
    '又准又省钱': 'Better and cheaper', '视频自带原文字幕时': 'When a video has its own subtitles', '直接翻字幕，不听声音，最便宜。': 'Translate those instead of listening. The cheapest way.', '翻自带字幕（人工、自动都用）': 'Translate them (human or automatic)', '只翻人工字幕': 'Only human-made ones', '不用，总是听声音': 'Ignore them, always listen',
    '回放视频提前翻译': 'Translate recorded videos ahead of time', '推荐': 'recommended', '先听后面几十秒再翻，字幕和说话对得上，还能分清谁在说。要 Gemini Key。': 'Listens a few dozen seconds ahead, so subtitles match the speech and speakers are told apart. Needs a Gemini key.', '开始前检查硬字幕': 'Check for burned-in subtitles first', '画面里已经有中文字幕就不翻了。要 Gemini Key。': 'If the picture already shows subtitles in your language, nothing is translated. Needs a Gemini key.',
    // 刷 X
    '按钮在每条帖子的右上角，和回复框、发帖框里。': 'The buttons are at the top right of every post, and in the reply and post boxes.', '看帖子': 'Reading posts', '显示翻译、复制、下载、提问按钮': 'Show translate, copy, download and ask buttons', '「翻」只在外文帖子上出现。「问」点一下是分析整条帖子，按住半秒可以问你自己想问的。复制和下载不花钱。': 'Translate only shows on posts in another language. For Ask, click to get the whole post explained, or hold for half a second to ask your own question. Copy and download are free.', '「问」可以上网查': 'Let Ask search the web', '问到最新消息、价格、是真是假时，自己上网查了再答，下面列出来源。查的时候会慢几秒到十几秒。用 Claude、OpenAI、Gemini 的 Key，查一次可能另收 1 美分左右。「其他模型」里只有接 CPA 的 GPT 能联网。': 'For news, prices or whether something is true, it searches first and lists its sources. Searching adds a few seconds, sometimes over ten. With a Claude, OpenAI or Gemini key, each search may cost about 1 cent extra. Under “Other model”, only GPT through CPA can search.', '猜我接下来想问什么': 'Suggest my next question', '「问」回答完，输入框里用灰字写一个你可能想接着问的问题。按 Tab 变成你的字，按回车才发出去。': 'After an answer, the box shows a question you might ask next, in gray. Press Tab to use it. It only sends when you press Enter.', '下载时每次问我存到哪里': 'Ask where to save every download', '关掉就直接存进「下载」文件夹。存好后箭头变成绿色对号。': 'Turn off to save straight to your Downloads folder. The arrow turns into a green check when it’s saved.',
    '写回复': 'Writing replies', '显示「改」': 'Show “Fix”', '把随手写的、语音输入的草稿改顺。点「原」换回来。只改字，不会替你发。': 'Cleans up a rough or dictated draft. “Undo” brings yours back. It only edits the text and never posts for you.', '旁边再加一个：写成外文': 'Add a second button: write in another language', '写中文，点一下变成地道的外文。': 'Write in your own language, click once, and get natural text in this one.',
    '英文「英」': 'English (EN)', '日文「日」': 'Japanese (JA)', '韩文「韩」': 'Korean (KO)', '简体中文「中」': 'Simplified Chinese (ZH)', '繁体中文「繁」': 'Traditional Chinese (ZH-T)', '西班牙文「西」': 'Spanish (ES)', '法文「法」': 'French (FR)', '德文「德」': 'German (DE)', '葡萄牙文「葡」': 'Portuguese (PT)', '俄文「俄」': 'Russian (RU)', '不显示': 'Don’t show',
    '去掉 AI 味': 'Don’t sound like AI', '不用「不是……而是……」这类一看就是 AI 写的句子。': 'Avoids phrases that give AI writing away, like “It’s not X, it’s Y”.', '控制在 280 以内': 'Keep it within 280', '超过会被 X 折叠。一个汉字算 2。发长文时关掉。': 'X cuts off anything longer. Turn this off for long posts.',
    '用哪家模型': 'Which model to use', '功能': 'Feature', '哪家': 'Provider', '模型': 'Model', '想多久': 'Thinking', '「翻」翻译': 'Translate', '「问」分析和提问': 'Ask', '「改」「英」': 'Fix, EN',
    '翻译用哪家': 'Provider for translate', '翻译用哪个模型': 'Model for translate', '翻译想多久': 'Thinking for translate', '分析和提问用哪家': 'Provider for ask', '分析和提问用哪个模型': 'Model for ask', '分析和提问想多久': 'Thinking for ask', '改草稿用哪家': 'Provider for fix', '改草稿用哪个模型': 'Model for fix', '改草稿想多久': 'Thinking for fix',
    '模型出了新版': 'New model versions', '价格不涨就自动换上': 'Switch automatically if the price is the same or lower', '只换同系列的新版，比如 Sonnet 换 Sonnet。每天查一次，试通了才换。更贵的会先问你。': 'Only within the same family, such as Sonnet to Sonnet. Checked once a day, and tested before switching. If it costs more, you’ll be asked first.',
    '选的那家没填 Key 或出错，会自动换别家。': 'If your choice has no key or fails, another provider takes over. ', '刷新模型列表': 'Refresh model list',
    // 用量和字幕
    '本月用量': 'Usage this month', '估算，以各家账单为准': 'estimates; your bills are what counts', '服务': 'Service', '用量': 'Usage', '估算费用': 'Estimated cost', '存下来的字幕': 'Saved subtitles ', '翻过的部分存在浏览器本地，再看同一个视频直接用，不花钱。': 'Everything translated is saved in this browser. Watching the same video again is free.', '按标题或网址筛选': 'Filter by title or address', '全部导出': 'Export all', '全部清空': 'Delete all', '视频': 'Video', '语言': 'Language', '已翻译': 'Translated', '句数': 'Lines', '更新': 'Updated',
    // 高级
    '不用动也能用。默认按顺序用，免费的在前，用不了就换下一家。想固定用某个模型，或者不想用某一家，在这里改。': 'You don’t need to touch this. Providers are used in order, free ones first, and the next one takes over when one fails. Change it here to always use one model or to skip a provider.', '各把 Key 现在能不能用': 'Are your keys working?', '后台每半天试一次，欠费的、Key 不对的先跳过。': 'Tested in the background twice a day; keys that are wrong or out of balance get skipped.', '重新检查': 'Check again',
    '直播只看字幕时': 'Live streams, subtitles only', '听写再翻便宜些。开了「同」总是用 ④。': 'Transcribing and then translating is cheaper. With “Dub” on, ④ is always used.', '用 ③ 实时听写 + 翻文字（推荐）': 'Use ③ transcribe, then translate (recommended)', '也用 ④ 同传': 'Also use ④ interpretation',
    '声音和时机': 'Audio and timing', '取声音': 'Audio source', '自动：先从视频里取，取不到再用整页声音。': 'Automatic: from the video first, from the whole tab if that fails.', '自动（推荐）': 'Automatic (recommended)', '总是用整页声音': 'Always the whole tab', '直播：原文等译文': 'Live: hold the original for the translation', '0 是原文马上出。调大，两行一起出，但会慢。': '0 shows the original right away. Higher values show both lines together, but later.', '秒': 's', '回放字幕提前': 'Recorded videos: show subtitles early', '比声音早多少秒出现。': 'How many seconds before the speech.',
    '花钱的细节': 'Cost details', 'Gemini 翻文字用': 'Gemini model for text', '3.5 Flash Lite（快、最便宜）': '3.5 Flash Lite (fast, cheapest)', '3.8 Flash（译得更好，慢几秒）': '3.8 Flash (better, a few seconds slower)', '千问翻文字用': 'Qwen model for text', 'OpenAI 排在前面用': 'Use OpenAI early', '关掉就排到最后。': 'Turn off to use it last.', 'Gemini 付费 Key 每月先花多少': 'Monthly budget for the Gemini paid key', '估算花过这个数，就把它排到最后。有每月赠金的填赠金数。': 'Once the estimate passes this amount, the key is used last. If you get monthly credits, enter that amount.',
  };
  const ATTRS = ['title', 'aria-label', 'placeholder'];
  const han = /[\u4e00-\u9fff]/;
  const missing = [];
  const en = (t) => { const k = t.trim(); if (EN[k] === undefined) { if (han.test(k)) missing.push(k); return t; } return t.replace(k, () => EN[k]); };
  function run(root) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) if (!/^(SCRIPT|STYLE)$/.test(n.parentElement.tagName) && n.data.trim()) n.data = en(n.data);
    for (const el of root.querySelectorAll(ATTRS.map((a) => `[${a}]`).join())) for (const a of ATTRS) if (el.hasAttribute(a)) el.setAttribute(a, en(el.getAttribute(a)));
  }
  if (XLSI18N.lang === 'en') { document.documentElement.lang = 'en'; run(document.documentElement); if (missing.length) console.warn('[XLS] 没有英文：', missing); }
  globalThis.XLSEN = { missing };
  // 换了界面语言：重新载入。确认记住了才载入，免得反复刷新
  XLSI18N.onChange(() => { if (localStorage.getItem('uiLang') === XLSI18N.setting) location.reload(); });
})();
