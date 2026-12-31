// 四档模型：每档有哪些候选、按什么顺序用、哪个坏了要记多久。后台（sw.js）、网页里的脚本和设置页共用这一份
//
// 档（从简到繁，能用简单的就不用贵的）：
//   text   只翻文字：视频自带原文字幕时直接翻字幕；第 2、3 档听写出来的原文也交给它翻
//   replay 回放视频：读播放器缓冲好的声音，提前听写（带每个词的时间和说话人）再翻文字
//   live   直播只看字幕：实时听写出原文，每说完一句交给第 1 档翻
//   voice  直播还要听译文语音（开了「同」）：同传模型，原文、译文、译文语音一起出
// 每档可以「省钱自动换」（按价钱从低到高，坏了悄悄换下一个）或「固定用哪一个」，也可以勾掉不想用的。
//
// 坏了记多久按原因分：Key 不对、欠费（预付用完）记在这把 Key 上，几个档一起避开，改了 Key 马上重试；
// 限流、这个模型用不了只记在这一档的这一个候选上。
(() => {
  const R = (globalThis.XLSRoute = {});
  const T = globalThis.T || ((zh) => zh); // 单元测试里没有 i18n.js：用中文
  // 给人看的名字、价钱都在这几张表里：换界面语言时重新生成一遍
  const tables = [];
  const table = (fn) => { tables.push(fn); fn(); };
  globalThis.XLSI18N?.onChange(() => tables.forEach((fn) => fn()));

  table(() => { R.TIERS = {
    text: { name: T('只翻文字', 'Text translation'), desc: T('视频自带原文字幕时直接翻字幕；回放、直播听写出来的原文也由它翻', 'Translates the subtitles a video already has; also translates what gets transcribed from recorded videos and live streams') },
    replay: { name: T('回放：提前听写 + 翻文字', 'Recorded videos: transcribe ahead, then translate'), desc: T('读播放器缓冲好的后面几十秒声音，先听写（带每个词的时间、分说话人）再翻', 'Reads the next few dozen seconds of audio the player has buffered, transcribes it (word timings and speakers included), then translates') },
    live: { name: T('直播只看字幕：实时听写 + 翻文字', 'Live, subtitles only: transcribe as it plays, then translate'), desc: T('一边听一边出原文，说完一句交给「只翻文字」那一档去翻', 'Shows the original as it is spoken; each finished sentence goes to “Text translation”') },
    voice: { name: T('直播要听译文语音：同传', 'Live with voice: simultaneous interpretation'), desc: T('开了「同」时用：原文、译文和译文语音一起出', 'Used when “Dub” is on: original text, translation and translated voice together') },
  }; });

  // 候选：cred = 用哪把 Key（同一把 Key 坏了，各档一起避开）；provider = 网页里用哪个适配器连（providers.js）
  // 顺序就是「自动换」的顺序：大体上免费、便宜的在前
  table(() => { R.CANDS = {
    text: [
      { id: 'gemini-free', name: T('Gemini 免费层', 'Gemini free tier'), short: T('Gemini免费', 'Gemini free'), cred: 'gemini-free', price: T('免费', 'Free') },
      { id: 'openai', name: T('OpenAI（gpt-6-luna）', 'OpenAI (gpt-6-luna)'), short: 'OpenAI', cred: 'openai', price: T('一批约 $0.001', 'About $0.001 per batch') },
      { id: 'claude', name: T('Claude（Sonnet 5.5）', 'Claude (Sonnet 5.5)'), short: 'Claude', cred: 'claude', price: T('一批约 $0.004', 'About $0.004 per batch') },
      { id: 'gemini-credit', name: T('Gemini 付费 Key', 'Gemini paid key'), short: 'Gemini', cred: 'gemini-tl', price: T('按量付费；账号里有赠金就先扣赠金', 'Pay as you go; any credits on the account are used first') },
      { id: 'qwen', name: T('千问（qwen3.8-flash）', 'Qwen (qwen3.8-flash)'), short: T('千问', 'Qwen'), cred: 'qwen', price: T('很便宜', 'Very cheap') },
      { id: 'compat', name: T('其他模型（DeepSeek、Kimi 等）', 'Other models (DeepSeek, Kimi, etc.)'), short: T('其他模型', 'Other model'), cred: 'compat', price: T('看那家的价钱', 'Depends on the provider') },
      { id: 'local', name: T('Chrome 自带翻译', 'Chrome’s built-in translation'), short: T('本机', 'Local'), cred: 'local', price: T('免费，在这台电脑上算；要 Chrome 138 以上', 'Free, runs on this computer; needs Chrome 138 or later') },
    ],
    replay: [
      { id: 'gemini-free', name: T('Gemini Transcribe 1（免费层）', 'Gemini Transcribe 1 (free tier)'), short: T('Gemini免费', 'Gemini free'), cred: 'gemini-free', price: T('免费（数据会被 Google 用于改进产品）', 'Free (Google may use the data to improve its products)') },
      { id: 'gemini-paid', name: T('Gemini Transcribe 1（付费 Key）', 'Gemini Transcribe 1 (paid key)'), short: 'Gemini', cred: 'gemini-paid', price: T('约 $0.003/分钟', 'About $0.003/min') },
      { id: 'local', name: 'TinyASR', short: T('本机', 'Local'), cred: 'local', price: T('免费，在这台电脑上算；第一次用某种语言要下约 35 MB', 'Free, runs on this computer; about 35 MB to download the first time you use a language') },
    ],
    live: [
      { id: 'gemini-free', provider: 'gemini-asr', name: T('Gemini Transcribe Live 1（免费层）', 'Gemini Transcribe Live 1 (free tier)'), short: T('Gemini免费', 'Gemini free'), cred: 'gemini-free', price: T('免费（数据会被 Google 用于改进产品）', 'Free (Google may use the data to improve its products)') },
      { id: 'qwen', provider: 'qwen-asr', name: T('千问 qwen3-asr-flash-realtime', 'Qwen qwen3-asr-flash-realtime'), short: T('千问', 'Qwen'), cred: 'qwen', price: T('约 ¥0.02/分钟', 'About ¥0.02/min') },
      { id: 'gemini-paid', provider: 'gemini-asr', name: T('Gemini Transcribe Live 1（付费 Key）', 'Gemini Transcribe Live 1 (paid key)'), short: 'Gemini', cred: 'gemini-paid', price: T('约 $0.0064/分钟', 'About $0.0064/min') },
      { id: 'openai', provider: 'openai-asr', name: 'OpenAI gpt-live-transcribe', short: 'OpenAI', cred: 'openai', price: T('$0.017/分钟', '$0.017/min') },
      { id: 'local', provider: 'local-asr', name: 'TinyASR', short: T('本机', 'Local'), cred: 'local', price: T('免费，在这台电脑上算；第一次用某种语言要下约 35 MB', 'Free, runs on this computer; about 35 MB to download the first time you use a language') },
    ],
    voice: [
      { id: 'gemini-free', provider: 'gemini', name: T('Gemini 4 Live Translate（免费层）', 'Gemini 4 Live Translate (free tier)'), short: T('Gemini免费', 'Gemini free'), cred: 'gemini-free', price: T('免费（数据会被 Google 用于改进产品）', 'Free (Google may use the data to improve its products)') },
      { id: 'qwen', provider: 'qwen', name: T('千问同传 qwen3.8-livetranslate', 'Qwen qwen3.8-livetranslate'), short: T('千问同传', 'Qwen Live'), cred: 'qwen', price: T('只出文字约 ¥0.06/分钟；能跟着说话人换男女声', 'Text only: about ¥0.06/min; the voice can match each speaker’s gender') },
      { id: 'gemini-paid', provider: 'gemini', name: T('Gemini 4 Live Translate（付费 Key）', 'Gemini 4 Live Translate (paid key)'), short: T('Gemini同传', 'Gemini Live'), cred: 'gemini-paid', price: T('只出文字约 $0.006/分钟，出语音约 $0.037/分钟', 'Text only: about $0.006/min; with voice: about $0.037/min') },
      { id: 'openai', provider: 'openai', name: 'OpenAI gpt-realtime-translate', short: T('OpenAI同传', 'OpenAI Live'), cred: 'openai', price: T('约 $0.05/分钟（含原文转写）', 'About $0.05/min (transcription included)') },
    ],
  }; });
  R.cand = (tier, id) => (R.CANDS[tier] || []).find((c) => c.id === id);
  R.DEFAULT_TIERS = () => ({ text: { mode: 'auto', pick: '', off: [] }, replay: { mode: 'auto', pick: '', off: [] }, live: { mode: 'auto', pick: '', off: [] }, voice: { mode: 'auto', pick: '', off: [] } });
  R.tierCfg = (s, tier) => ({ mode: 'auto', pick: '', off: [], ...(s?.tiers?.[tier] || {}) });

  // 这把 Key 是什么（空 = 没填）
  R.keyOf = (cred, s) => {
    const k = s?.keys || {}, free = s?.geminiFreeTier !== false;
    switch (cred) {
      case 'gemini-free': return free ? k.gemini || '' : '';
      case 'gemini-paid': return (free ? k.geminiPaid : k.gemini) || '';
      case 'gemini-tl': return s?.tlGeminiKey || (free ? k.geminiPaid : k.gemini) || '';
      case 'compat': { const c = s?.tlCompat || {}; return c.base && c.key && c.model ? c.key : ''; }
      case 'local': return s?.localFree !== false ? 'local' : ''; // 本机免费：没有 Key，开着就算有
      default: return k[cred] || '';
    }
  };
  // 「关闭所有 Key」开着时真正拿去用的设置：Key 全当没填，每一档都交给本机免费的。存着的 Key 和选择不动，关掉开关就恢复。
  // 只给要用 Key 的地方用；要改了再存回去的地方（设置页、小窗、后台升级）必须读原来的，不然会把 Key 存没了
  R.live = (s) => {
    if (!s?.keysOff) return s;
    const tiers = Object.fromEntries(Object.keys(R.TIERS).map((t) => [t, { mode: 'auto', pick: '', off: R.tierCfg(s, t).off.filter((x) => x !== 'local') }]));
    return { ...s, keys: Object.fromEntries(Object.keys(s.keys || {}).map((k) => [k, ''])), tlGeminiKey: '', tlCompat: { ...(s.tlCompat || {}), key: '' }, localFree: true, liveUse: 'listen', tlChannel: 'auto', tiers };
  };
  // Key 的指纹：只用来判断"Key 换过没有"，存下来也看不出 Key 本身
  R.sig = (key) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16);
  };

  // 出错的原因分几类
  R.classify = (msg, status) => {
    const m = String(msg || '');
    // 按分钟、按天的配额（Gemini 免费层也会说 "exceeded your current quota"，但带着配额名）
    if (/Quota exceeded for metric|free_tier_(requests|input)|per.?(minute|day)|RATE_LIMIT/i.test(m)) return 'rate';
    // 连接一建立就断（1006）：浏览器不给原因，Key 不对、网络不通都可能 —— 先当网络问题，Key 对不对交给提前检查
    if (/^(连接失败|Connection failed)|\b1006\b/.test(m)) return 'net';
    if (status === 402 || /prepayment|credits? (are|is) depleted|insufficient_quota|billing|credit balance|Arrearage|欠费|余额不足|payment required|account is not active/i.test(m)) return 'billing';
    if (/free.?tier|not (available|supported)|does not exist|not found|no such model|model_not_found|unsupported model|\b404\b/i.test(m)) return 'model';
    if (status === 401 || /API key not valid|API_KEY_INVALID|invalid.?api.?key|incorrect api key|InvalidApiKey|unauthori[sz]ed|authentication|\b401\b/i.test(m)) return 'auth';
    if (status === 403 || /permission denied|PERMISSION_DENIED|forbidden|access denied|\b403\b/i.test(m)) return 'auth';
    if (status === 429 || /RESOURCE_EXHAUSTED|rate.?limit|too many requests|\b429\b|quota|exceeded|Throttl|额度|限流/i.test(m)) return 'rate';
    if (/网络|network|timeout|timed out|keeps dropping|超时|连接失败|连不上|1006|ECONN|fetch failed|Failed to fetch|反复断开/i.test(m)) return 'net';
    return 'other';
  };
  table(() => { R.WHY = { auth: T('Key 不对或没开通', 'key is wrong or not enabled'), billing: T('欠费或预付余额用完', 'out of balance or billing problem'), rate: T('额度用完或限流', 'out of quota or rate limited'), model: T('这个模型用不了', 'this model can’t be used'), net: T('网络不通', 'network problem'), other: T('出错', 'error') }; });

  // 下一个太平洋时间半夜（Gemini 免费层每天的额度这时重置）
  R.nextPacificMidnight = (now = Date.now()) => {
    const d = new Date(now);
    const pt = new Date(d.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
    const offset = d.getTime() - pt.getTime(); // 本地时间戳和太平洋"墙上时间"的差
    const next = new Date(pt); next.setHours(24, 5, 0, 0); // 半夜过 5 分钟
    return next.getTime() + offset;
  };
  R.coolUntil = (kind, cand, now = Date.now()) => {
    switch (kind) {
      case 'auth': return now + 7 * 864e5;   // 改了 Key 马上失效
      case 'billing': return now + 12 * 36e5; // 充值后可以在设置页点「重新检查」
      case 'model': return now + 12 * 36e5;
      case 'rate': return cand?.cred === 'gemini-free' ? R.nextPacificMidnight(now) : now + 30 * 6e4;
      case 'net': return now + 2 * 6e4;
      default: return now + 5 * 6e4;
    }
  };
  // 记在哪：Key 本身的问题记在 Key 上（各档一起避开），别的只记在这一档的这个候选上
  R.slotOf = (kind, tier, cand) => (kind === 'auth' || kind === 'billing' ? 'cred:' + cand.cred : tier + ':' + cand.id);

  // 记一笔"坏了"：返回要写进 routeHealth 的 { slot, entry }
  R.badEntry = (tier, cand, msg, status, s, now = Date.now()) => {
    let kind = R.classify(msg, status);
    // 免费层不会欠费：Google 的限额提示里常带"billing details"，其实是免费额度用完
    if (kind === 'billing' && cand.cred === 'gemini-free') kind = 'rate';
    const slot = R.slotOf(kind, tier, cand);
    const key = R.keyOf(cand.cred, s);
    return { slot, entry: { until: R.coolUntil(kind, cand, now), kind, why: String(msg || '').replace(/\s+/g, ' ').slice(0, 160), sig: key ? R.sig(key) : '', at: now } };
  };
  // 这个候选现在坏没坏：Key 那一项要指纹对得上（Key 换过就作废）
  R.badOf = (tier, cand, s, health = {}, now = Date.now()) => {
    const key = R.keyOf(cand.cred, s);
    const c = health['cred:' + cand.cred];
    if (c && c.until > now && (!c.sig || c.sig === R.sig(key))) return c;
    const t = health[tier + ':' + cand.id];
    if (t && t.until > now && (!t.sig || t.sig === R.sig(key))) return t;
    return null;
  };

  // 这一档按什么顺序用哪几个。auto：能用的按价钱排前面，最近坏了的排最后（实在没别的才再试）；fixed：只给选中的那个
  // 返回的每项：{ tier, id, rkey, name, short, provider, cred, key, bad, nokey }
  R.list = (tier, s, health = {}, now = Date.now(), opts = {}) => {
    const cfg = R.tierCfg(s, tier);
    const mk = (c) => {
      const key = R.keyOf(c.cred, s);
      const bad = key ? R.badOf(tier, c, s, health, now) : null;
      return { ...c, tier, rkey: tier + ':' + c.id, key, bad, nokey: !key };
    };
    let all = (R.CANDS[tier] || []).map(mk);
    // 文字翻译：Gemini 免费层和赠金是同一把 Key 时只算一次
    if (tier === 'text') { const f = all.find((x) => x.id === 'gemini-free'), g = all.find((x) => x.id === 'gemini-credit'); if (f && g && f.key && f.key === g.key) f.key = '', f.nokey = true; }
    if (cfg.mode === 'fixed' && cfg.pick) {
      const one = all.find((x) => x.id === cfg.pick);
      return one ? [one] : [];
    }
    const off = new Set(cfg.off || []);
    all = all.filter((x) => !x.nokey && !off.has(x.id));
    // 开了「同」：千问同传排第一，它能实时克隆每个说话人的音色（男女老少跟着换）
    if (tier === 'voice' && opts.dub) all.sort((a, b) => (b.id === 'qwen') - (a.id === 'qwen'));
    return [...all.filter((x) => !x.bad), ...all.filter((x) => x.bad)];
  };
  // 给人看的一句话：坏了的写原因和到几点
  R.badText = (bad, now = Date.now()) => {
    if (!bad) return '';
    const hm = (t) => new Date(t).toTimeString().slice(0, 5);
    const when = bad.kind === 'auth' ? T('改 Key 前不再试', 'won’t retry until you change the key') : bad.kind === 'billing' ? T('充值后到设置页点「重新检查」', 'after topping up, click “Check again” in settings') : bad.until - now > 864e5 ? '' : T(`${hm(bad.until)} 前先不用`, `paused until ${hm(bad.until)}`);
    return [R.WHY[bad.kind] || T('出错', 'error'), when].filter(Boolean).join(T('，', ', '));
  };

  // 直播字幕用哪一档：开了「同」用同传；只看字幕时按设置（默认听写 + 翻文字，更便宜）
  R.liveTier = (s, dub) => (dub || s?.liveUse === 'voice' ? 'voice' : 'live');

  // ---- 「本机免费」：TinyASR 听写 + Chrome 自带翻译（offscreen/local.js），不要 Key，排在每一档最后 ----
  // 译成哪种语言：界面上的名字 → Chrome 翻译认的代码
  R.LANG_CODE = { 简体中文: 'zh', 繁體中文: 'zh-Hant', English: 'en', 日本語: 'ja', 한국어: 'ko', Español: 'es', Français: 'fr', Deutsch: 'de', Русский: 'ru' };
  // 听出来的、字幕标的语言代码 → Chrome 翻译认的代码（zh-Hans → zh，en-US → en）
  R.trCode = (c) => { const x = String(c || '').replace('_', '-'); return /^zh-(hant|tw|hk|mo)\b/i.test(x) ? 'zh-Hant' : /^yue\b/i.test(x) ? 'zh-Hant' : x.split('-')[0].toLowerCase(); };
  R.langName = (c) => { try { return new Intl.DisplayNames([T('zh-CN', 'en')], { type: 'language' }).of(R.trCode(c)) || c; } catch (e) { return c; } };
  R.localErr = (msg) => {
    const [code, arg] = String(msg || '').split(':');
    switch (code) {
      case 'DL': return T('听写用的语言包没下载下来，网络不通', 'Couldn’t download the speech pack (network problem)');
      case 'BADPACK': return T('听写用的语言包打不开', 'The speech pack can’t be opened');
      case 'NOWASM': return T('这个浏览器跑不了本机听写', 'This browser can’t run speech recognition locally');
      case 'CRASH': return T('本机听写出错了', 'Local speech recognition crashed');
      case 'NOTL': return T('这个浏览器没有自带翻译，要 Chrome 138 以上', 'This browser has no built-in translation (needs Chrome 138 or later)');
      case 'TLLANG': return T(`Chrome 自带翻译翻不了${R.langName(arg)}`, `Chrome’s built-in translation doesn’t support ${R.langName(arg)}`);
      case 'TLCLICK': return T('Chrome 的翻译语言包还没下：到设置页「不填 Key 也能用」里点「下载」', 'Chrome’s translation pack isn’t downloaded yet: open settings and click Download under “Works without a key”');
      case 'TLDL': return T('Chrome 的翻译语言包没下载下来，网络不通', 'Couldn’t download Chrome’s translation pack (network problem)');
      default: return msg;
    }
  };
  // 正在下语言包时说的话。st 是 offscreen/local.js 的 status()
  R.localSay = (st) => {
    if (!st) return '';
    const p = Math.round((st.p || 0) * 100) + '%', n = st.lang ? R.langName(st.lang) : '';
    return st.kind === 'tl' ? T(`第一次用，正在下 Chrome 的${n}翻译包 ${p}`, `First use: downloading Chrome’s ${n} translation pack ${p}`)
      : T(`第一次用，正在下${n}听写包 ${p}（${st.mb} MB）`, `First use: downloading the ${n ? n + ' ' : ''}speech pack ${p} (${st.mb} MB)`);
  };

  // ---- 「其他模型」：OpenAI 兼容接口，设置页选一家就自动填好地址 ----
  // 地址 2026-12-23 逐个试过（不带 Key 访问 /models，都有应答）。model = 选了就先填上的模型名；空的等填完 Key 从列表里选
  table(() => { R.PRESETS = [
    { id: 'deepseek', name: 'DeepSeek', base: 'https://api.deepseek.com', model: 'deepseek-flash', keyUrl: 'https://platform.deepseek.com/api_keys' },
    { id: 'kimi', name: T('Kimi（月之暗面）', 'Kimi (Moonshot AI)'), base: 'https://api.moonshot.cn/v1', model: '', keyUrl: 'https://platform.moonshot.cn/console/api-keys' },
    { id: 'glm', name: T('智谱 GLM', 'Zhipu GLM'), base: 'https://open.bigmodel.cn/api/paas/v4', model: '', keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys' },
    { id: 'doubao', name: T('豆包（火山方舟）', 'Doubao (Volcengine Ark)'), base: 'https://ark.cn-beijing.volces.com/api/v3', model: '', keyUrl: 'https://console.volcengine.com/ark' },
    { id: 'minimax', name: 'MiniMax', base: 'https://api.minimaxi.com/v1', model: '', keyUrl: 'https://platform.minimaxi.com/' },
    { id: 'siliconflow', name: T('硅基流动', 'SiliconFlow'), base: 'https://api.siliconflow.cn/v1', model: '', keyUrl: 'https://cloud.siliconflow.cn/account/ak' },
    { id: 'openrouter', name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', model: '', keyUrl: 'https://openrouter.ai/settings/keys' },
  ]; });
  R.presetOf = (base) => R.PRESETS.find((p) => p.base === String(base || '').trim().replace(/\/+$/, '')) || null;
  // 这几家默认会先思考再回答，翻译用不着：关掉，快很多。别家不认这个参数，不带
  R.compatExtra = (base) => (/\b(deepseek\.com|bigmodel\.cn|volces\.com)\b/.test(base || '') ? { thinking: { type: 'disabled' } } : {});

  // ---- X 帖子「翻」「问」「改」用哪家、哪个模型、多强的推理 ----
  // 各家的模型、强度分开记，切过去再切回来还是原来选的。强度空 = 不传，用模型默认
  // suf：存在设置里的键名后缀，例如 xEdit + Openai + Model。cpa = 本机 CLIProxyAPI（ChatGPT / SuperGrok 订阅）
  R.CPA_BASE = 'http://127.0.0.1:8317/v1';
  table(() => { R.X_LINES = [
    { id: 'claude', name: 'Claude', suf: '' },
    { id: 'openai', name: 'OpenAI', suf: 'Openai' },
    { id: 'gemini', name: 'Gemini', suf: 'Gemini' },
    { id: 'qwen', name: T('千问', 'Qwen'), suf: 'Qwen' },
    { id: 'compat', name: T('其他模型', 'Other model'), suf: 'Compat' },
    { id: 'cpa', name: T('本机 CPA', 'Local CPA'), suf: 'Cpa' },
  ]; });
  // 选的那家没 Key 或出错时，按这个顺序找下一家
  const X_ORDER = ['claude', 'cpa', 'openai', 'gemini', 'qwen', 'compat'];
  table(() => { R.X_FEATS = {
    xTranslate: { name: T('翻', 'Translate'), claude: ['claude-sonnet-5-5', 'low'], openai: ['gpt-6-luna', 'none'], gemini: ['gemini-3.5-flash-lite', 'low'], qwen: ['qwen3.8-flash', ''], compat: ['', ''], cpa: ['gpt-6.2-sol', 'low'] },
    xAnalyze: { name: T('问', 'Ask'), claude: ['claude-sonnet-5-5', 'medium'], openai: ['gpt-6-luna', 'medium'], gemini: ['gemini-3.8-flash', 'medium'], qwen: ['qwen3.8-flash', ''], compat: ['', ''], cpa: ['gpt-6.3-astra', 'medium'] },
    xEdit: { name: T('改', 'Fix'), claude: ['claude-sonnet-5-5', 'low'], openai: ['gpt-6-luna', 'low'], gemini: ['gemini-3.8-flash', 'low'], qwen: ['qwen3.8-flash', ''], compat: ['', ''], cpa: ['gpt-6.3-astra', 'low'] },
  }; });
  // 不认识的 via（旧设置的 auto / relay22）都当 Claude
  R.xPick = (s, feat) => {
    const d = R.X_FEATS[feat], get = (k, dv) => (typeof s?.[feat + k] === 'string' ? s[feat + k] : dv);
    const out = { via: R.X_LINES.some((l) => l.id === s?.[feat + 'Via']) ? s[feat + 'Via'] : 'claude' };
    for (const l of R.X_LINES) out[l.id] = { model: get(l.suf + 'Model', '') || (l.id === 'compat' ? s?.tlCompat?.model || '' : d[l.id][0]), effort: get(l.suf + 'Effort', d[l.id][1]) };
    return out;
  };
  R.xKey = (s, id) => (id === 'gemini' ? s?.keys?.gemini || s?.keys?.geminiPaid || '' : R.keyOf(id, s));
  // 实际会按什么顺序用：选的那家在前，后面是别的有 Key 的
  R.xOrder = (s, feat) => { const via = R.xPick(s, feat).via; return [via, ...X_ORDER.filter((x) => x !== via)].filter((id) => R.xKey(s, id)); };
  // 本机 CPA 列出来的模型里只留能写字的（生图、视频、配音、内部用的不要；这几个 12-21 实测调不通）
  R.cpaTextModel = (id) => !/image|imagine|video|tts|voice|auto-review|chat-thinking|^grok-build-0/i.test(id);
  // CPA 上的 GPT 收 reasoning_effort 这几档（12-21 实测都收）；Grok 没有档位，用默认
  R.cpaEfforts = (id) => (/^gpt-/.test(id) ? ['none', 'low', 'medium', 'high', 'xhigh'] : []);
  // 各家的模型有哪几档推理强度（Claude 的由 /v1/models 告诉，不在这里）
  R.lineEfforts = (line, id) => (line === 'openai' || line === 'cpa' ? R.cpaEfforts(id) : line === 'gemini' ? ['low', 'medium', 'high'] : []);
  // OpenAI、Gemini、千问列出来的模型里只留能写字的新模型
  R.textModel = (line, id) => !/image|audio|video|tts|voice|live|realtime|transcri|translat|embed|search|moderation|vision-exp|asr|ocr|robot|computer|instruct|lyria|imagen|veo|omni|codex|-mt-/i.test(id) &&
    (line === 'openai' ? /^gpt-[5-9]/.test(id) : line === 'gemini' ? /^gemini-[3-9]/.test(id) : line === 'qwen' ? /^qwen/.test(id) : true);
})();
