// 公共：命名空间、默认设置、各家服务的元信息
(() => {
  const XLS = (globalThis.XLS = globalThis.XLS || {});

  XLS.DEFAULTS = {
    provider: 'gemini',            // gemini | openai | qwen
    uiLang: 'auto',                // 界面语言：auto 跟着浏览器（中文 → 中文，其他 → 英文）| zh | en（i18n.js）
    targetLang: 'zh-Hans',         // 没存过的（新装的）跟着浏览器语言，见 loadSettings
    audioSource: 'auto',           // auto 先直接从视频取声音，不行再用整页声音 | tab 总是用整页声音
    subtitleMode: 'both',          // both 原文+译文 | target 只要译文 | source 只转录（只要原文）
    fontSize: 20,                  // 视频宽 640 时的译文字号（px），视频变大变小跟着缩放；原文是它的 0.8 倍
    bottomOffset: 64,              // 字幕离视频底部的距离（px）：播放器控制栏露着时（在进度条上面）
    bottomOffsetLow: 16,           // 控制栏收起后字幕往下挪到这里（px），少挡画面；和上面一样就是不挪
    replayLead: 0.3,               // 回放缓存时，字幕比记录的时间再提前多少秒出现
    hardSubCheck: true,            // 开始翻译时截 3 帧给 Gemini 看画面里是否已有目标语言的硬字幕（有就停下提示）
    lookahead: true,               // 回放视频提前转写、翻译（预读，用 Gemini 普通接口）：字幕和说话同步，能分说话人
    laTranslateModel: 'gemini-3.5-flash-lite', // 文字翻译用的 Gemini 模型（预读和自带字幕共用）；想要更好可换 gemini-3.8-flash（慢几秒）
    ownSubs: 'all',                // 视频自带原文字幕（不是目标语言）时：all 直接翻字幕（人工和自动字幕都用）| manual 只用人工字幕 | off 不用，总是听声音
    tlChannel: 'auto',             // 文字翻译走哪里：auto 接力（免费 → 赠金 → 便宜的 → 常规付费）| gemini（只用 Gemini Key）| compat（只用 OpenAI 兼容接口）
    geminiCreditUsd: 8,            // Gemini 赠金每月按多少美元算：本月估算花费超过它，就把 Gemini 付费 Key 挪到最后（赠金扣完会自动扣预付款）
    tlClaudeModel: 'claude-sonnet-5-5', // 文字翻译用的 Claude 模型（Claude Key 走账户赠金）；12-07 实测 Haiku 5.5 会把两句并成一句再补一句，对不上字幕，Sonnet 5.5 一一对应、约 4 秒
    xPostTools: true,              // X 帖子右上角加「翻」、复制、下载、「问」几个按钮
    xWhy: true,                    // 「问」右边的「分」：分析发帖人为什么发这条、真正图什么（x-why.js）
    xAskWeb: true,                 // 「问」需要时上网查（各家自带的搜索），下面列来源
    xMemoDays: 90,                 // 帖子的翻译、分析、问答存多少天（多少天没打开就清理），0 = 不保存
    xAskNext: true,                // 「问」回答完，在输入框里用灰字猜一个下一问，按 Tab 用它
    xDlAsk: true,                  // 下载按钮：每次问存到哪里（一个文件弹保存窗口，多个选一次文件夹）；关掉就直接存进「下载」文件夹
    xTranslateVia: 'claude',       // 「翻」先用哪家：claude | openai | gemini | qwen | compat（其他模型）| cpa（本机 CPA）。没 Key 或出错自动换别家；模型、强度见 route-core.js X_FEATS
    xTranslateX: false,            // 「翻」先用 X 自带的翻译（免费，不用 Key），原文下面放译文；选了它就不用任何模型
    xAnalyzeVia: 'claude',         // 「问」同上
    xModelAuto: true,              // X 帖子用的模型出了同系列新版、价格不涨就自动换；关掉只提示（sw.js modelCheck）
    xEditTool: true,               // X 回复框、发帖框的「回复」「发帖」左边加「改」：把口述的草稿改顺
    xEditSkill: true,              // 「改」的时候带上去 AI 味规则（x-edit.js 的 LESS_AI_TONE）
    xEditTo: 'en',                 // 「改」右边的「英」：改顺后写成这种语言（en/ja/ko/zh-Hans/zh-Hant/es/fr/de/pt/ru），空就不显示
    xEditShort: false,             // 「改」总是压到 X 的 280 以内（汉字算 2，英文字母算 1）。关着：跟原文差不多长，X 不让发（没开会员）才压，超过 280 时旁边出现「短」
    xArticle: true,                // X 写长文章的页面顶栏加「导入」：把 .md / .html 连图片放进草稿（cs/xarticle.js）
    xEditVia: 'claude',            // 「改」同上
    tlQwenModel: 'qwen3.8-flash',  // 文字翻译接力里千问用的模型（用上面的千问 Key）；qwen-mt-flash 整批会并句，别用
    tlOpenaiModel: 'gpt-6-luna',   // 文字翻译用的 OpenAI 模型（用上面的 OpenAI Key；12-07 实测一批 10 句约 3.5 秒，译得最好）
    openaiCredit: true,            // OpenAI Key 走的是账户余额（赠送/预充，没开自动充值）：接力时排在赠金一档；不勾就当常规付费排到后面
    tlGeminiKey: '',               // 文字翻译专用的 Gemini Key（比如带赠金的项目）；空 = 用上面的 Gemini Key
    cpaBase: '',                   // 本机 CPA 地址，空 = http://127.0.0.1:8317/v1
    tlCompat: { base: '', key: '', model: '' }, // 「其他模型」（DeepSeek、Kimi……）：OpenAI 兼容接口：地址（到 /v1 为止）、Key、模型
    liveTgtWait: 0,                // 直播（实时翻译）：原文等译文几秒再出（等到了上下两行一起出）；0 = 原文跟着说话人立刻出，译文到了再补上
    geminiFreeTier: true,          // 上面的 Gemini Key 是免费层（不花钱）：省钱自动换时排第一；也影响费用估算
    routeMode: 'auto',             // 旧设置（12-15 前）：实时同传省钱自动换 / 只用 provider 那家。现在看 tiers，升级时已经转过去
    tiers: XLSRoute.DEFAULT_TIERS(), // 四档各自怎么选模型（route-core.js）：{ text, replay, live, voice } 各 { mode: auto|fixed, pick, off: [] }
    liveUse: 'listen',             // 直播只看字幕时：listen 实时听写 + 翻文字（便宜）| voice 也用同传模型
    localFree: true,               // 本机免费：没有 Key、或别家都用不了时，用 TinyASR 听写 + Chrome 自带翻译（offscreen/local.js），不花钱
    keysOff: false,                // 「关闭所有 Key」：一把都不用，全走本机免费的；Key 还存着（route-core.js 的 live）
    healthProbe: true,             // 后台每天用最小的请求试一次各把 Key（不到 0.01 美分），坏了的提前排到最后
    keys: { gemini: '', geminiPaid: '', openai: '', qwen: '', claude: '', cpa: '' }, // cpa：本机 CLIProxyAPI 的 Key； geminiPaid：免费层额度用完后换用的 Gemini 付费 Key（可不填）
    qwen: { region: 'cn-beijing', workspaceId: '' },
  };

  // 目标语言（界面显示名 → 各家用的代码）
  XLS.LANGS = [
    { id: 'zh-Hans', name: '简体中文', gemini: 'zh-Hans', openai: 'zh', qwen: 'zh' },
    { id: 'zh-Hant', name: '繁體中文', gemini: 'zh-Hant', openai: 'zh', qwen: 'zh' },
    { id: 'en', name: 'English', gemini: 'en', openai: 'en', qwen: 'en' },
    { id: 'ja', name: '日本語', gemini: 'ja', openai: 'ja', qwen: 'ja' },
    { id: 'ko', name: '한국어', gemini: 'ko', openai: 'ko', qwen: 'ko' },
    { id: 'es', name: 'Español', gemini: 'es', openai: 'es', qwen: 'es' },
    { id: 'fr', name: 'Français', gemini: 'fr', openai: 'fr', qwen: 'fr' },
    { id: 'de', name: 'Deutsch', gemini: 'de', openai: 'de', qwen: 'de' },
    { id: 'ru', name: 'Русский', gemini: 'ru', openai: 'ru', qwen: 'ru' },
  ];
  XLS.langCode = (provider, langId) => {
    const l = XLS.LANGS.find((x) => x.id === langId) || XLS.LANGS[0];
    return l[provider] || l.id;
  };

  // 字幕语言是不是目标语言：简体只认 zh / zh-Hans / zh-CN / zh-SG，繁体只认 zh-Hant / zh-TW / zh-HK / zh-MO；其他语言比主语言代码
  XLS.isTargetLang = (code, label, target) => {
    const c = String(code || '').toLowerCase(), t = String(target || '').toLowerCase();
    if (t === 'zh-hans') return /^zh(-(hans|cn|sg)\b.*)?$/.test(c) || (!c && /简体|简中|中文|chinese/i.test(label || '') && !/繁|traditional/i.test(label || ''));
    if (t === 'zh-hant') return /^zh-(hant|tw|hk|mo)\b/.test(c) || (!c && /繁|traditional/i.test(label || ''));
    return !!c && c.split('-')[0] === t.split('-')[0];
  };

  const providers = () => (XLS.PROVIDERS = {
    gemini: { name: 'Gemini 4 Live Translate', sampleRate: 16000, srcLatency: 1.2, tgtLatency: 2.5 },
    openai: { name: 'OpenAI gpt-realtime-translate', sampleRate: 24000, srcLatency: 1.0, tgtLatency: 2.5 },
    qwen: { name: T('千问同传 qwen3.8-livetranslate', 'Qwen qwen3.8-livetranslate'), sampleRate: 16000, srcLatency: 0.8, tgtLatency: 2.0 },
    // 第 3 档：只听写原文，译文由文字翻译补上（tgtLatency 按"说完到译文出来"估）
    'gemini-asr': { name: 'Gemini Transcribe Live 1', sampleRate: 16000, srcLatency: 1.0, tgtLatency: 3.0, asr: true, keyName: 'gemini' },
    'qwen-asr': { name: T('千问 qwen3-asr-flash-realtime', 'Qwen qwen3-asr-flash-realtime'), sampleRate: 16000, srcLatency: 0.8, tgtLatency: 2.5, asr: true, keyName: 'qwen' },
    'openai-asr': { name: 'OpenAI gpt-live-transcribe', sampleRate: 24000, srcLatency: 1.0, tgtLatency: 3.0, asr: true, keyName: 'openai' },
    'local-asr': { name: 'TinyASR', sampleRate: 16000, srcLatency: 1.5, tgtLatency: 3.0, asr: true },
  });
  providers(); XLSI18N.onChange(providers);
  // 播放器原生全屏时用的那条字幕轨是我们自己加的，不算视频自带的
  XLS.TRACK_LABELS = ['实时字幕', 'Live subtitles'];

  // ---- 直播用哪几家（route-core.js 管顺序）----
  // 只看字幕时用第 3 档（听写 + 翻文字），省钱自动换时第 3 档都不行再用第 4 档同传；开了「同」直接用第 4 档
  // 每项：{ id: '档:候选', cid, tier, provider, key, name, short, bad }
  XLS.route = (s, health = {}, now = Date.now()) => {
    const R = XLSRoute;
    const tier = R.liveTier(s, s.dub);
    let list = R.list(tier, s, health, now, { dub: s.dub });
    if (tier === 'live' && R.tierCfg(s, 'live').mode !== 'fixed') list = [...list, ...R.list('voice', s, health, now)];
    // 选了用同传、可一家同传都没有：只看字幕时用本机的
    if (!list.length && !s.dub) list = R.list('live', s, health, now).filter((r) => r.cred === 'local');
    // 一个能用的都没有（没填 Key）：照旧给一项，连接时会提示"还没填 Key"
    if (!list.length) { const c = R.CANDS[tier][0]; list = [{ ...c, tier, rkey: tier + ':' + c.id, key: '', bad: null, nokey: true }]; }
    // 本机的垫底：排在同传后面
    list = [...list.filter((r) => r.cred !== 'local'), ...list.filter((r) => r.cred === 'local')];
    const good = list.filter((r) => !r.bad), bad = list.filter((r) => r.bad);
    return [...good, ...bad].map((r) => ({ ...r, id: r.rkey, cid: r.id, coolUntil: r.bad ? r.bad.until : 0 }));
  };
  XLS.health = async () => { try { return (await chrome.storage.local.get('routeHealth')).routeHealth || {}; } catch { return {}; } };
  // 记一笔"这一家坏了"（原因、到几点不用）。route 是 XLS.route 给的一项
  // 交给后台写（后台加锁，免得和别的标签页、后台的检查同时改、互相覆盖）
  XLS.markBad = (route, msg, s, status) => XLS.bg('tier.mark', { tier: route.tier, cid: route.cid, msg: String(msg || ''), status }).catch(() => null);
  // 旧的：额度类错误的判断（文字翻译、X 帖子还在用）
  XLS.QUOTA_RE = /quota|RESOURCE_EXHAUSTED|rate.?limit|too many requests|\b429\b|insufficient|exceeded|Arrearage|欠费|余额不足|Throttl|额度|prepayment|depleted/i;

  // 扩展被重载或更新后，之前已经打开的页面里还留着旧脚本，它们再碰 chrome.* 就会报
  // “Extension context invalidated”。发现这种情况就通知各处收摊，调用方拿到一个永远不会完成的 Promise，不再报错
  XLS.alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  const deadHandlers = [];
  let deadFired = false;
  XLS.onDead = (fn) => deadHandlers.push(fn);
  XLS.dead = () => {
    if (!deadFired) {
      deadFired = true;
      for (const fn of deadHandlers) { try { fn(); } catch {} }
    }
    return new Promise(() => {});
  };
  const isDeadErr = (e) => /Extension context invalidated/i.test(String(e && e.message || e));

  XLS.loadSettings = async () => {
    if (!XLS.alive()) return XLS.dead();
    let settings;
    try { ({ settings } = await chrome.storage.local.get('settings')); }
    catch (e) { if (isDeadErr(e) || !XLS.alive()) return XLS.dead(); throw e; }
    const s = structuredClone(XLS.DEFAULTS);
    XLSI18N.set(settings?.uiLang);
    s.targetLang = XLSI18N.target(XLS.LANGS.map((l) => l.id));
    if (settings) {
      Object.assign(s, settings);
      s.keys = Object.fromEntries(Object.entries(XLS.DEFAULTS.keys).map(([k, d]) => [k, settings.keys?.[k] || d]));
      s.qwen = { ...XLS.DEFAULTS.qwen, ...(settings.qwen || {}) };
      s.tlCompat = { ...XLS.DEFAULTS.tlCompat, ...(settings.tlCompat || {}) };
      s.tiers = Object.fromEntries(Object.entries(XLS.DEFAULTS.tiers).map(([t, d]) => [t, { ...d, ...(settings.tiers?.[t] || {}) }]));
      if (!settings.subtitleMode && settings.showSource === false) s.subtitleMode = 'target'; // 旧设置
    }
    return s;
  };

  // 网页里的脚本用这个：开了「关闭所有 Key」就当一把都没填。设置页、小窗要存回去，用上面那个
  XLS.useSettings = async () => XLSRoute.live(await XLS.loadSettings());

  // 发给后台的消息；后台不在时自动重试一次（MV3 后台可能刚被唤醒）
  XLS.bg = async (type, payload = {}) => {
    for (let i = 0; i < 2; i++) {
      if (!XLS.alive()) return XLS.dead();
      try {
        const res = await chrome.runtime.sendMessage({ type, ...payload });
        if (res && res.error) throw new Error(res.error);
        return res;
      } catch (e) {
        if (isDeadErr(e) || !XLS.alive()) return XLS.dead();
        if (i === 1 || !/Receiving end/.test(String(e))) throw e;
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  };

  // 后台在做本机的活时可能要先下语言包：超过一秒没回来，就每秒问一次下到哪了，交给 say 显示
  XLS.bgLocal = async (type, payload, say) => {
    const t = setInterval(() => XLS.bg('local.status').then((r) => { const m = XLSRoute.localSay(r?.st); if (m) say(m); }, () => {}), 1000);
    try { return await XLS.bg(type, payload); } finally { clearInterval(t); }
  };

  XLS.log = (...a) => console.debug('[XLS]', ...a);
})();
