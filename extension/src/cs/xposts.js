// X（推特）帖子：给每条帖子加几个小按钮。时间线上放在底下那排最右边（分享后面），帖子详情页放在右上角 Grok 图标左边
//  「翻」帖子文字和目标语言不一样时才出现（X 自己翻过的会标成目标语言，就不出现）；点了即时翻译，再点切回原文
//  复制图标：点了把整条帖子（作者、时间、链接、全文、译文、引用、图片视频地址、互动数）复制成纯文本，不花钱
//  下载箭头：帖子（连引用帖）里有图或视频时才出现，点一下全部下载，图片取原图、视频取最高清，不花钱；存好了变成绿色对号。
//    点开大图、视频的界面里，底下那一排最右边也有，只下正在看的这一个
//  「问」点一下让模型分析这条帖子：背景、要点、立场、要注意的地方；按住半秒弹出输入框，只答你问的（2026-12-25 前叫「析」）。分析下面有输入框，可以接着问；问新的一句时前面的收起来，点标题再展开
//  「改」在回复框、发帖框的「回复」「发帖」按钮左边：把口述的草稿改顺，直接换进框里；点「原」换回原文。不会替用户发出去
//  「英」在「改」右边：改顺后写成英文（设置里可换成别的语言，或不显示）
// 线路（Claude API / 本机 CPA）、模型、推理强度在设置页选；选的那条不行就换另一条
(() => {
  const XLS = globalThis.XLS;
  if (!XLS || window.top !== window) return;
  const testPage = location.hostname === 'localhost' && /^\/xmock(\/|$)/.test(location.pathname); // 测试用的仿真页面（/xmock/用户/status/编号 仿帖子详情页）
  // 每次加载一个编号：插件重载后会把新脚本补进已打开的 X 页面，旧脚本留下的按钮（点了没反应）按编号认出来换掉
  // 编号前半是加载时间：新脚本只换掉比自己旧的按钮，旧脚本不会反过来换掉新的
  const GEN = Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  const older = (g) => !g || parseInt(g, 10) < parseInt(GEN, 10) || (parseInt(g, 10) === parseInt(GEN, 10) && g !== GEN);
  if (!testPage && !/(^|\.)(x|twitter)\.com$/.test(location.hostname)) return;

  const CSS = `
  :host { display: inline-flex; align-items: center; gap: 2px; margin-right: 2px; vertical-align: middle; }
  :host([data-line]) { display: flex; justify-content: flex-end; margin: 6px 0 0; }
  button { all: unset; cursor: pointer; font: 600 13px/1 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; color: rgb(113,118,123);
    min-width: 26px; height: 26px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; padding: 0 4px; box-sizing: border-box; }
  button:hover { color: rgb(29,155,240); background: rgba(29,155,240,.1); }
  button.on { color: rgb(29,155,240); }
  button.got, button.got:hover { color: rgb(0,186,124); }
  button.got:hover { background: rgba(0,186,124,.12); }
  button.busy { animation: blink 1s infinite; }
  button.an, button.why { position: relative; }
  button.has::after { content: ''; position: absolute; top: 3px; right: 2px; width: 5px; height: 5px; border-radius: 50%; background: rgb(29,155,240); }
  button.hold { color: rgb(29,155,240); background: rgba(29,155,240,.28); transform: scale(1.18); transition: transform .4s, background .4s; }
  button[hidden] { display: none; }
  @keyframes blink { 50% { opacity: .35; } }`;

  let settings = null;
  const load = async () => { settings = await XLS.useSettings(); };
  load();
  try { chrome.storage.onChanged.addListener((c) => { if (c.settings) load().then(loadAsked); if (c.xMemoCleared) forget(); }); } catch (e) {}

  const cache = new Map(); // 帖子编号|目标语言 → { key, tr: Map(段落原文 → 译文), via, an: { text, via, turns… } }
  // ---- 记录存在电脑上（后台 x-memo.js），刷新、关了页面再回来还在 ----
  let gen = 0;            // 清空一次加一：清空前留在页面上的，之后不再存回去
  let asked = new Set();  // 有分析或问答的帖子，「问」上点个小点
  const memoOn = () => settings?.xMemoDays !== 0 && XLS.alive();
  const pick = (t) => ({ q: t.q, a: t.a, src: t.src, via: t.via, at: t.at, stopped: t.stopped, hide: t.hide, next: t.next });
  const trOf = (c) => (c.why && cache.get(c.key.slice(0, -4))?.tr) || c.tr; // 「分」的记录借用同一条帖子的译文
  async function save(c) {
    if (!c.key || c.gen !== gen || !memoOn()) return;
    const n = c.an, an = n && (n.text || n.turns.length) ? { text: n.text, src: n.src, via: n.via, at: n.at, ctx: n.ctx, hide: n.hide, next: n.next, turns: n.turns.map(pick) } : null;
    const r = await XLS.bg('x.memoPut', { key: c.key, rec: { tr: [...trOf(c)], via: c.via, an, ...(c.who ? { who: c.who } : {}) } }).catch(() => null); // 存不上不影响用
    if (r?.up) c.up = r.up;
    if (r?.asked && c.gen === gen) { asked.add(c.key); showAllAsked(); hist.refresh(); }
  }
  // 打开前先取存下来的：别的标签页里刚问过的也能接上。最多等 2 秒，取不到就用页面上记着的
  async function recall(c) {
    if (!c.key || !memoOn() || [...running.keys()].some((a) => cacheOf(a, c.why) === c)) return;
    const r = await Promise.race([XLS.bg('x.memoGet', { key: c.key }).catch(() => null), new Promise((res) => setTimeout(res, 2000))]);
    if (!(r?.up > (c.up || 0)) || c.gen !== gen) return;
    for (const [k, v] of r.tr || []) if (!c.tr.has(k)) c.tr.set(k, v);
    c.via ||= r.via;
    if (r.an) { c.an = r.an; const t = c.an.turns.at(-1); c.an.last = t && !(t.at < c.an.at) ? t : c.an; }
    c.up = r.up;
  }
  async function loadAsked() {
    if (!XLS.alive()) return;
    const k = await XLS.bg('x.memoKeys').catch(() => null);
    if (Array.isArray(k)) { asked = new Set(k); showAllAsked(); }
  }
  // 设置里点了清空：页面上记着的也丢掉，开着的框关上
  function forget() {
    gen++; cache.clear(); asked.clear();
    for (const art of [...running.keys()]) stopRun(art);
    for (const b of document.querySelectorAll('.xls-an')) { const art = b.closest('article'); b.remove(); if (art) anOff(art); }
    showAllAsked(); hist.refresh();
  }
  const ago = (at) => { const h = (Date.now() - at) / 36e5, d = Math.floor(h / 24), n = d || Math.floor(h); return !(h >= 1) ? '' : d ? T(`${n} 天前`, `${n} day${n > 1 ? 's' : ''} ago`) : T(`${n} 小时前`, `${n} hour${n > 1 ? 's' : ''} ago`); };
  const langLabel = (code) => { try { return new Intl.DisplayNames([T('zh-Hans', 'en')], { type: 'language' }).of(code) || code; } catch (e) { return code; } };
  const targetName = () => (XLS.LANGS.find((l) => l.id === settings.targetLang) || XLS.LANGS[0]).name;
  const stop = (e) => { e.stopPropagation(); };
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // 2026-12-11 X 改版：去掉了全部 data-testid，也没有 <time> 了。帖子是 article[data-xp-post]，
  // 引用的帖子是套在里面的另一个 article；正文是 div[data-xp-text][lang]（X 自动翻过的正文没有 lang）。
  // 新旧两套选择器都留着，哪套命中用哪套。
  const POST_SEL = 'article[data-xp-post], article[data-testid="tweet"]';
  // 转帖（个人主页的「转帖」页等，2026-12-15 看的真实页面）外面还包着一层：article[data-xp-post] 里是「某某 已转帖」那行
  // 加一个 article，里面这个才是帖子。外层自己没有作者、点赞这些，靠这个和「帖子里套着引用帖」区分
  const isWrap = (a) => [...a.children].some((c) => c.tagName === 'ARTICLE') &&
    ![...a.querySelectorAll('[data-engagement-action], [data-xp-author], [data-testid="User-Name"]')].some((x) => x.closest('article') === a);
  const ownPost = (el) => {
    let a = el.closest('article');
    for (let p; (p = a?.parentElement?.closest('article')) && !isWrap(p);) a = p;
    return a;
  };
  // 页面上所有的帖子（不含引用帖；转帖取里面那层）
  const allPosts = () => [...document.querySelectorAll(POST_SEL)].filter((a) => !a.parentElement?.closest('article'))
    .flatMap((a) => (isWrap(a) ? [...a.children].filter((c) => c.tagName === 'ARTICLE') : [a]));
  const nestedPost = (art) => [...art.querySelectorAll('article')].find((a) => a !== art) || null;
  // 帖子自己的 /用户名/status/数字 链接（不取引用帖里的）
  const statusLink = (art) => {
    const own = (x) => x.closest('article') === art;
    const links = [...art.querySelectorAll('a[href*="/status/"]')].filter(own);
    return links.find((x) => x.querySelector('time')) || links.find((x) => /-time$/.test(x.id || '')) ||
      links.find((x) => /^\/[^/]+\/status\/\d+\/?$/.test(x.getAttribute('href') || ''));
  };
  const postId = (art) => {
    const a = statusLink(art);
    return a && (a.getAttribute('href').match(/\/status\/(\d+)/) || [])[1];
  };
  // 帖子编号里带着发帖时间（雪花 ID）：新版页面没有 <time> 时用它
  const idTime = (id) => { try { return new Date(Number(BigInt(id) >> 22n) + 1288834974657).toISOString(); } catch (e) { return ''; } };
  // 需要翻译的段落：语言已知、不是目标语言（X 自己翻过的会改成目标语言的代码）
  const SKIP_LANG = /^(und|zxx|qme|qht|qam|qct|qst|art)$/;
  const needTl = (el) => {
    const lang = (el.getAttribute('lang') || '').trim();
    return lang && !SKIP_LANG.test(lang) && el.innerText.trim() && !XLS.isTargetLang(lang, '', settings.targetLang);
  };
  // 帖子正文（含引用帖的正文）：新版 div[data-xp-text]，X 自动翻过的正文只有 span[id$="-text"] 外面那层 div[dir]
  const textEls = (art) => {
    const set = new Set(art.querySelectorAll('[data-xp-text], [data-testid="tweetText"]'));
    for (const sp of art.querySelectorAll('span[id$="-text"]')) { const d = sp.closest('div[dir]'); if (d && art.contains(d)) set.add(d); }
    // 引用帖里 X 自动翻过的正文连 id 都没有：认 div[dir].text-body，排除作者名（在 [data-xp-author] 的链接里）
    for (const d of art.querySelectorAll('article div[dir].text-body')) if (!d.closest('[data-xp-author], a')) set.add(d);
    // 详情页的主帖被 X 自动翻过以后，正文只剩 div[dir].text-lead，没有 id 也没有 lang（2026-12-28 真实页面）：认「显示原文」那一行的下一个
    for (const ic of art.querySelectorAll('[data-icon="icon-logo-grok"]')) {
      if (ic.closest('button, a')) continue;
      let row = ic.parentElement;
      while (row && row !== art && !row.nextElementSibling?.matches('div[dir]')) row = row.parentElement;
      if (row && row !== art && xSwitch(row)) set.add(row.nextElementSibling);
    }
    return [...set].filter((el) => ownPost(el) === art && !el.closest('.xls-tr'))
      .filter((el, _, all) => !all.some((o) => o !== el && o.contains(el)));
  };

  function readPost(art) {
    const names = (el) => {
      const t = (el?.innerText || '').split('\n').map((x) => x.trim()).filter(Boolean);
      return { author: t[0] || '', handle: t.find((x) => x.startsWith('@')) || '' };
    };
    const quoteBox = nestedPost(art) ||
      [...art.querySelectorAll('div[role="link"]')].find((d) => d.querySelector('[data-testid="tweetText"], [data-testid="User-Name"]'));
    const els = textEls(art);
    const main = els.find((el) => !quoteBox || !quoteBox.contains(el));
    const q = quoteBox && els.find((el) => quoteBox.contains(el));
    // 配图和视频封面：自己的和引用帖里的分开记（引用帖常常只有一张截图，没有文字）
    const media = (inQuote) => {
      const out = [], seen = new Set();
      for (const el of art.querySelectorAll('img, video')) {
        if (!!(quoteBox && quoteBox.contains(el)) !== inQuote || el.closest('.xls-an, .xls-tr')) continue;
        const src = (el.tagName === 'VIDEO' ? el.poster : el.src) || '';
        const m = src.match(/^https:\/\/pbs\.twimg\.com\/(media|amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\/[^?]+/);
        if (!m || seen.has(m[0])) continue;
        seen.add(m[0]);
        out.push({ url: src.replace(/name=\w+/, 'name=medium'), video: m[1] !== 'media' });
      }
      return out;
    };
    const isMore = (e) => /^(显示更多|Show more|顯示更多)$/.test(e.innerText.trim());
    const card = art.querySelector('[data-testid="card.wrapper"]');
    // 作者：老版 User-Name、新版 data-xp-author 那一块；都没有就取帖子开头几行（置顶帖第一行是「已置顶」，不是名字）
    const nameEl = (box) => box.querySelector('[data-testid="User-Name"], [data-xp-author]') || box;
    const head = (box) => { const n = names(nameEl(box)); return n.handle ? n : { author: n.author, handle: '' }; };
    const showMore = [...art.querySelectorAll('button, a, span[role="button"]')]
      .some((e) => (!quoteBox || !quoteBox.contains(e)) && isMore(e));
    // 插件自己翻出来、正显示着的译文
    const trOf = (el) => (el?.dataset.xlsTr === 'on' && el.nextElementSibling?.classList.contains('xls-tr') ? el.nextElementSibling.lastElementChild.textContent : '');
    const id = postId(art);
    const qMedia = quoteBox ? media(true) : [];
    const quote = quoteBox && {
      ...head(quoteBox),
      text: q?.innerText || '',
      translated: trOf(q),
      truncated: [...quoteBox.querySelectorAll('button, a, span')].some(isMore),
      images: qMedia,
      // 既没正文也没图（长文章、投票之类）：把框里显示的字都带上
      other: q || qMedia.length ? '' : quoteBox.innerText.replace(/\s*\n\s*/g, '\n').slice(0, 800),
    };
    return {
      ...head(art),
      time: art.querySelector('time')?.getAttribute('datetime') || (id ? idTime(id) : ''),
      text: main?.innerText || '',
      translated: trOf(main),
      truncated: !!art.querySelector('[data-testid="tweet-text-show-more-link"]') || showMore,
      quote: quote || null,
      card: card ? card.innerText.replace(/\s+/g, ' ').slice(0, 300) : '',
      images: media(false),
    };
  }

  // 这条帖子回复的是哪条（2026-12-22 看的真实页面）：
  //  时间线（主页、某人的「回复」页）上，回复和它的上一楼放在同一个格子 li[data-xp-cell] 里，上一楼在前；
  //  帖子详情页上每条一个格子：网址里那条（主帖）和它上面的楼层是一串，上一条就是它回复的；主帖下面的评论回复的是主帖。
  // 认不出就返回 null，由后台看情况用 FxTwitter 查
  function parentOf(art) {
    const posts = allPosts(), i = posts.indexOf(art);
    if (i < 0) return null;
    const cell = art.closest('li[data-xp-cell], [data-testid="cellInnerDiv"]');
    const prev = cell && posts.slice(0, i).reverse().find((p) => cell.contains(p));
    if (prev) return { art: prev, rel: 'reply' };
    const sid = (location.pathname.match(/\/status\/(\d+)/) || [])[1];
    const fi = sid ? posts.findIndex((p) => postId(p) === sid) : -1;
    if (fi < 0) return null;
    if (i <= fi) return i > 0 ? { art: posts[i - 1], rel: 'reply' } : null;
    return { art: posts[fi], rel: 'thread' };
  }
  function parentPost(art) {
    const pa = parentOf(art);
    if (!pa) return null;
    const p = readPost(pa.art);
    return { id: postId(pa.art) || '', rel: pa.rel, author: p.author, handle: p.handle, time: p.time, text: p.text, translated: p.translated,
      truncated: p.truncated, card: p.card, images: p.images, quote: p.quote };
  }

  // ---------- X 自带的翻译（2026-12-27 看的真实页面） ----------
  // X 翻过的正文，上面有一行：Grok 图标 + 「显示原文 / 显示翻译」+ 齿轮（齿轮有 aria-label，切换那个没有）；下一个就是正文。
  // 引用帖有自己的一行。点切换后这一行和正文都会换成新的元素，外面那层不变。正在显示原文时正文有 data-xp-text 和 lang，译文没有。
  // 两边的文字 X 都已经取好了，几十毫秒就换过来。这里只替读者点他正在看的这一条，不批量点，也不碰 X 的接口
  // 认得很死：图标不在按钮里（帖子右上角的 Grok 图标是按钮），切换按钮和图标在同一层、那一层没有别的按钮。宁可认不出，也不能点到「关注」「订阅」
  const xSwitch = (row) => {
    if (!row || row.matches('.xls-tr, article, a, button') || row.querySelector('[data-xp-author], [data-engagement-action], xls-xbtns, a')) return null;
    const ic = [...row.querySelectorAll('[data-icon="icon-logo-grok"]')].filter((i) => !i.closest('button, a'));
    const bs = ic.length === 1 ? [...(ic[0].closest('div')?.children || [])].filter((b) => b.tagName === 'BUTTON') : [];
    return bs.length === 1 && row.contains(bs[0]) && !bs[0].hasAttribute('aria-label') && bs[0].innerText.trim() ? bs[0] : null;
  };
  const xRow = (el) => (xSwitch(el.previousElementSibling) ? el.previousElementSibling : null);
  const isOrig = (el) => { const l = el.getAttribute('lang'); return !!l && !XLS.isTargetLang(l, '', settings.targetLang); };
  // X 翻成的是它界面的语言：和我们的目标语言不一样就不用它的
  // 一家 Key 都没填：不去碰那些模型，也走 X 自带的 + Chrome 自带的
  const xFree = () => settings?.localFree !== false && !XLSRoute.xOrder(settings, 'xTranslate').length;
  const xOwn = () => (settings?.xTranslateX === true || xFree()) && XLS.isTargetLang(document.documentElement.lang, '', settings.targetLang);
  async function flip(box, toOrig) {
    const now = () => { const row = [...box.children].find(xSwitch), el = row?.nextElementSibling; return row && el && !el.matches('.xls-tr') ? { row, el } : null; };
    const cur = now();
    if (!cur) return null;
    if (isOrig(cur.el) === toOrig) return cur.el;
    xSwitch(cur.row).click();
    let at = Date.now();
    for (const end = at + 6000; Date.now() < end;) {
      await new Promise((r) => setTimeout(r, 30));
      const n = now();
      if (n && (isOrig(n.el) !== toOrig || !n.el.innerText.trim()) && Date.now() - at > 1000) { at = Date.now(); xSwitch(n.row).click(); continue; } // 页面刚打开时点了没反应，或者 X 说「重试」；真在翻的时候 X 会收起这个按钮。点完重新认，别读到只出了一半的字
      if (n && isOrig(n.el) === toOrig && n.el.innerText.trim()) return n.el;
    }
    return null;
  }
  // 两边的文字都取到手，最后停在原文上；拿不到返回 null
  async function xPair(el) {
    const box = xRow(el)?.parentElement;
    if (!box) return null;
    const was = !isOrig(el);
    let tr = el.innerText;
    if (!was) { const t = await flip(box, false); if (!t) return null; tr = t.innerText; }
    const o = await flip(box, true);
    return o && tr.trim() && tr.trim() !== o.innerText.trim() ? { el: o, tr, was } : null;
  }

  // 回复列表里 X 不给回复译文，点开那条自己的页面才有。读者点了「翻」，就在当前页后面打开那条的页面（X 的页面允许嵌在自己的页面里），
  // 像点开看一样按一下它的「显示翻译」，拿到译文就关掉（2026-12-27 真实页面：两三秒）。一次点击只开这一条，不提前开、不批量开
  // 返回 { main, quote }（正文、引用帖的译文）；X 也没有翻返回 {}；打不开、等太久返回 null
  const peeked = new Map(); // 帖子编号 → 结果，再点就不用重开
  async function peek(art, want) {
    const m = linkOf(art), id = m && m[2];
    if (!m || id === pageId()) return {};
    const had = peeked.get(id);
    if (had && want.every((w) => had[w])) return had;
    const f = document.createElement('iframe');
    f.setAttribute('data-xls-peek', ''); f.setAttribute('aria-hidden', 'true');
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin'); // 不许弹窗、不许带着当前页跳走
    f.allow = "autoplay 'none'"; f.inert = true; f.tabIndex = -1;
    f.style.cssText = 'position:fixed;left:0;top:0;width:600px;height:900px;opacity:0;pointer-events:none;z-index:-1;border:0';
    // 那一页加载时会抢光标：立刻还给读者正在用的地方
    let last = document.activeElement;
    let lost = false; // 光标元素还回来了不算完，键盘还对着后台那一页，要连窗口一起拿回来（在 blur 事件里做不成，得等它结束）
    const back = () => {
      if (!lost && document.activeElement !== f) return;
      lost = false; f.blur(); window.focus();
      if (last && last !== document.body && last.isConnected) last.focus({ preventScroll: true });
    };
    const keep = (e) => { if (e.target !== f) last = e.target; };
    const onBlur = () => { if (document.activeElement === f) { lost = true; setTimeout(back, 0); } };
    document.addEventListener('focusin', keep, true); window.addEventListener('blur', onBlur);
    f.src = location.origin + m[1];
    document.body.append(f);
    const out = {}, t0 = Date.now(), clicked = {}, retry = {};
    let seen = 0, mainAt = 0;
    try {
      while (Date.now() - t0 < 12000 && XLS.alive()) {
        await new Promise((r) => setTimeout(r, 60));
        back();
        let d; try { d = f.contentDocument; } catch (e) { return null; }
        if (!d?.body || !d.location.pathname.includes('/status/' + id)) continue;
        for (const v of d.querySelectorAll('video')) { v.muted = true; v.pause(); }
        const a = [...d.querySelectorAll('article')].filter((x) => !x.parentElement.closest('article'))
          .find((x) => [...x.querySelectorAll('a[href]')].some((l) => l.closest('article') === x && new RegExp(`/status/${id}$`).test(l.getAttribute('href'))));
        if (!a) continue;
        seen ||= Date.now();
        for (const ic of a.querySelectorAll('[data-icon="icon-logo-grok"]')) {
          if (ic.closest('button, a')) continue;
          const row = ic.closest('div')?.parentElement, el = row?.nextElementSibling, sw = xSwitch(row); // 正在翻的时候没有切换按钮，字也可能只出了一半
          if (!sw || !el) continue;
          const who = row.closest('article') === a ? 'main' : 'quote';
          if (!isOrig(el) && el.innerText.trim()) out[who] = el.innerText.trim();
          else if (!isOrig(el)) { // X 偶尔翻译失败，显示「无法获取翻译 · 重试」，正文是空的（12-27 真实页面见过，再要一次就有了）：替读者按，最多两次
            if (Date.now() - (clicked[who] || 0) < 800) continue;
            retry[who] = (retry[who] || 0) + 1; clicked[who] = Date.now();
            if (retry[who] <= 2) sw.click();
          }
          else if (Date.now() - (clicked[who] || 0) > 500) { clicked[who] = Date.now(); sw.click(); } // 页面刚出来时点了没反应，隔半秒再点
        }
        if (want.every((w) => out[w] || retry[w] > 2)) break;
        // 正文到了，引用帖再等 2 秒；2.5 秒了连切换按钮都没有，就是 X 没翻
        if (out.main && Date.now() - (mainAt ||= Date.now()) > 2000) break;
        if (!out.main && !out.quote && !Object.keys(clicked).length && Date.now() - seen > 2500) return {}; // 有的话和正文一起出来（真实页面 0.4 秒），不用等太久
      }
    } finally { back(); f.remove(); document.removeEventListener('focusin', keep, true); window.removeEventListener('blur', onBlur); }
    if (!out.main && !out.quote) return null;
    if (peeked.size > 200) peeked.clear();
    peeked.set(id, out);
    return out;
  }

  // X 自己挑着翻，有的帖子连它自己的页面都没有「显示翻译」（12-27 真实页面：同一个人 6 条外语回复只给 3 条，看不出规律）。
  // 这种用 Chrome 自带的翻译补（Translator，Chrome 138+）：在读者电脑本地跑，免费、不用 Key，不是我们接的那些模型
  // 语言包没下过的先不动，返回 'download'，等读者点了再下。返回 'ok' | 'download' | 'no'（浏览器不支持、这种语言没有）
  async function chromeTr(art, btn, els, load) {
    if (typeof Translator === 'undefined') return 'no';
    let res = 'no';
    for (const el of els) {
      const o = { sourceLanguage: el.getAttribute('lang'), targetLanguage: settings.targetLang === 'zh-Hans' ? 'zh' : settings.targetLang };
      try {
        const st = await Translator.availability(o);
        if (st === 'unavailable') continue;
        if (st !== 'available' && !load) { if (res === 'no') res = 'download'; continue; }
        const t = await Translator.create(load ? { ...o, monitor: (m) => m.addEventListener('downloadprogress', (e) => load(e.loaded)) } : o);
        const out = [];
        for (const line of el.innerText.split('\n')) out.push(line.trim() ? await t.translate(line) : ''); // 一行一行翻，换行不会丢
        t.destroy();
        const tr = out.join('\n').trim();
        if (!tr || tr === el.innerText.trim() || !el.isConnected || el.dataset.xlsTr === 'on') continue;
        putTr(art, btn, el, tr, T('Chrome 自带翻译', 'Chrome'), true);
        res = 'ok';
      } catch (e) { /* 这段翻不了，看下一段 */ }
    }
    return res;
  }
  function askChrome(art, btn, left, none) {
    const box = showBox(art, `<span style="color:rgb(113,118,123)">${none === 'free' ? (settings.keysOff ? T('Key 都关着。可以', 'All keys are off. ') : T('还没填 Key。可以', 'No API key yet. ')) : none ? T('X 没有翻这条。可以', 'X has no translation for this post. ') : T('X 的译文没取到。可以', 'Couldn’t get X’s translation. ')}</span><span class="xls-dl" style="cursor:pointer;color:rgb(29,155,240)">${T('用 Chrome 自带的翻译', 'Use Chrome’s built-in translation')}</span><span class="xls-dlt" style="color:rgb(113,118,123)">${T('，免费，第一次要下载语言包', ' (free, downloads a language pack the first time)')}</span> <span class="xls-x" style="cursor:pointer;float:right;color:rgb(113,118,123)">✕</span>`, 'xls-note');
    box.querySelector('.xls-dl').addEventListener('click', async (e) => {
      if (!e.isTrusted || btn.classList.contains('busy')) return;
      btn.classList.add('busy');
      const say = box.querySelector('.xls-dlt');
      say.textContent = T('，正在下载语言包…', ' (downloading…)');
      try {
        const r = await chromeTr(art, btn, left(), (p) => { say.textContent = T(`，正在下载语言包 ${Math.round(p * 100)}%`, ` (downloading ${Math.round(p * 100)}%)`); });
        if (r === 'ok') box.remove();
        else if (box.isConnected) showNote(art, T('Chrome 没翻成，再点一次「翻」试试', 'Chrome couldn’t translate it. Click Translate to try again'));
      } finally { btn.classList.remove('busy'); }
    });
  }

  // ---------- 「翻」 ----------
  // under：原文留着，译文放在下面（用 X 的翻译时；X 自己只能二选一）。平常是译文换掉原文
  function putTr(art, btn, el, tr, via, under) {
    const box = document.createElement('div');
    box.className = 'xls-tr';
    box.style.cssText = `color:${getComputedStyle(el).color};font:${getComputedStyle(el).font};white-space:pre-wrap;word-break:break-word;${under ? 'margin-top:8px;padding-left:10px;border-left:2px solid rgba(113,118,123,.45);' : ''}`;
    const lang = esc(langLabel(el.getAttribute('lang'))), v = esc(via || ''), link = under ? T('收起', 'Hide') : T('显示原文', 'Show original');
    box.innerHTML = `<div style="font-size:13px;color:rgb(113,118,123);margin-bottom:2px">${T(`译自 ${lang}`, `Translated from ${lang}`)} · ${v} · <span class="xls-orig" style="color:rgb(29,155,240);cursor:pointer">${link}</span></div>`;
    const body = document.createElement('div');
    body.textContent = tr;
    box.appendChild(body);
    box.addEventListener('click', (e) => { stop(e); if (e.target.classList.contains('xls-orig')) toggleTl(art, btn); });
    if (!under) el.style.display = 'none';
    el.dataset.xlsTr = 'on';
    el.after(box);
    btn.classList.add('on');
  }
  // X 的译文没拿到：给个链接，新开那条的页面，到了自动翻
  const TL_HASH = '#xls-tl';
  const pageId = () => (location.pathname.match(/\/status\/(\d+)/) || [])[1] || '';
  let openTl = location.hash === TL_HASH ? pageId() : ''; // 从那个链接过来的：等 X 的译文出来，替读者点一次「翻」
  const linkOf = (art) => (statusLink(art)?.getAttribute('href') || '').match(/^(?:https:\/\/(?:x|twitter)\.com)?(\/[^/?#]+\/status\/(\d+))/);
  function noX(art, none) {
    const m = linkOf(art);
    if (!none && (!m || m[2] === pageId())) return showNote(art, T('X 的译文没取到，再点一次试试', 'Couldn’t get X’s translation. Try again'));
    if (none) return showNote(art, T('X 没有翻这条，Chrome 自带的翻译也用不了。想翻的话，到设置页给「翻」换一家模型', 'X has no translation for this post, and Chrome’s built-in translation isn’t available. To translate it, pick another provider for Translate in the settings'), true);
    showBox(art, `<span style="color:rgb(113,118,123)">${T('X 的译文没取到，可以再点一次，或者', 'Couldn’t get X’s translation. Try again, or ')}</span><a href="${location.origin}${esc(m[1])}${TL_HASH}" target="_blank" rel="noopener" style="color:rgb(29,155,240);text-decoration:none">${T('打开这条让 X 翻', 'open the post to translate it')}</a> <span class="xls-x" style="cursor:pointer;float:right;color:rgb(113,118,123)">✕</span>`, 'xls-note');
  }
  async function toggleTl(art, btn) {
    if (btn.classList.contains('busy')) return;
    const shown = textEls(art).filter((el) => el.dataset.xlsTr === 'on');
    if (shown.length) { // 正在显示译文：切回去
      for (const el of shown) {
        el.style.display = ''; el.dataset.xlsTr = 'off'; el.nextElementSibling?.classList.contains('xls-tr') && el.nextElementSibling.remove();
        if (el.dataset.xlsWas) { const row = xRow(el); if (row) flip(row.parentElement, false); } // 点之前 X 显示的是译文：还给它
      }
      btn.classList.remove('on');
      return;
    }
    if (xOwn()) { // 选了 X 自带翻译：先用 X 的，X 没翻的用 Chrome 自带的补，不换成接的那些模型（用户 2026-12-27 定）
      let got = false, had = false;
      art.querySelector('.xls-note')?.remove();
      btn.classList.add('busy');
      try {
        for (const el of textEls(art).filter(xRow)) {
          had = true;
          const p = await xPair(el);
          if (!p || !p.el.isConnected) continue;
          if (p.was) p.el.dataset.xlsWas = '1';
          putTr(art, btn, p.el, p.tr, T('X 自带翻译', 'X'), true);
          got = true;
        }
        // 这里没给译文的（多半是回复）：去那条自己的页面取
        const left = () => textEls(art).filter((el) => needTl(el) && el.dataset.xlsTr !== 'on' && !xRow(el)), who = (el) => (el.closest('article') === art ? 'main' : 'quote');
        const want = [...new Set(left().map(who))], r = want.length ? await peek(art, want) : null;
        for (const el of r ? left() : []) if (r[who(el)] && r[who(el)] !== el.innerText.trim()) { putTr(art, btn, el, r[who(el)], T('X 自带翻译', 'X'), true); got = true; }
        const rest = art.isConnected ? left() : [], c = rest.length ? await chromeTr(art, btn, rest) : 'no';
        if (c === 'ok') got = true;
        if (!got && art.isConnected) { if (c === 'download') askChrome(art, btn, left, !!r); else noX(art, !had && !!r); }
      } finally { btn.classList.remove('busy'); }
      return;
    }
    if (xFree()) { // X 的界面不是目标语言，用不了它的翻译：直接用 Chrome 自带的
      const left = () => textEls(art).filter((el) => needTl(el) && el.dataset.xlsTr !== 'on');
      if (!left().length) return;
      btn.classList.add('busy');
      try {
        const c = await chromeTr(art, btn, left());
        if (c === 'download') askChrome(art, btn, left, 'free'); else if (c !== 'ok') showNote(art, settings.keysOff ? T('Chrome 自带的翻译翻不了这条。Key 都关着，打开才能翻', 'Chrome’s built-in translation can’t handle this post, and all keys are off') : T('Chrome 自带的翻译翻不了这条。到设置页填一家 Key 就能翻', 'Chrome’s built-in translation can’t handle this post. Add an API key in settings to translate it'), true);
      } finally { btn.classList.remove('busy'); }
      return;
    }
    const todo = textEls(art).filter(needTl);
    if (!todo.length) return;
    const c = cacheOf(art);
    if (todo.some((el) => !c.tr.has(el.innerText))) {
      if (btn.classList.contains('busy')) return;
      btn.classList.add('busy');
      await recall(c);
      btn.classList.remove('busy');
    }
    const miss = todo.filter((el) => !c.tr.has(el.innerText));
    if (miss.length) {
      btn.classList.add('busy');
      try {
        // 帖子在时间线上被折叠（"显示更多"）：让后台取全文再翻正文那段
        const post = readPost(art);
        const truncIdx = post.truncated ? miss.findIndex((el) => el.innerText === post.text) : -1;
        const r = await XLS.bg('x.translate', { texts: miss.map((el) => el.innerText), langName: targetName(), id: postId(art), truncIdx });
        if (!r) return;
        miss.forEach((el, i) => c.tr.set(el.innerText, r.parts[i]));
        c.via = r.via;
        save(c);
      } catch (e) {
        showNote(art, T('翻译失败：', 'Translation failed: ') + e.message);
        return;
      } finally { btn.classList.remove('busy'); }
    }
    for (const el of todo) {
      const tr = c.tr.get(el.innerText);
      if (tr) putTr(art, btn, el, tr, c.via);
    }
  }

  // ---------- 「问」「分」 ----------
  // 「分」（按钮 .why）和「问」（.an）共用下面这套：同一个框、一样能接着问，只是提示词不同、记录分开存。一条帖子同时只开一个框
  const isWhy = (btn) => btn.classList.contains('why');
  const anOff = (art) => art.querySelector('xls-xbtns')?.shadowRoot?.querySelectorAll('.an, .why').forEach((b) => b.classList.remove('on', 'busy'));
  // 这个按钮自己的框开着就返回它；开着的是另一个按钮的就关掉
  function myBox(art, btn) {
    const box = art.querySelector('.xls-an');
    if (!box || box.xlsWhy === isWhy(btn)) return box;
    stopRun(art); box.remove(); anOff(art);
    return null;
  }
  function anchorFor(art) {
    // 底下那排回复、转发、点赞：新版认点赞按钮所在的那一排
    const like = [...art.querySelectorAll('[data-engagement-action="like"]')].find((b) => b.closest('article') === art);
    const g = like && like.closest('[role="group"]');
    if (g && art.contains(g)) return g;
    const groups = [...art.querySelectorAll('[role="group"]')].filter((g) => g.closest('article') === art);
    return groups[groups.length - 1] || null;
  }
  function showBox(art, html, cls = 'xls-an') {
    art.querySelector('.' + cls)?.remove();
    const box = document.createElement('div');
    box.className = cls;
    const color = getComputedStyle(art).color;
    box.style.cssText = `margin:10px 0 4px;padding:12px 14px;border:1px solid rgba(113,118,123,.45);border-radius:14px;color:${color};font:15px/1.55 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;cursor:auto;user-select:text;`;
    box.innerHTML = html;
    box.addEventListener('click', (e) => { stop(e); if (e.target.classList.contains('xls-x')) { box.remove(); if (cls === 'xls-an') { stopRun(art); anOff(art); } } });
    const at = anchorFor(art);
    if (at) at.before(box); else art.appendChild(box);
    return box;
  }
  const showNote = (art, msg, ok = false) => showBox(art, `<span style="color:${ok ? 'rgb(113,118,123)' : 'rgb(244,33,46)'}">${esc(msg)}</span> <span class="xls-x" style="cursor:pointer;float:right;color:rgb(113,118,123)">✕</span>`, 'xls-note');
  // 简单的 Markdown：标题、粗体、列表、段落
  function md(t) {
    const links = [];
    const link = (_, name, url) => `\u0000${links.push(`<a href="${url}" target="_blank" rel="noopener noreferrer" style="color:rgb(29,155,240);text-decoration:none">${name}</a>`) - 1}\u0000`;
    return esc(t).replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s()"'<>]+)\)/g, link).split('\n').map((l) => {
      l = l.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*\w])\*([^*\s](?:[^*]*[^*\s])?)\*(?![*\w])/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.92em;background:rgba(113,118,123,.2);border-radius:4px;padding:1px 4px">$1</code>');
      if (/^#{1,6}\s/.test(l)) return `<div style="font-weight:700;margin:8px 0 2px">${l.replace(/^#+\s*/, '')}</div>`;
      if (/^\s*[-*•]\s/.test(l)) return `<div style="padding-left:1.1em;text-indent:-.8em">• ${l.replace(/^\s*[-*•]\s/, '')}</div>`;
      return l.trim() ? `<div>${l}</div>` : '<div style="height:6px"></div>';
    }).join('').replace(/\u0000(\d+)\u0000/g, (_, i) => links[i]);
  }
  // 联网查过的：最下面一行小字列出处，点开是原网页
  const srcHtml = (src) => (src?.length ? `<div class="xls-src" style="color:rgb(113,118,123);font-size:13px;margin-top:6px;overflow-wrap:anywhere">${src[0].seen ? T('查到的网页：', 'Pages found: ') : T('来源：', 'Sources: ')}${src.filter((s) => /^https?:\/\//.test(s.url)).map((s) => `<a href="${esc(s.url)}" title="${esc(s.title || s.url)}" target="_blank" rel="noopener noreferrer" style="color:rgb(29,155,240);text-decoration:none">${esc(s.host)}</a>`).join(' · ')}</div>` : '');
  // 正在生成的分析或回答：帖子 → { port, onStop }；关掉分析框就断开，后台停止生成
  const running = new Map();
  function stopRun(art) {
    const r = running.get(art);
    if (!r) return;
    running.delete(art);
    try { r.port.disconnect(); } catch (e) {}
    r.onStop?.();
  }
  // 让后台边生成边发回来。on.text(到目前为止的字, 用的模型, 换家说明, 正在查什么)、on.done(结果)、on.fail(原因)、on.stop()（用户停的，或框没了）
  function stream(art, box, msg, on) {
    let port;
    try { port = chrome.runtime.connect({ name: 'xls-xanalyze' }); } catch (e) { return false; }
    const run = { port };
    running.set(art, run);
    let via = '', text = '', note = '', find = '', timer = 0;
    const paint = () => {
      timer = 0;
      if (running.get(art) !== run) return;
      if (!box.isConnected) stopRun(art); else on.text(text, via, note, find);
    };
    const later = () => { if (!timer) timer = setTimeout(paint, 60); };
    const finish = () => { clearTimeout(timer); timer = 0; running.delete(art); try { port.disconnect(); } catch (e) {} };
    run.onStop = () => { clearTimeout(timer); timer = 0; on.stop(text, via); };
    port.onMessage.addListener((m) => {
      if (running.get(art) !== run) return;
      if (m.type === 'start') { via = m.via; text = ''; find = ''; note = m.after ? T(`${m.after.replace(/ ?[（(].*$/, '')}没成功，改用 ${m.via}`, `${m.after.replace(/ ?[（(].*$/, '')} didn’t work, using ${m.via}`) : ''; later(); }
      else if (m.type === 'delta') { text += m.text; find = ''; later(); }
      else if (m.type === 'search') { if (m.reset) text = ''; find = m.q ? T(`正在网上查：${m.q}`, `Searching the web: ${m.q}`) : T('正在网上查…', 'Searching the web…'); later(); }
      else if (m.type === 'done') { finish(); on.done(m); }
      else if (m.type === 'error') { finish(); on.fail(m.error); }
    });
    port.onDisconnect.addListener(() => { if (running.get(art) === run) { finish(); on.fail(''); } });
    port.postMessage(msg);
    return true;
  }
  const GREY = 'color:rgb(113,118,123);font-size:13px';
  const noteHtml = (t) => (t ? `<div style="${GREY};margin-bottom:4px">${esc(t)}</div>` : '');
  const SEND = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="M6 11l6-6 6 6"/></svg>';
  const HALT = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>';
  const CHEV = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none;transition:transform .15s"><path d="M9 5l7 7-7 7"/></svg>';
  // 框右上角的「复制」：帖子、分析和下面的问答一起复制，和「历史」页「提问」里那个出来的一样
  const CPQ = () => `<button type="button" class="xls-cpq" title="${T('复制这条的帖子和问答', 'Copy this post and its answers')}" aria-label="${T('复制这条的帖子和问答', 'Copy this post and its answers')}" style="all:unset;align-items:center;display:none;cursor:pointer;color:rgb(113,118,123);height:20px">${COPY}</button>`;
  // 分析框：最上面是分析，往下是一问一答，最底下是输入框。
  // 放在页面里、不放 Shadow DOM：X 的单键快捷键（J、K、L……）看焦点在不在输入框里，藏进 Shadow DOM 它就认不出来，打字会触发
  function chatBox(art, btn, c) {
    const box = showBox(art, `<div class="xls-secs"></div><div class="xls-err" role="status" style="color:rgb(244,33,46);font-size:13px;margin-top:8px" hidden></div>
      <div class="xls-ask" style="display:none;align-items:flex-end;margin-top:12px;padding:5px 5px 5px 14px;gap:4px;border:1px solid rgba(113,118,123,.45);border-radius:20px">
        <textarea rows="1" maxlength="4000" style="all:unset;flex:1;min-width:0;box-sizing:border-box;height:28px;max-height:160px;padding:3px 0;overflow-y:auto;font:15px/22px -apple-system,'PingFang SC','Microsoft YaHei',sans-serif;color:inherit;white-space:pre-wrap;overflow-wrap:anywhere;text-align:left;cursor:text"></textarea>
        <button type="button" class="xls-og" title="${T('换回改之前的', 'Go back to what you wrote')}" style="all:unset;flex:none;height:28px;min-width:28px;box-sizing:border-box;padding:0 5px;border-radius:14px;text-align:center;font:600 14px/28px -apple-system,'PingFang SC','Microsoft YaHei',sans-serif;cursor:pointer;color:rgb(113,118,123);display:none">${T('原', 'Undo')}</button><button type="button" class="xls-fix" title="${T('把问题改清楚：改错别字、去口头禅，不会发出去', 'Make the question clearer: fix typos and drop filler words. It won’t be sent')}" style="all:unset;flex:none;height:28px;min-width:28px;box-sizing:border-box;padding:0 5px;border-radius:14px;text-align:center;font:600 14px/28px -apple-system,'PingFang SC','Microsoft YaHei',sans-serif;cursor:pointer;color:rgb(29,155,240)">${T('改', 'Fix')}</button><button type="button" class="xls-to" style="all:unset;flex:none;height:28px;min-width:28px;box-sizing:border-box;padding:0 5px;border-radius:14px;text-align:center;font:600 14px/28px -apple-system,'PingFang SC','Microsoft YaHei',sans-serif;cursor:pointer;color:rgb(29,155,240)"></button>
        <button type="button" class="xls-send" style="all:unset;flex:none;width:28px;height:28px;border-radius:50%;background:rgb(29,155,240);color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer"></button></div>`);
    box.xlsWhy = !!c.why;
    const $ = (q) => box.querySelector(q);
    const list = $('.xls-secs'), row = $('.xls-ask'), input = $('textarea'), send = $('.xls-send'), fix = $('.xls-fix'), og = $('.xls-og'), toBtn = $('.xls-to'), errEl = $('.xls-err');
    // 在框里打字、粘贴，别让 X 当成对帖子的操作（回车会打开帖子）
    ['keydown', 'keypress', 'keyup', 'paste', 'copy', 'cut', 'pointerdown', 'mousedown', 'pointerup', 'mouseup'].forEach((t) => box.addEventListener(t, stop));
    const secs = [];
    // 一段：标题一行（点了收起、展开）+ 内容。rec.hide 记着收没收，关了再打开还是那样
    function section(rec, first) {
      const el = document.createElement('div');
      el.className = 'xls-sec';
      if (!first) el.style.cssText = 'margin-top:8px;padding-top:8px;border-top:1px solid rgba(113,118,123,.25)';
      el.innerHTML = `<div style="display:flex;align-items:flex-start;gap:10px"><button type="button" class="xls-tog" style="all:unset;box-sizing:border-box;flex:1;min-width:0;display:flex;align-items:${first ? 'center' : 'flex-start'};gap:6px;cursor:pointer;${first ? GREY : 'font-weight:600'}">${CHEV}<span style="min-width:0;overflow-wrap:anywhere"></span></button>${first ? `<button type="button" class="xls-redo" title="${T('重新分析一次（问过的都留着）', 'Explain it again (your questions stay)')}" aria-label="${T('重新分析一次', 'Explain it again')}" style="all:unset;display:none;cursor:pointer;${GREY};font-size:17px;line-height:18px">↻</button>${CPQ()}<span class="xls-x" title="${T('关掉', 'Close')}" style="cursor:pointer;${GREY}">✕</span>` : ''}</div><div class="xls-body" style="margin-top:6px"></div>`;
      const tog = el.querySelector('.xls-tog'), label = tog.querySelector('span'), body = el.querySelector('.xls-body');
      const sec = {
        el, rec,
        title(t) { label.textContent = t; },
        html(h) { body.innerHTML = h; },
        fold(hide) {
          rec.hide = hide;
          body.style.display = hide ? 'none' : '';
          tog.setAttribute('aria-expanded', String(!hide));
          tog.title = hide ? T('展开', 'Expand') : T('收起', 'Collapse');
          if (!first) tog.firstElementChild.style.marginTop = '5px'; // 和第一行字对齐
          tog.firstElementChild.style.transform = hide ? '' : 'rotate(90deg)';
          // 收起时长问题只留一行
          if (!first) label.style.cssText = 'min-width:0;' + (hide ? 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' : 'overflow-wrap:anywhere;white-space:pre-wrap');
        },
      };
      tog.addEventListener('click', () => sec.fold(!rec.hide));
      // 键盘操作时看得见焦点（all:unset 把默认的框去掉了）
      tog.addEventListener('focus', () => { if (tog.matches(':focus-visible')) tog.style.outline = '2px solid rgb(29,155,240)'; });
      tog.addEventListener('blur', () => { tog.style.outline = ''; });
      sec.fold(!!rec.hide);
      secs.push(sec); list.append(el);
      return sec;
    }
    const answerHtml = (t) => md(t.a) + srcHtml(t.src) + (t.stopped ? noteHtml(T('（停在这里了）', '(stopped here)')) : '') + (() => { const l = [t.via && t.via !== c.an?.via ? t.via : '', ago(t.at)].filter(Boolean).join(' · '); return l ? `<div style="${GREY};margin-top:4px">${esc(l)}</div>` : ''; })();
    const fail = (t, plain) => { errEl.textContent = t; errEl.hidden = !t; errEl.style.color = plain ? 'rgb(113,118,123)' : 'rgb(244,33,46)'; };
    const size = () => { input.style.height = '28px'; input.style.height = Math.min(160, Math.max(28, input.scrollHeight)) + 'px'; };
    // 灰字：回答写完后让后台猜一句「下一问」，两三秒后出来。按 Tab（或 →）才变成框里的字，不会自己发出去
    // rec：刚写完的那段（分析或一轮问答）。猜的时候读者已经问了别的，就用不上了
    async function guess(rec, route) {
      const an = c.an;
      an.last = rec; rec.next = '';
      if (settings?.xAskNext === false || !route || !an.ctx) return;
      try {
        const r = await XLS.bg('x.askNext', { route, ctx: an.ctx, an: an.text, turns: an.turns.map((t) => ({ q: t.q, a: t.a, at: t.at })) });
        rec.next = r?.text || '';
      } catch (e) { return; } // 猜不出就还是「接着问…」
      if (rec.next) save(c);
      if (an.last === rec) c.repaint(); // 这期间可能关了又打开：画现在开着的那个框
    }
    const nextOf = () => {
      if (settings?.xAskNext === false || running.has(art) || !c.an) return '';
      const n = c.an.last?.next || '';
      return c.an.turns.some((t) => t.q === n) ? '' : n;
    };
    const takeNext = () => { const n = nextOf(); if (!n || input.value) return false; fail(''); return putText(input, n); };
    function sync() {
      const next = nextOf();
      input.placeholder = next || (c.an?.turns.length ? T('继续问…', 'Ask something else…') : c.an?.text ? T('接着问…', 'Ask a follow-up…') : T('想问这条帖子什么？', 'What do you want to know about this post?'));
      const busy = running.has(art), can = busy || !!input.value.trim();
      send.innerHTML = busy ? HALT : SEND;
      send.title = busy ? T('停止', 'Stop') : T('发送（回车）', 'Send (Enter)');
      send.setAttribute('aria-label', send.title);
      send.setAttribute('aria-disabled', String(!can));
      send.style.opacity = can ? '1' : '.4';
      fix.style.opacity = toBtn.style.opacity = input.value.trim() ? '1' : '.4';
      const to = editTo(); // 「英」：语言和回复框的那个用同一个设置，选「不显示」就没有
      toBtn.style.display = to ? '' : 'none';
      if (to) { toBtn.textContent = TO_LANGS()[to][0]; toBtn.title = T(`改清楚并写成${TO_LANGS()[to][1]}，不会发出去`, `Make it clearer and write it in ${TO_LANGS()[to][1]}. It won’t be sent`); }
      const e = c.an?.edit; // 「原」只在框里还是改好的那版时出现：又动过字就收起来，免得点了丢掉新改的
      og.style.display = e && e.to === input.value ? '' : 'none';
      btn.classList.toggle('busy', busy);
      const cp = $('.xls-cpq'); // 有写完的内容才出现；正在写的时候先收着
      if (cp) cp.style.display = !busy && (c.an?.text || c.an?.turns.length) ? 'flex' : 'none';
    }
    async function copyAll(b) {
      const { text, src, at, ctx, turns } = c.an;
      try {
        await toClip(XLS.bg('x.askedCopy', { rec: { key: c.key || '', tr: [...trOf(c)], who: c.who, an: { text, src, at, ctx, turns: turns.map(pick) } } }));
        fail('');
        b.innerHTML = DONE; b.style.color = 'rgb(0,186,124)'; b.title = T('已复制', 'Copied');
        clearTimeout(b.xlsTimer);
        b.xlsTimer = setTimeout(() => { b.innerHTML = COPY; b.style.color = 'rgb(113,118,123)'; b.title = b.getAttribute('aria-label'); }, 1800);
      } catch (e) { fail(T('复制失败：', 'Copy failed: ') + (e.message || e)); }
    }
    box.addEventListener('click', (e) => { const b = e.target.closest('.xls-cpq'); if (b && e.isTrusted) copyAll(b); });
    const setText = (v) => { input.value = v; if (c.an) c.an.draft = v; sync(); size(); };
    function openAsk() {
      row.style.display = 'flex';
      input.setAttribute('aria-label', c.an.text ? T('接着这条分析提问', 'Ask a follow-up about this post') : T('就这条帖子提问', 'Ask about this post'));
      setText(c.an.draft || '');
    }
    // 前面的收起来以后页面会变短：新问题跑到屏幕外面，或太靠下、回答要往下翻才看得到，就挪到上面三分之一处
    function bringUp(el) {
      let sc = el.parentElement;
      while (sc && !(/auto|scroll/.test(getComputedStyle(sc).overflowY) && sc.scrollHeight > sc.clientHeight + 1)) sc = sc.parentElement;
      sc = sc && sc !== document.body && sc !== document.documentElement ? sc : null;
      const y = el.getBoundingClientRect().top - (sc ? sc.getBoundingClientRect().top : 0), h = sc ? sc.clientHeight : innerHeight;
      if (y < 70 || y > h * 0.6) (sc || window).scrollBy(0, y - Math.round(h * 0.3));
    }
    function ask() {
      const q = input.value.trim(), an = c.an;
      if (!q || !an || running.has(art)) return;
      fail('');
      if (!XLS.alive()) { fail(GONE()); return; }
      const turn = { q, a: '', via: '', at: Date.now() }, was = secs.map((x) => !!x.rec.hide);
      for (const x of secs) x.fold(true);
      const sec = section(turn);
      sec.title(q);
      sec.html(noteHtml(T('正在想…', 'Thinking…')));
      const keep = (extra) => { Object.assign(turn, extra); an.turns.push(turn); an.last = turn; save(c); sec.html(answerHtml(turn)); openAsk(); };
      // 没答成：问题放回输入框（这期间又打了字就接在后面），前面的恢复原样
      const undo = () => {
        sec.el.remove(); secs.splice(secs.indexOf(sec), 1);
        secs.forEach((x, i) => x.fold(was[i]));
        setText([q, input.value.trim()].filter(Boolean).join('\n'));
      };
      const ok = stream(art, box, { ask: q, at: turn.at, an: an.text, ...(an.ctx ? { ctx: an.ctx } : postMsg(art)), turns: an.turns.map((t) => ({ q: t.q, a: t.a, at: t.at })), langName: targetName() }, {
        text: (t, via, note, find) => sec.html(noteHtml(note) + md(t) + noteHtml(find || (t ? '' : T('正在想…', 'Thinking…')))),
        done: (m) => { if (m.ctx) an.ctx = m.ctx; keep({ a: m.text, src: m.src, via: m.via }); guess(turn, m.route); },
        stop: (t, via) => { if (t.trim()) keep({ a: t.trim(), via, stopped: true }); else undo(); if (!box.isConnected) btn.classList.remove('on'); }, // 框没了（关掉，或 X 重画了帖子）：再点「问」还在
        fail: (e) => { undo(); fail(e ? T('没答成：', 'Couldn’t answer: ') + e : XLS.alive() ? T('中断了，再发一次试试', 'Interrupted. Send it again') : GONE()); },
      });
      if (!ok) { undo(); fail(GONE()); return; }
      setText('');
      bringUp(sec.el);
    }
    // 「改」：把问题理顺，换进框里，不发出去；「英」（to）：同时写成外文
    let fixing = false;
    async function polish(to = '') {
      const from = input.value, an = c.an, b = to ? toBtn : fix;
      const label = to ? T(`「${TO_LANGS()[to][0]}」`, `“${TO_LANGS()[to][0]}”`) : T('「改」', '“Fix”');
      if (fixing || !an) return;
      if (!from.trim()) { fail(T(`先写点东西，再点${label}`, `Write something first, then click ${label}`), true); return; }
      if (!XLS.alive()) { fail(GONE()); return; }
      fail(''); fixing = true;
      const blink = b.animate([{ opacity: 1 }, { opacity: 0.35 }, { opacity: 1 }], { duration: 1000, iterations: Infinity });
      try {
        const last = an.turns[an.turns.length - 1];
        const r = await XLS.bg('x.askEdit', { text: from, post: an.ctx?.text || readPost(art).text || '', last: last ? `问：${last.q}\n答：${last.a}` : an.text, to });
        if (!r) throw new Error(GONE());
        if (!input.isConnected || !input.value.trim()) return; // 已经发出去或关掉了
        if (input.value !== from) { fail(T(`改的时候你又动了字，没有替换。再点一次${label}`, `You changed the text while it was working, so nothing was replaced. Click ${label} again`), true); return; }
        const via = r.switched ? T('首选的线路没成功，这次用的是 ', 'Your first choice didn’t work, so this came from ') + r.via : '';
        if (r.text === from.trim()) { fail([to ? T(`已经是通顺的${TO_LANGS()[to][1]}，没有要改的`, `This already reads well in ${TO_LANGS()[to][1]}, nothing to change`) : T('已经很清楚了，没有要改的', 'This is already clear, nothing to change'), via].filter(Boolean).join(T('。', '. ')), true); return; }
        const prev = an.edit; // 连着改两次：「原」换回最早那版
        if (!putText(input, r.text)) { fail(T('没能写进输入框，再试一次', 'Couldn’t write to the text box, try again')); return; }
        an.edit = { from: prev && prev.to === from ? prev.from : from, to: r.text };
        sync();
        if (via) fail(via, true);
      } catch (e) { if (input.isConnected) fail(T('没改成：', 'Couldn’t do it: ') + (e.message || e)); } finally { fixing = false; blink.cancel(); }
    }
    fix.addEventListener('click', (e) => { if (e.isTrusted) polish(); });
    toBtn.addEventListener('click', (e) => { const to = editTo(); if (e.isTrusted && to) polish(to); });
    og.addEventListener('click', (e) => { const x = c.an?.edit; if (e.isTrusted && x && x.to === input.value) { putText(input, x.from); fail(''); } });
    input.addEventListener('input', () => { if (c.an) c.an.draft = input.value; sync(); size(); });
    // 回车发送，Shift+回车换行；输入法正在选字时的回车不算
    input.addEventListener('keydown', (e) => {
      if ((e.key === 'Tab' || e.key === 'ArrowRight') && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing && e.isTrusted && takeNext()) { e.preventDefault(); return; }
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      if (e.isTrusted) ask();
    });
    input.addEventListener('focus', () => { row.style.borderColor = 'rgb(29,155,240)'; });
    input.addEventListener('blur', () => { row.style.borderColor = 'rgba(113,118,123,.45)'; });
    row.addEventListener('mousedown', (e) => { if (e.target === row) { e.preventDefault(); input.focus(); } });
    for (const b of [send, fix, og, toBtn]) b.addEventListener('mousedown', (e) => e.preventDefault()); // 点按钮不丢输入框的光标
    send.addEventListener('click', (e) => { if (!e.isTrusted) return; if (running.has(art)) stopRun(art); else ask(); });
    c.repaint = () => { if (box.isConnected) { sync(); size(); } };
    return { box, input, section, openAsk, answerHtml, sync, guess };
  }
  const anTitle = (why, via, more = '') => (why ? T(`发帖动机 · ${via}${more}`, `Why they posted it · ${via}${more}`) : T(`帖子分析 · ${via}${more}`, `Post explained · ${via}${more}`));
  const postMsg = (art) => ({ post: { ...readPost(art), parent: parentPost(art) }, id: postId(art) });
  // 「历史」页的「提问」列表上要显示的：作者、头像、正文、第一张图
  function whoOf(art) {
    const p = readPost(art), pic = p.images[0];
    const face = [...art.querySelectorAll('img[src*="/profile_images/"]')].find((i) => i.closest('article') === art);
    return { author: p.author, handle: p.handle, text: p.text.slice(0, 600), avatar: face?.src || '', pic: pic?.url || '', video: !!pic?.video };
  }
  function cacheOf(art, why) {
    const id = postId(art) || '', key = id + '|' + settings.targetLang + (why ? '|why' : '');
    const c = cache.get(key) || { key: id && key, why: !!why, gen, tr: new Map() };
    c.who ||= whoOf(art);
    cache.set(key, c);
    return c;
  }
  // 先取存下来的再打开；取的时候又点一下不算
  const opening = new WeakSet();
  async function reopen(art, btn, fn) {
    if (opening.has(art)) return;
    opening.add(art);
    try { await recall(cacheOf(art, isWhy(btn))); } finally { opening.delete(art); }
    if (art.isConnected) fn();
  }
  // 分析那段放回框里；标题最右边的 ↻ 是重新分析一次（存下来的可能是好几天前的）
  function putTop(top, art, btn, an) {
    top.title(anTitle(isWhy(btn), an.via, ago(an.at) && ' · ' + ago(an.at)));
    top.html(md(an.text) + srcHtml(an.src));
    const re = top.el.querySelector('.xls-redo');
    re.style.display = 'inline';
    re.onclick = (e) => { if (e.isTrusted && !running.has(art) && XLS.alive()) analyze(art, btn, true); };
  }
  const oldTurns = (ui, c) => { for (const t of c.an.turns) { const s = ui.section(t); s.title(t.q); s.html(ui.answerHtml(t)); } };
  // 按住「问」：不分析，直接出输入框，只答用户问的。c.an.text 是空的就表示这条还没分析过
  function askPost(art, btn) {
    let input = myBox(art, btn)?.querySelector('textarea');
    if (running.has(art)) return; // 正在写：不打断
    if (!input) {
      if (!XLS.alive()) return;
      const c = cacheOf(art, isWhy(btn));
      c.an ||= { text: '', via: '', ctx: null, turns: [] };
      const ui = chatBox(art, btn, c);
      if (c.an.text) { putTop(ui.section(c.an, true), art, btn, c.an); } else {
        const head = document.createElement('div');
        head.style.cssText = 'display:flex;align-items:flex-start;gap:10px;' + GREY;
        head.innerHTML = `<span style="flex:1">${T('问这条帖子', 'Ask about this post')}</span>${CPQ()}<span class="xls-x" title="${T('关掉', 'Close')}" style="cursor:pointer">✕</span>`;
        ui.box.prepend(head);
        ui.sync();
      }
      oldTurns(ui, c);
      ui.openAsk();
      btn.classList.add('on');
      input = ui.input;
    }
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: 'nearest' });
  }
  function toggleAn(art, btn) {
    const old = myBox(art, btn);
    if (old || running.has(art)) { stopRun(art); old?.remove(); btn.classList.remove('on', 'busy'); return; }
    reopen(art, btn, () => analyze(art, btn));
  }
  function analyze(art, btn, again) {
    const why = isWhy(btn), c = cacheOf(art, why), was = c.an;
    if (!was?.text && !XLS.alive()) return;
    const ui = chatBox(art, btn, c);
    btn.classList.add('on');
    if (was?.text && !again) { // 分析过：连同问过的一起放回来
      putTop(ui.section(was, true), art, btn, was);
      oldTurns(ui, c);
      ui.openAsk();
      return;
    }
    const rec = {}, top = ui.section(rec, true);
    top.title(anTitle(why, T('分析中…', 'Working on it…')));
    if (was) { for (const t of was.turns) t.hide = true; oldTurns(ui, c); } // 只问过没分析过，或重新分析：问过的收在下面
    const drop = () => { ui.box.remove(); btn.classList.remove('on', 'busy'); };
    const ok = stream(art, ui.box, { ...postMsg(art), why, langName: targetName() }, {
      text: (t, via, note, find) => { top.title(anTitle(why, via || T('分析中…', 'Working on it…'), T(' · 生成中…', ' · writing…'))); top.html(noteHtml(note) + md(t) + noteHtml(find)); },
      done: (m) => {
        c.an = Object.assign(rec, { turns: [], ...c.an, text: m.text, src: m.src, via: m.via, ctx: m.ctx, at: Date.now(), hide: rec.hide });
        save(c);
        putTop(top, art, btn, c.an);
        ui.openAsk();
        ui.guess(rec, m.route);
      },
      stop: drop,
      fail: (e) => { drop(); if (e) showNote(art, T('分析失败：', 'Couldn’t explain this post: ') + e); else if (XLS.alive()) showNote(art, T(`分析中断了，再点一次「${why ? '分' : '问'}」试试`, 'Interrupted. Click the button again')); },
    });
    if (!ok) { drop(); return; }
    ui.sync();
  }

  // ---------- 复制 ----------
  const ICON = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const COPY = ICON('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>');
  const DONE = ICON('<path d="M5 13l4 4L19 7"/>');
  // 英文界面里「翻」「问」没有对应的单字，用图标
  const TRANSLATE = ICON('<path d="M4 5h9"/><path d="M8.5 3v2"/><path d="M11.5 5c-.8 3.8-3.5 6.8-7 8.5"/><path d="M6 8.5c1 2 2.8 3.8 5 4.8"/><path d="M12.5 20.5l4-10 4 10"/><path d="M14 17h5"/>');
  const ASK = ICON('<path d="M20.5 11.5a8 8 0 0 1-8 8c-1.3 0-2.5-.3-3.6-.8L4 20l1.4-4.5A8 8 0 1 1 20.5 11.5z"/><path d="M10.2 9.3a2.4 2.4 0 0 1 4.6.9c0 1.6-2.3 1.9-2.3 3.2"/><path d="M12.5 16v.01"/>');
  const EYE = ICON('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>');
  const WHY_TIP = () => T('分析发帖动机：为什么发这条、真正想要什么', 'Why they posted this and what they’re really after');
  // 「问」：点一下是分析；按住不放 HOLD 毫秒是提问
  const HOLD = 450;
  function holdToAsk(btn, art) {
    let t = 0;
    const off = () => { clearTimeout(t); t = 0; btn.classList.remove('hold'); };
    btn.addEventListener('pointerdown', (e) => {
      if (!e.isTrusted || e.button) return;
      off();
      btn.classList.add('hold');
      t = setTimeout(() => {
        off();
        // 框一出来按钮就被挤到下面去了，松手时鼠标落在别处：浏览器会把这次点击算到整条帖子头上（X 会打开帖子页），拦掉
        const eat = (ev) => { ev.preventDefault(); ev.stopImmediatePropagation(); };
        const up = () => { removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true); setTimeout(() => removeEventListener('click', eat, true), 60); };
        addEventListener('click', eat, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
        if (myBox(art, btn)) askPost(art, btn); else reopen(art, btn, () => askPost(art, btn));
      }, HOLD);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((n) => btn.addEventListener(n, off));
  }
  const COPY_TIP = () => T('复制这条帖子（作者、时间、链接、全文、引用、图片和视频地址）', 'Copy this post (author, time, link, full text, quoted post, image and video links)');
  // 先占住剪贴板再等内容：等完再写，浏览器可能已经不认这次点击了。got 是还没等到的 { text }
  async function toClip(got) {
    const blob = got.then((r) => { if (!r) throw new Error(T('插件刚更新过，刷新页面再试', 'The extension was just updated. Refresh the page and try again')); return new Blob([r.text], { type: 'text/plain' }); });
    blob.catch(() => {});
    try { await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]); }
    catch (e) { await navigator.clipboard.writeText(await (await blob).text()); }
    return got;
  }
  async function copyPost(art, btn) {
    if (btn.classList.contains('busy')) return;
    const id = postId(art);
    const a = statusLink(art);
    const path = a && (a.getAttribute('href').match(/\/[^/]+\/status\/\d+/) || [])[0];
    btn.classList.add('busy');
    try {
      const r = await toClip(XLS.bg('x.copy', { post: readPost(art), id, url: path ? 'https://x.com' + path : '' }));
      btn.innerHTML = DONE; btn.classList.add('on');
      btn.title = r.full ? T('已复制', 'Copied') : T('已复制页面上显示的内容（没取到全文）', 'Copied what the page shows (couldn’t get the full text)');
      clearTimeout(btn.xlsTimer);
      btn.xlsTimer = setTimeout(() => { btn.innerHTML = COPY; btn.classList.remove('on'); btn.title = COPY_TIP(); }, 1800);
      if (!r.full) showNote(art, T('已复制，但没取到全文，只有页面上显示的内容', 'Copied, but only what the page shows: the full text couldn’t be fetched'));
      else art.querySelector('.xls-note')?.remove();
    } catch (e) { showNote(art, T('复制失败：', 'Copy failed: ') + (e.message || e)); } finally { btn.classList.remove('busy'); }
  }

  // ---------- 下载 ----------
  const hasMedia = (art) => !!art.querySelector('img[src^="https://pbs.twimg.com/media/"], img[src*="_video_thumb/"], video');
  const DL = ICON('<path d="M12 4v11"/><path d="M7 10.5l5 5 5-5"/><path d="M4.5 20h15"/>');
  const DL_TIP = () => T('下载这条帖子里的图片和视频（原图、最高清）', 'Download the images and videos in this post (original images, best video quality)');
  // 下载过的帖子显示绿色对号（记在浏览器里，刷新、换标签页都还在）；再点还能再下
  let doneIds = {};
  function showDl(art, btn) { setDl(btn, !!doneIds[postId(art)], DL_TIP()); }
  function setDl(btn, ok, tip) {
    if (btn.classList.contains('got') === ok && btn.firstChild) return;
    btn.classList.toggle('got', ok);
    btn.innerHTML = ok ? DONE : DL;
    btn.title = ok ? T('已经下载过，再点可以再下一次', 'Already downloaded. Click to download again') : tip;
    btn.setAttribute('aria-label', btn.title);
  }
  const showAllDl = () => {
    for (const art of allPosts()) {
      const h = art.querySelector('xls-xbtns');
      if (h && h.dataset.gen === GEN && h.shadowRoot) showDl(art, h.shadowRoot.querySelector('.dl'));
    }
    decorateViewer();
  };
  try {
    chrome.storage.local.get('xDone').then((r) => { doneIds = r.xDone || {}; showAllDl(); }).catch(() => {});
    chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.xDone) { doneIds = c.xDone.newValue || {}; showAllDl(); } });
  } catch (e) {}

  // 把一个地址的内容边下边写进文件；没下完就把半个文件删掉
  // f：下载清单里的一项；动图先转成 GIF 再写（用户在保存窗口里把后缀改成 .mp4 的，就照样给 MP4）
  async function writeTo(h, f) {
    const url = f.url;
    try {
      if (f.gif && !/\.mp4$/i.test(h.name)) {
        const b = await gifParts(url);
        const w = await h.createWritable();
        for (const x of b) await w.write(x);
        return void await w.close();
      }
      const r = await fetch(url, { credentials: 'omit' });
      if (!r.ok) throw new Error(T('服务器返回 ', 'the server returned ') + r.status);
      await r.body.pipeTo(await h.createWritable());
    } catch (e) { await h.remove?.().catch(() => {}); throw e; }
  }
  // 写进选好的那个文件；动图转不了时，那个 .gif 不留，把 MP4 存进「下载」文件夹
  async function saveTo(h, f) {
    try { await writeTo(h, f); return T(`已存好「${h.name}」`, `Saved “${h.name}”`); } catch (e) {
      if (!e.noGif) throw e;
      if (!(await XLS.bg('x.save', { files: [{ url: f.url, name: h.name.replace(/\.\w+$/, '') + '.mp4' }] }))) throw new Error(GONE());
      return T('没转成 GIF，已把 MP4 存到「下载」文件夹', 'Couldn’t convert to GIF, so the MP4 was saved to your Downloads folder');
    }
  }
  async function gifParts(url) {
    const g = await XLS.bg('x.gif', { url });
    if (!g) throw new Error(GONE());
    if (g.err) throw Object.assign(new Error(g.err), { noGif: !g.http }); // noGif：文件拿到了但转不了，改存 MP4
    const out = [];
    for (let i = 0; i < g.parts; i++) {
      const { b64 } = await XLS.bg('x.gifPart', { id: g.id, i }), s = atob(b64), u = new Uint8Array(s.length);
      for (let k = 0; k < s.length; k++) u[k] = s.charCodeAt(k);
      out.push(u);
    }
    return out;
  }
  const vidExt = (u) => (/\/tweet_video/.test(u || '') ? '.gif' : '.mp4'); // 页面上只看得到封面：动图的封面地址里有 tweet_video_thumb
  // 往选好的文件夹里存一个文件，重名就加 (2)
  async function saveInto(dir, f) {
    const [, stem, ext] = f.name.match(/^(.*)(\.\w+)$/s) || [0, f.name, ''];
    let name = f.name;
    for (let i = 2; i < 200; i++) {
      try { await dir.getFileHandle(name); } catch (e) { if (e.name === 'NotFoundError') break; throw e; }
      name = `${stem} (${i})${ext}`;
    }
    try { await writeTo(await dir.getFileHandle(name, { create: true }), f); } catch (e) {
      if (!e.noGif) throw e;
      await saveInto(dir, { ...f, gif: false, name: stem + '.mp4' });
      return true;
    }
  }
  const AS_MP4 = () => T('（没转成 GIF，存的是 MP4）', ' (couldn’t convert to GIF, saved as MP4)');
  const GONE = () => T('插件刚更新过，刷新页面再试', 'The extension was just updated. Refresh the page and try again');
  async function downloadPost(art, btn) {
    if (btn.classList.contains('busy')) return;
    const post = readPost(art), id = postId(art) || '', ask = settings.xDlAsk !== false;
    const seen = (post.images?.length || 0) + (post.quote?.images?.length || 0);
    btn.classList.add('busy');
    art.querySelector('.xls-note')?.remove();
    let file = null, dir = null; // 选好的保存位置：一个文件的，或一个文件夹
    try {
      // 先弹窗再等地址：没人查过的帖子，FxTwitter 要三四秒才回（2026-12-23 实测）；弹窗要的文件名页面上就有
      const got = XLS.bg('x.media', { post, id });
      got.catch(() => {});
      if (ask) {
        try {
          if (seen > 1) dir = await window.showDirectoryPicker({ id: 'xls-x-media', mode: 'readwrite', startIn: 'downloads' });
          else {
            const q = await XLS.bg('x.media', { post, id, quick: true });
            if (!q) throw new Error(GONE());
            file = await window.showSaveFilePicker({ id: 'xls-x-media', startIn: 'downloads', suggestedName: q.files[0]?.name || q.base + vidExt([...(post.images || []), ...(post.quote?.images || [])][0]?.url) });
          }
        } catch (e) {
          if (e.name === 'AbortError') return; // 自己点了取消
          if (e.message === GONE()) throw e;
          // 窗口弹不出来：照样下，存进「下载」文件夹
        }
        if (file || dir) showNote(art, T('正在下载…', 'Downloading…'), true);
      }
      let r;
      try { r = await got; if (!r) throw new Error(GONE()); } catch (e) { await file?.remove?.().catch(() => {}); throw e; }
      const miss = r.missed ? T(`有 ${r.missed} 个视频没取到地址（私密账号、受限的帖子取不到，也可能是 FxTwitter 暂时没回应）`, `couldn’t get the address of ${r.missed} video${r.missed > 1 ? 's' : ''} (private or restricted posts don’t work, or FxTwitter isn’t responding right now)`) : '';
      if (!r.files.length) { await file?.remove?.().catch(() => {}); throw new Error(miss || T('没找到能下的图片或视频', 'no image or video to download')); }
      let done = '', rest = r.files;
      if (file) {
        if (r.files[0].gif) showNote(art, T('正在转成 GIF…', 'Converting to GIF…'), true);
        done = await saveTo(file, r.files[0]);
        rest = r.files.slice(1); // 页面上只看到一个，取回来却有好几个：其余的存进「下载」
      } else if (dir) {
        const bad = []; let asMp4 = false;
        for (const [i, f] of r.files.entries()) {
          showNote(art, T(`正在下载 ${i + 1}/${r.files.length}…`, `Downloading ${i + 1}/${r.files.length}…`), true);
          try { if (f.gif) showNote(art, T(`正在下载 ${i + 1}/${r.files.length}，转成 GIF…`, `Downloading ${i + 1}/${r.files.length}, converting to GIF…`), true); if (await saveInto(dir, f)) asMp4 = true; } catch (e) { bad.push(T(`第 ${i + 1} 个（${e.message || e}）`, `no. ${i + 1} (${e.message || e})`)); }
        }
        if (bad.length) throw new Error(T(`${r.files.length - bad.length} 个存好了，${bad.length} 个没下成：${bad.join('、')}${miss ? '；' + miss : ''}`, `${r.files.length - bad.length} saved, ${bad.length} failed: ${bad.join(', ')}${miss ? '; ' + miss : ''}`));
        done = T(`${r.files.length} 个文件已存到「${dir.name}」`, `${r.files.length} files saved to “${dir.name}”`) + (asMp4 ? AS_MP4() : '');
        rest = [];
      }
      if (rest.length) {
        // 全部存完由后台打对号（有视频没取到的不打）
        if (rest.some((f) => f.gif)) showNote(art, T('正在转成 GIF…', 'Converting to GIF…'), true);
        const sv = await XLS.bg('x.save', { files: rest, marks: miss ? [] : [id] });
        if (!sv) throw new Error(GONE());
        done = [done, T(`${file ? '另外 ' : ''}${rest.length} 个文件正在存到「下载」文件夹`, `${rest.length} ${file ? 'more ' : ''}file${rest.length > 1 ? 's' : ''} being saved to your Downloads folder`)].filter(Boolean).join(T('；', '; ')) + (sv.asMp4 ? AS_MP4() : '');
      } else if (!miss) await XLS.bg('x.done', { marks: [id] });
      showNote(art, [done, miss].filter(Boolean).join(T('；', '; ')), !miss);
    } catch (e) {
      showNote(art, T('下载：', 'Download: ') + (e.message || e));
    } finally { btn.classList.remove('busy'); }
  }

  // ---------- 看大图、看视频的界面 ----------
  // 2026-12-23 看的真实页面：网址是 /用户/status/编号/photo|video/第几个，整个界面是 [role=dialog]，左边是图或视频
  // （一排 [role=listitem]，没在看的带 aria-hidden），底下一排回复、转帖、赞……是不在 article 里的 [role=group]。
  // 箭头加在这一排最右边，只下正在看的这一个；对号也按这一个记（整条帖子下过的也算）
  const VCSS = `
  :host { position: relative; display: flex; flex: none; pointer-events: auto; }
  button { all: unset; cursor: pointer; width: 48px; height: 48px; border-radius: 999px; display: flex; align-items: center; justify-content: center; color: rgb(231,233,234); }
  button:hover { color: rgb(29,155,240); background: rgba(29,155,240,.15); }
  button:focus-visible { outline: 2px solid rgb(29,155,240); }
  button.got, button.got:hover { color: rgb(0,186,124); }
  button.got:hover { background: rgba(0,186,124,.15); }
  button.busy { animation: blink 1s infinite; }
  svg { width: 22px; height: 22px; }
  .tip { position: absolute; right: 0; bottom: calc(100% + 4px); width: max-content; max-width: 280px; padding: 7px 10px; border-radius: 8px; z-index: 5; overflow-wrap: anywhere;
    font: 13px/1.45 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; color: #fff; background: rgb(55,60,66); pointer-events: none; }
  .tip[hidden] { display: none; }
  @keyframes blink { 50% { opacity: .35; } }`;
  const VIEW_TIP = () => T('下载正在看的这个（图片是原图，视频是最高清）', 'Download the one you’re viewing (original image, best video quality)');
  const mediaKey = (u) => (String(u || '').match(/\/(?:media|amplify_video|ext_tw_video|tweet_video)(?:_thumb)?\/([\w-]+)/) || [])[1] || '';
  function viewing(dlg) {
    const at = location.pathname.match(/\/([^/]+)\/status\/(\d+)\/(photo|video)\/(\d+)/);
    if (!at) return null;
    const els = [...dlg.querySelectorAll('img[src^="https://pbs.twimg.com/"], video')]
      .filter((e) => !e.closest('article') && !e.closest('[aria-hidden="true"]') && (e.tagName === 'VIDEO' || mediaKey(e.src)));
    const el = els.find((e) => e.tagName === 'VIDEO') || els.sort((a, b) => b.clientWidth - a.clientWidth)[0];
    if (!el) return null;
    const src = el.tagName === 'VIDEO' ? el.poster : el.src;
    return { user: at[1], id: at[2], n: Number(at[4]), src, key: mediaKey(src), video: el.tagName === 'VIDEO' || /_thumb\//.test(src) };
  }
  function decorateViewer() {
    if (!settings || settings.xPostTools === false) return;
    const like = [...document.querySelectorAll('[role="dialog"] [data-engagement-action="like"]')].find((b) => !b.closest('article'));
    const bar = like?.closest('[role="group"]'), dlg = like?.closest('[role="dialog"]');
    if (!bar) return;
    let host = bar.querySelector('xls-xview');
    if (host && host.dataset.gen !== GEN) { if (!older(host.dataset.gen)) return; host.remove(); host = null; }
    const cur = viewing(dlg);
    if (!host) {
      if (!cur) return;
      host = document.createElement('xls-xview');
      host.dataset.gen = GEN;
      host.attachShadow({ mode: 'open' }).innerHTML = `<style>${VCSS}</style><button class="dl" type="button"></button><div class="tip" role="status" hidden></div>`;
      const h = host, btn = h.shadowRoot.querySelector('.dl');
      btn.addEventListener('click', (e) => { e.preventDefault(); stop(e); if (e.isTrusted) downloadViewing(dlg, h); });
      btn.addEventListener('pointerenter', () => { const c = viewing(dlg); if (c?.video && XLS.alive()) XLS.bg('x.media', { post: {}, id: c.id }).catch(() => {}); });
      ['pointerdown', 'mousedown', 'mouseup', 'pointerup'].forEach((t) => h.addEventListener(t, stop));
      // 左右翻到另一张：对号跟着换
      const turn = new MutationObserver(() => { if (h.isConnected && XLS.alive()) decorateViewer(); else turn.disconnect(); });
      turn.observe(dlg, { subtree: true, attributes: true, attributeFilter: ['aria-hidden'] });
    }
    if (bar.lastElementChild !== host) bar.append(host);
    host.hidden = !cur; host.style.display = cur ? '' : 'none';
    if (cur) setDl(host.shadowRoot.querySelector('.dl'), !!(doneIds['m:' + cur.key] || doneIds[cur.id]), VIEW_TIP());
  }
  async function downloadViewing(dlg, host) {
    const btn = host.shadowRoot.querySelector('.dl'), tip = host.shadowRoot.querySelector('.tip'), cur = viewing(dlg);
    if (!cur || btn.classList.contains('busy')) return;
    const say = (t, ms) => { clearTimeout(host.xlsTimer); tip.textContent = t; tip.hidden = !t; if (ms) host.xlsTimer = setTimeout(() => { tip.hidden = true; }, ms); };
    btn.classList.add('busy'); say('');
    let file = null;
    try {
      const art = allPosts().find((a) => postId(a) === cur.id) || [...dlg.querySelectorAll(POST_SEL)].find((a) => postId(a) === cur.id);
      const p = art ? readPost(art) : { author: cur.user, text: '' };
      const post = { author: p.author || cur.user, text: p.text, images: cur.video ? [] : [{ url: cur.src, video: false }] };
      // 图片的地址页面上就有；视频的要去查，先弹窗，选位置的同时查
      const got = cur.video ? XLS.bg('x.media', { post, id: cur.id }) : null;
      got?.catch(() => {});
      const q = await XLS.bg('x.media', { post, id: cur.id, quick: true });
      if (!q) throw new Error(GONE());
      const ext = cur.video ? vidExt(cur.src) : (q.files[0]?.name.match(/\.\w+$/) || ['.jpg'])[0];
      const name = q.base + (cur.n > 1 ? '_' + cur.n : '') + ext;
      if (settings.xDlAsk !== false) {
        try { file = await window.showSaveFilePicker({ id: 'xls-x-media', startIn: 'downloads', suggestedName: name }); }
        catch (e) { if (e.name === 'AbortError') return; } // 自己点了取消；窗口弹不出来就存进「下载」文件夹
        if (file) say(T('正在下载…', 'Downloading…'));
      }
      let f = q.files[0], marks = ['m:' + cur.key];
      if (cur.video) {
        const r = await got.catch(async (e) => { await file?.remove?.().catch(() => {}); throw e; });
        f = r?.files.find((x) => x.key === cur.key) || (!cur.key && r?.files[cur.n - 1]) || null;
        // 这条帖子只有这一个，或别的都单独下过了：整条也算下载过
        if (f && r.files.every((x) => x === f || doneIds['m:' + x.key])) marks.push(cur.id);
      }
      if (!f) { await file?.remove?.().catch(() => {}); throw new Error(T('这个视频没取到地址（私密账号、受限的帖子取不到，也可能是 FxTwitter 暂时没回应）', 'couldn’t get the address of this video (private or restricted posts don’t work, or FxTwitter isn’t responding right now)')); }
      if (file) {
        if (f.gif) say(T('正在转成 GIF…', 'Converting to GIF…'));
        const t = await saveTo(file, f);
        await XLS.bg('x.done', { marks });
        say(t, 3000);
      } else {
        if (f.gif) say(T('正在转成 GIF…', 'Converting to GIF…'));
        const sv = await XLS.bg('x.save', { files: [{ url: f.url, name, gif: f.gif }], marks });
        if (!sv) throw new Error(GONE());
        say(T('正在存到「下载」文件夹', 'Saving to your Downloads folder') + (sv.asMp4 ? AS_MP4() : ''), sv.asMp4 ? 8000 : 3000);
      }
    } catch (e) { say(T('下载：', 'Download: ') + (e.message || e), 8000); } finally { btn.classList.remove('busy'); }
  }

  // ---------- 按钮 ----------
  const NARROW = 430;
  function decorate(art) {
    if (settings.xPostTools === false) return;
    // 右上角：Grok 图标（新版 aria-label 是「解释这个帖子」，只能认图标）；没有就放在「…」更多前面
    const own = (el) => el && el.closest('article') === art;
    const grokBtn = [...art.querySelectorAll('[data-icon="icon-logo-grok"]')].map((i) => i.closest('button')).find(own) ||
      [...art.querySelectorAll('button[aria-label*="Grok"]')].find(own);
    // 新版 Grok 按钮外面包了一层只装它的 span（窄屏时整个藏起来）：按钮放在这层外面
    const grok = grokBtn && grokBtn.parentElement?.tagName === 'SPAN' && grokBtn.parentElement.children.length === 1 ? grokBtn.parentElement : grokBtn;
    const caret = [...art.querySelectorAll('[data-testid="caret"], button[data-slot="xds-menu-trigger"][aria-label="更多"], button[data-slot="xds-menu-trigger"][aria-label="More"], button[data-slot="xds-menu-trigger"][aria-label="更多選項"]')].find(own);
    const ref = grok || caret;
    if (!ref || !ref.parentElement) return;
    // 窄的地方（看大图时右边那一栏、很窄的窗口）塞进原来那排会把数字和名字挤得叠在一起：
    // 单独一行，放在回复、转帖、赞那排下面（2026-12-23 看的真实页面：那一栏里帖子宽 317，平常的时间线宽 566）
    const row = art.clientWidth && art.clientWidth < NARROW ? [...art.querySelectorAll('[data-engagement-action="like"]')].find(own)?.closest('[role="group"]') : null;
    const line = row && row.closest('article') === art ? row : null;
    let host = art.querySelector('xls-xbtns');
    if (host && host.dataset.gen !== GEN) {
      if (!older(host.dataset.gen)) return; // 已经有更新的脚本在管这条帖子
      host.remove(); host = null;
    }
    if (host && host.closest('article') !== art) host = null; // 找到的是引用帖里的（不会有）或别处的
    if (!host) {
      host = document.createElement('xls-xbtns');
      const sr = host.attachShadow({ mode: 'open' });
      host.dataset.gen = GEN;
      sr.innerHTML = T(`<style>${CSS}</style><button class="tl" type="button" title="翻译这条帖子">翻</button><button class="cp" type="button" title="${COPY_TIP()}" aria-label="复制这条帖子">${COPY}</button><button class="dl" type="button" hidden></button><button class="an" type="button" title="点一下：分析这条帖子（背景、要点、立场、要注意的地方）\n按住：问你自己想问的">问</button><button class="why" type="button" title="${WHY_TIP()}">分</button>`, `<style>${CSS}</style><button class="tl" type="button" title="Translate this post" aria-label="Translate this post">${TRANSLATE}</button><button class="cp" type="button" title="${COPY_TIP()}" aria-label="Copy this post">${COPY}</button><button class="dl" type="button" hidden></button><button class="an" type="button" title="Click: explain this post (background, key points, stance, what to watch out for)\nHold: ask your own question" aria-label="Ask about this post">${ASK}</button><button class="why" type="button" title="${WHY_TIP()}" aria-label="${WHY_TIP()}">${EYE}</button>`);
      const tl = sr.querySelector('.tl'), an = sr.querySelector('.an'), cp = sr.querySelector('.cp');
      // 只认真实的鼠标点击（要花钱）；不让点击穿透到帖子（会打开帖子页）
      tl.addEventListener('click', (e) => { e.preventDefault(); stop(e); if (e.isTrusted) toggleTl(art, tl); });
      cp.addEventListener('click', (e) => { e.preventDefault(); stop(e); if (e.isTrusted) copyPost(art, cp); });
      const dl = sr.querySelector('.dl');
      dl.addEventListener('click', (e) => { e.preventDefault(); stop(e); if (e.isTrusted) downloadPost(art, dl); });
      dl.addEventListener('pointerenter', () => { const id = postId(art); if (id && XLS.alive()) XLS.bg('x.media', { post: {}, id }).catch(() => {}); }); // 鼠标移上来就先去取地址
      an.addEventListener('click', (e) => { e.preventDefault(); stop(e); if (e.isTrusted) toggleAn(art, an); });
      holdToAsk(an, art);
      const why = sr.querySelector('.why');
      why.addEventListener('click', (e) => { e.preventDefault(); stop(e); if (e.isTrusted) toggleAn(art, why); });
      ['pointerdown', 'mousedown', 'mouseup', 'pointerup'].forEach((t) => host.addEventListener(t, stop));
    }
    host.toggleAttribute('data-line', !!line);
    // 时间线上 X 把 Grok、书签、分享放在底下那排的最右边一组（2026-12-24 看的真实页面）：我们的放在这组最后，自成一组，不夹在中间
    const tail = !line && grok && own(grok.closest('[role="group"]')) ? grok.parentElement : null;
    if (line) {
      if (line.nextElementSibling !== host) line.after(host);
    } else if (tail) {
      // X 后来又补了按钮就再挪到最后；最多挪几次，免得和别的也抢最后一位的插件来回换
      if (host.parentElement !== tail || (tail.lastElementChild !== host && (host.xlsMoves = (host.xlsMoves || 0) + 1) < 5)) tail.append(host);
    } else if (!host.isConnected || host.previousElementSibling?.matches('[role="group"]')) {
      ref.parentElement.insertBefore(host, ref);
    } else if (grok && host.nextElementSibling !== grok) {
      grok.parentElement.insertBefore(host, grok); // 帖子详情页的 Grok 图标比"…"出来得晚：出来了就挪到它左边
    }
    const tl = host.shadowRoot.querySelector('.tl');
    // 读者自己点了 X 的切换：正文换成了新的元素，我们那段译文没了主，拿掉
    for (const b of art.querySelectorAll('.xls-tr')) if (ownPost(b) === art && b.previousElementSibling?.dataset.xlsTr !== 'on') b.remove();
    const xo = xOwn(), els = textEls(art), on = els.some((el) => el.dataset.xlsTr === 'on');
    if (!on) tl.classList.remove('on');
    const anyTl = on || els.some((el) => needTl(el) || (xo && xRow(el)));
    tl.hidden = !anyTl;
    if (openTl && xo && postId(art) === openTl && els.some(xRow)) { openTl = ''; if (!on) toggleTl(art, tl); }
    const dlb = host.shadowRoot.querySelector('.dl');
    dlb.hidden = !hasMedia(art);
    showDl(art, dlb);
    const whyBtn = host.shadowRoot.querySelector('.why');
    whyBtn.hidden = settings.xWhy === false && !whyBtn.classList.contains('on');
    showAsked(art, host.shadowRoot.querySelector('.an')); showAsked(art, whyBtn);
  }
  function showAsked(art, btn) {
    const has = asked.has((postId(art) || '') + '|' + settings.targetLang + (isWhy(btn) ? '|why' : ''));
    if (btn.classList.contains('has') === has) return;
    btn.classList.toggle('has', has);
    btn.xlsTip ||= btn.title;
    btn.title = has ? isWhy(btn) ? T('分析过了，点开接着看', 'Already done. Click to open it again') : T('问过了，点开接着看', 'You asked about this. Click to pick up where you left off') : btn.xlsTip;
  }
  const showAllAsked = () => {
    for (const art of allPosts()) {
      const h = art.querySelector('xls-xbtns');
      if (h && h.dataset.gen === GEN && h.shadowRoot) for (const b of h.shadowRoot.querySelectorAll('.an, .why')) showAsked(art, b);
    }
  };
  // 「历史」页的「提问」（xhistory.js）
  const hist = XLS.xHistory({ GEN, testPage, md, srcHtml, ago, toClip,
    gone: (key) => { asked.delete(key); cache.delete(key); }, back: (key) => { asked.add(key); } });
  loadAsked();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadAsked(); hist.refresh(); } }); // 别的标签页里可能刚问过

  // ---------- 「改」 ----------
  // 2026-12-14 看的真实页面：回复框、回复弹窗、主页发帖框都是 <form> 里的 <textarea>，外层或里层有 data-composer；
  // 「回复」「发帖」是表单里最后一个有文字、没有 aria-label 的按钮（别的图标按钮都有 aria-label）
  const ECSS = `
  :host { position: relative; display: inline-flex; align-items: center; flex: none; margin: 0 4px; }
  button { all: unset; cursor: pointer; font: 600 15px/1 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; color: rgb(29,155,240);
    min-width: 32px; height: 32px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; }
  button:hover { background: rgba(29,155,240,.12); }
  button:focus-visible { outline: 2px solid rgb(29,155,240); }
  button.og { color: rgb(113,118,123); }
  button.busy { animation: blink 1s infinite; cursor: default; }
  button[hidden], .tip[hidden] { display: none; }
  .tip { position: absolute; right: 0; bottom: calc(100% + 6px); width: max-content; max-width: 260px; padding: 7px 10px; border-radius: 8px; z-index: 5;
    font: 13px/1.45 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; color: #fff; background: rgb(55,60,66); pointer-events: none; }
  @keyframes blink { 50% { opacity: .35; } }`;
  const composerBoxes = (form) => [...form.querySelectorAll('textarea')].filter((t) => t.closest('[data-composer]') || form.querySelector('[data-composer]'));
  const submitBtn = (form) => [...form.querySelectorAll('button')].filter((b) => !b.getAttribute('aria-label') && b.innerText.trim() && b.offsetWidth).pop();
  const lastBox = new WeakMap(); // 表单 → 最近点过的输入框（一串帖子时有好几个）
  const edits = new WeakMap();   // 输入框 → { from: 原文, to: 改好的 }
  const boxOf = (form) => { const all = composerBoxes(form), l = lastBox.get(form); return all.includes(l) ? l : all[0]; };
  // 「原」只在框里还是改好的那版时出现：用户又动过字就收起来，免得点了丢掉新改的。「短」只在改完超过 280 时出现
  function syncOg(form) {
    const h = form.querySelector('xls-xedit'), t = boxOf(form), e = t && edits.get(t);
    if (!h || h.dataset.gen !== GEN) return;
    const now = !!e && e.to === t.value;
    h.shadowRoot.querySelector('.og').hidden = !(now && e.from !== e.to);
    h.shadowRoot.querySelector('.sh').hidden = !(now && e.long);
  }
  const onFocus = (e) => { const t = e.target, f = t.tagName === 'TEXTAREA' && t.closest('form'); if (f) { lastBox.set(f, t); syncOg(f); } };
  const onInput = (e) => { const f = e.target.tagName === 'TEXTAREA' && e.target.closest('form'); if (f) syncOg(f); };
  document.addEventListener('focusin', onFocus, true);
  document.addEventListener('input', onInput, true);

  // 整段换掉输入框里的字：当成用户输入，X 才认（按钮、字数跟着变），⌘Z 也能撤销
  function putText(t, text) {
    t.focus();
    t.setSelectionRange(0, t.value.length);
    document.execCommand('insertText', false, text);
    if (t.value !== text) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, text);
      t.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }));
    }
    return t.value === text;
  }
  // 正在回复（引用）的帖子：给模型认人名、产品名用
  // 「改」的参考：回复主帖就只带主帖；回复某条评论就带这条评论和主帖（中间的楼层不带，省 token）
  // 弹窗里回复：记下点的是哪条帖子的回复按钮。主帖在详情页上就是最上面那条；时间线上认不出，交给后台用 FxTwitter 往上找
  let lastReply = null;
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-testid="reply"]');
    const art = b && b.closest('article');
    if (!art) return;
    lastReply = { art, at: Date.now() };
    // 不在帖子详情页（认不出主帖）：让后台先去 FxTwitter 找主帖，说完话点「改」时就不用等
    const id = postId(art);
    if (id && !/\/status\/\d+/.test(location.pathname)) XLS.bg('x.ctxWarm', { id }).catch(() => {});
  }, true);
  const ctxPost = (art) => {
    const p = readPost(art);
    return { id: postId(art) || '', author: p.author, handle: p.handle, text: p.text, truncated: p.truncated, card: p.card,
      quote: p.quote ? { author: p.quote.author, handle: p.quote.handle, text: p.quote.text || p.quote.other || '', images: p.quote.images || [] } : null,
      images: p.images || [] };
  };
  function replyContext(form, t) {
    const dlg = form.closest('[role="dialog"]');
    let art = null;
    if (dlg) {
      if (lastReply && lastReply.art.isConnected && Date.now() - lastReply.at < 30 * 60e3) art = lastReply.art;
      else {
        // 认不出点的是哪条（比如直接打开了回复链接）：退回到弹窗里最长的那段字
        const own = new Set(composerBoxes(form).map((x) => x.value.trim()));
        const els = [...dlg.querySelectorAll('div[dir]')].filter((d) => !d.querySelector('textarea') && !own.has(d.innerText.trim()));
        const text = els.map((d) => d.innerText.trim()).sort((a, b) => b.length - a.length)[0] || '';
        return text ? { target: { id: '', author: '', handle: '', text, images: [] }, root: null, onStatus: false } : null;
      }
    } else {
      const id = (location.pathname.match(/\/status\/(\d+)/) || [])[1];
      art = t.closest('article') || (id && allPosts().find((a) => postId(a) === id));
    }
    if (!art) return null;
    const onStatus = /\/status\/\d+/.test(location.pathname);
    const first = onStatus ? allPosts()[0] : null;
    // 详情页上最上面那条就是主帖（上面的楼层 X 会整串显示出来）
    const root = first && first !== art && (first.compareDocumentPosition(art) & Node.DOCUMENT_POSITION_FOLLOWING) ? ctxPost(first) : null;
    return { target: ctxPost(art), root, onStatus: onStatus && (!!root || first === art) };
  }
  // 「英」按钮：改顺后写成这种语言（设置里选，空就不显示）。按钮上的字、提示里的名字
  const TO_LANGS = () => ({ en: [T('英', 'EN'), T('英文', 'English')], ja: [T('日', 'JA'), T('日文', 'Japanese')], ko: [T('韩', 'KO'), T('韩文', 'Korean')], 'zh-Hans': [T('中', 'ZH'), T('简体中文', 'Simplified Chinese')], 'zh-Hant': [T('繁', 'ZH-T'), T('繁体中文', 'Traditional Chinese')],
    es: [T('西', 'ES'), T('西班牙文', 'Spanish')], fr: [T('法', 'FR'), T('法文', 'French')], de: [T('德', 'DE'), T('德文', 'German')], pt: [T('葡', 'PT'), T('葡萄牙文', 'Portuguese')], ru: [T('俄', 'RU'), T('俄文', 'Russian')] });
  const editTo = () => { const v = settings?.xEditTo ?? 'en'; return TO_LANGS()[v] ? v : ''; };
  const X_FOLD = 280; // X 的算法：汉字算 2、英文字母算 1。超过这个，会员能发、时间线上折叠；没开会员发不出去
  // X 让不让发：看它自己的「回复」「发帖」按钮，不用查账号是不是会员（2026-12-28 在会员号上看过：300 能点，25010 点不了）
  const cantSend = (form) => { const b = submitBtn(form); return !!b && (b.disabled || b.getAttribute('aria-disabled') === 'true'); };
  // to：改完写成哪种语言。short：点的是「短」，只压到 280 以内
  async function runEdit(form, host, to = '', short = false) {
    const sr = host.shadowRoot, btn = sr.querySelector(short ? '.sh' : to ? '.tr' : '.ed'), tip = sr.querySelector('.tip');
    const label = short ? T('「短」', '“Short”') : to ? T(`「${TO_LANGS()[to][0]}」`, `“${TO_LANGS()[to][0]}”`) : T('「改」', '“Fix”');
    const say = (msg, ms = 6000) => { tip.textContent = msg; tip.hidden = !msg; clearTimeout(host.xlsTip); if (msg) host.xlsTip = setTimeout(() => { tip.hidden = true; }, ms); };
    if (sr.querySelector('.busy')) return; // 几个按钮同时只跑一个
    const t = boxOf(form);
    if (!t) return;
    const from = t.value;
    if (!from.trim()) { say(T(`先写点东西，再点${label}`, `Write something first, then click ${label}`)); return; }
    // 连着点「改」再点「英」「短」：「原」换回最早那版
    const prev = edits.get(t), base = prev && prev.to === from ? prev.from : from;
    const moved = () => say(T(`改的时候你又动了字，没有替换。再点一次${label}`, `You changed the text while it was working, so nothing was replaced. Click ${label} again`));
    const put = (r) => {
      if (r.text !== t.value.trim() && !putText(t, r.text)) { say(T('没能写进输入框，再试一次', 'Couldn’t write to the text box, try again')); return false; }
      edits.set(t, { from: base, to: t.value, long: r.len > X_FOLD });
      syncOg(form);
      return true;
    };
    say('');
    btn.classList.add('busy');
    try {
      let r = await XLS.bg(short ? 'x.short' : 'x.edit', short ? { text: from, base } : { text: from, context: replyContext(form, t), to, tight: cantSend(form) });
      if (!r) return;
      if (!t.isConnected) return; // 已经发出去或关掉了
      if (t.value !== from) { moved(); return; }
      const via = r.switched ? T('首选的线路没成功，这次用的是 ', 'Your first choice didn’t work, so this came from ') + r.via : '';
      if (!put(r)) return;
      // 草稿没超、改完（多半是写成外文）超了，X 又不让发：接着压
      if (!r.max && r.len > X_FOLD) {
        const now = t.value;
        await new Promise((res) => setTimeout(res, 400)); // 等 X 数完字数、更新按钮
        if (t.isConnected && t.value === now && cantSend(form)) {
          const s = await XLS.bg('x.short', { text: now, base: from });
          if (!s || !t.isConnected) return;
          if (t.value !== now) { moved(); return; }
          r = s;
          if (!put(r)) return;
        }
      }
      // 灰条只说加减了多少字（用户 2026-12-28）；换了语言比不出加减，说写成了多少
      const { add, del, total, word, same } = r.diff, u = word ? T('个词', 'words') : T('字', 'characters');
      const what = r.text === from.trim() ? (short ? '' : T('很清楚，不用改', 'Already clear, nothing to change'))
        : to && !same ? T(`写成了 ${total} ${word ? u : '个字'}`, `Now ${total} ${u}`)
        : add || del ? [add && T(`加了 ${add} ${u}`, `${add} ${u} added`), del && T(`减了 ${del} ${u}`, `${del} ${u} removed`)].filter(Boolean).join(T('，', ', ')) : T('只动了标点', 'Only punctuation changed');
      const over = r.max && r.len > r.max ? T(`还超 ${r.len - r.max}，再点一次${label}，或自己删一点`, `Still ${r.len - r.max} over. Click ${label} again or trim it yourself`) : '';
      // 顺利改好的一闪就收（用户 2026-12-28：留几秒耽误事）；还超长、换了线路的留久一点，看得清；没改成的照旧 6 秒
      say([via, what, over].filter(Boolean).join(T('。', '. ')), over || via ? 2500 : 800);
    } catch (e) { say(T('没改成：', 'Couldn’t do it: ') + (e.message || e)); } finally { btn.classList.remove('busy'); }
  }
  // 「英」跟着设置变：换语言就换字，选「不显示」就藏起来
  function syncTo(host) {
    const b = host.shadowRoot.querySelector('.tr'), to = editTo();
    b.hidden = !to;
    if (to && b.dataset.to !== to) { b.dataset.to = to; b.textContent = TO_LANGS()[to][0]; b.title = T(`改顺后写成地道的${TO_LANGS()[to][1]}，换进框里，不会发出去`, `Rewrite this in natural ${TO_LANGS()[to][1]} and put it in the box. Nothing gets posted`); }
  }
  function decorateComposers() {
    const on = settings.xEditTool !== false;
    if (!on) { for (const h of document.querySelectorAll('xls-xedit')) h.remove(); return; }
    for (const form of new Set([...document.querySelectorAll('form textarea')].map((t) => t.closest('form')))) {
      if (!composerBoxes(form).length) continue;
      const ref = submitBtn(form);
      if (!ref) continue;
      let host = form.querySelector('xls-xedit');
      if (host && host.dataset.gen !== GEN) { if (!older(host.dataset.gen)) continue; host.remove(); host = null; }
      if (!host) {
        host = document.createElement('xls-xedit');
        host.dataset.gen = GEN;
        const sr = host.attachShadow({ mode: 'open' });
        sr.innerHTML = T(`<style>${ECSS}</style><button class="og" type="button" title="换回改之前的原文" hidden>原</button><button class="sh" type="button" title="压到 280 以内，时间线上不用点「显示更多」就能看全" hidden>短</button><button class="ed" type="button" title="把这段话改顺：改错别字、去口头禅，不会发出去">改</button><button class="tr" type="button" hidden></button><div class="tip" role="status" hidden></div>`, `<style>${ECSS}</style><button class="og" type="button" title="Go back to your original text" hidden>Undo</button><button class="sh" type="button" title="Cut this to 280, so people can read it all without clicking “Show more”" hidden>Short</button><button class="ed" type="button" title="Clean this up: fix typos and drop filler words. Nothing gets posted">Fix</button><button class="tr" type="button" hidden></button><div class="tip" role="status" hidden></div>`);
        const h = host;
        sr.querySelector('.ed').addEventListener('click', (e) => { e.preventDefault(); stop(e); if (e.isTrusted) runEdit(form, h); });
        sr.querySelector('.tr').addEventListener('click', (e) => { e.preventDefault(); stop(e); const to = editTo(); if (e.isTrusted && to) runEdit(form, h, to); });
        sr.querySelector('.sh').addEventListener('click', (e) => { e.preventDefault(); stop(e); if (e.isTrusted) runEdit(form, h, '', true); });
        sr.querySelector('.og').addEventListener('click', (e) => { e.preventDefault(); stop(e); const t = boxOf(form), x = t && edits.get(t); if (e.isTrusted && x && t.value === x.to) { putText(t, x.from); syncOg(form); } });
        // 按下时不抢输入框的光标；也不让 X 以为点了帖子
        host.addEventListener('mousedown', (e) => { e.preventDefault(); stop(e); });
        ['pointerdown', 'mouseup', 'pointerup'].forEach((n) => host.addEventListener(n, stop));
      }
      syncTo(host);
      if (host.nextElementSibling !== ref) ref.before(host); // X 打字后会在「回复」前面插字数圈和「+」：挪回紧挨「回复」
    }
  }

  // 换了界面语言：拆掉自己的按钮重画
  XLSI18N.onChange(() => { for (const h of document.querySelectorAll('xls-xbtns, xls-xedit, xls-xview')) if (h.dataset.gen === GEN) h.remove(); hist.redraw(); if (XLS.alive()) scan(); });

  let pending = false;
  const scan = () => {
    pending = false;
    if (!XLS.alive()) { // 插件被重载：这份脚本作废，拆掉自己的按钮（新脚本会补上）
      mo.disconnect();
      document.removeEventListener('focusin', onFocus, true); document.removeEventListener('input', onInput, true);
      for (const h of document.querySelectorAll('xls-xbtns, xls-xedit, xls-xview')) if (h.dataset.gen === GEN) h.remove();
      hist.destroy();
      return;
    }
    if (!settings) return;
    for (const art of allPosts()) decorate(art);
    decorateViewer();
    decorateComposers();
    hist.sync(settings.xPostTools !== false);
  };
  const mo = new MutationObserver(() => { if (!pending) { pending = true; setTimeout(scan, 250); } });
  mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['lang'] });
  setTimeout(scan, 800);
  window.addEventListener('resize', () => { if (!pending && XLS.alive()) { pending = true; setTimeout(scan, 250); } }); // 窗口变窄变宽：按钮换位置
})();
