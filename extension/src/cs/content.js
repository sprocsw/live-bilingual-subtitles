// 入口：找页面上的 <video>（任何网站），给每个视频挂上按钮；同一时间只翻译一个视频
(() => {
  const XLS = globalThis.XLS;
  if (window.frameElement?.hasAttribute('data-xls-peek')) return; // xposts.js 后台打开的帖子页，只取译文，不管里面的视频
  const attached = new Map(); // video → {overlay, session, starting}（视频被移走时会清掉）
  let active = null;              // 当前占用"翻译槽位"的 {video, token}
  const FRAME = Math.random().toString(36).slice(2); // 这个 frame 的标记，标签页里同时只翻一个视频

  const HOST = location.hostname.replace(/^www\./, '');
  const IS_X = /(^|\.)(x|twitter)\.com$/.test(HOST);
  const IS_YT = /(^|\.)youtube(-nocookie)?\.com$/.test(HOST);
  const IS_BILI = /(^|\.)bilibili\.com$/.test(HOST);

  // X 的视频编号
  function xInfo(video) {
    const poster = video.poster || video.getAttribute('poster') || '';
    const article = video.closest('article');
    let statusUrl = '';
    if (article) {
      const links = [...article.querySelectorAll('a[href*="/status/"]')].filter((x) => x.closest('article') === article);
      // 老版认 <time> 所在的链接；2026-12-11 改版后没有 <time>，时间链接的 id 以 -time 结尾
      const a = links.find((x) => x.querySelector('time')) || links.find((x) => /-time$/.test(x.id || '')) || links[0];
      if (a) statusUrl = a.href.replace(/\/(photo|video)\/\d+$/, '');
    }
    if (!statusUrl && /\/status\/\d+/.test(location.pathname)) statusUrl = location.href.split('?')[0];
    const title = (article?.querySelector('[data-testid="tweetText"], [data-xp-text], span[id$="-text"]')?.innerText || document.title || '').slice(0, 100);
    // 首选：封面图地址里的媒体 ID（每个视频唯一）
    let m = poster.match(/(amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\/(\d+)/);
    if (m) return { key: 'm:' + m[2], title, url: statusUrl || location.href, persist: true };
    m = location.pathname.match(/\/i\/broadcasts\/(\w+)/);
    if (m) return { key: 'b:' + m[1], title, url: location.href, persist: true };
    // 帖子 ID：同一帖子里有多个视频时加上序号
    m = statusUrl.match(/\/status\/(\d+)/);
    if (m) {
      const vids = article ? [...article.querySelectorAll('video')] : [video];
      const idx = vids.indexOf(video);
      return { key: 's:' + m[1] + (vids.length > 1 ? '#' + idx : ''), title, url: statusUrl, persist: true };
    }
    return null;
  }

  // YouTube：视频 ID（watch?v= / shorts / live / embed）
  function ytInfo(video) {
    // 只有主播放器（或当前这条 Shorts）里的视频才是这个视频；首页预览、小窗推荐走通用规则
    const main = video.closest('#movie_player, .html5-video-player');
    if (!main || (location.pathname.startsWith('/shorts/') ? !video.closest('[is-active]') : main.id !== 'movie_player' && !/^\/(embed|live)\//.test(location.pathname))) return null;
    const u = new URL(location.href);
    const id = u.searchParams.get('v') || (u.pathname.match(/\/(?:shorts|live|embed)\/([\w-]{6,})/) || [])[1];
    if (!id) return null;
    const title = (document.querySelector('h1.ytd-watch-metadata, h1 yt-formatted-string')?.textContent || document.title).trim().slice(0, 100);
    return { key: 'yt:' + id, title, url: 'https://www.youtube.com/watch?v=' + id, persist: true,
      // 正在放广告：广告的字幕不能存进这个视频的缓存
      noSave: () => !!document.querySelector('.ad-showing, .ad-interrupting') };
  }

  // B 站：BV 号 + 分 P
  function biliInfo(video) {
    if (!video.closest('.bpx-player-container, #bilibili-player')) return null; // 只认主播放器
    const m = location.pathname.match(/\/video\/(BV\w+|av\d+)/i);
    if (!m) return null;
    const p = new URL(location.href).searchParams.get('p') || '1';
    return { key: 'bili:' + m[1] + '?p=' + p, title: document.title.replace(/_哔哩哔哩.*$/, '').slice(0, 100), url: location.origin + location.pathname + '?p=' + p, persist: true };
  }

  // 页面上所有的 <video>。有的网站（BBC）把播放器藏在自定义元素的 Shadow DOM 里，普通的查找看不到，要一层层找进去。
  // 逐个元素看一遍比较费事：X、YouTube、B 站用不着；别的网站最多 1.5 秒看一次，找到过的外壳记下来
  const DEEP = !IS_X && !IS_YT && !IS_BILI;
  const roots = new Set();
  let deepAt = -1e9, deepT = 0;
  function findRoots(from) {
    for (const el of from.querySelectorAll('*')) {
      const r = el.shadowRoot;
      if (!r || roots.has(r) || /^xls-/i.test(el.tagName)) continue;
      roots.add(r);
      mo.observe(r, { childList: true, subtree: true }); // 外壳里面的变化，外面的观察器收不到
      findRoots(r);
    }
  }
  function allVideos() {
    if (DEEP) {
      const now = performance.now();
      if (now - deepAt > 1500) {
        deepAt = now;
        for (const r of roots) if (!r.host.isConnected) roots.delete(r);
        findRoots(document);
        for (const r of roots) findRoots(r);
      } else if (!deepT) deepT = setTimeout(() => { deepT = 0; if (XLS.alive()) scan(); }, 1600);
    }
    return [...document.querySelectorAll('video'), ...[...roots].flatMap((r) => [...r.querySelectorAll('video')])];
  }
  const tmpKeys = new WeakMap(); // 认不出的视频：video → { src, key }。片源没换就一直用同一个编号

  function videoInfo(video) {
    const site = IS_X ? xInfo(video) : IS_YT ? ytInfo(video) : IS_BILI ? biliInfo(video) : null;
    if (site) return site;
    const title = (document.title || '').slice(0, 100);
    // 视频有固定地址：用地址当编号
    if (video.currentSrc && !/^(blob|data|mediastream):/.test(video.currentSrc)) return { key: 'u:' + video.currentSrc.split('#')[0], title, url: location.href, persist: true };
    // 页面上只有这一个视频：用"页面地址 + 时长"当编号（时长不同就是不同的视频）
    const big = allVideos().filter((v) => v.getBoundingClientRect().width >= 160);
    if (big.length === 1 && big[0] === video && isFinite(video.duration) && video.duration > 0) {
      return { key: 'p:' + location.origin + location.pathname + location.search + '|' + Math.round(video.duration), title, url: location.href, persist: true };
    }
    // 认不出是哪个视频：只在这次会话里缓存，不存盘，免得张冠李戴
    let tmp = tmpKeys.get(video);
    if (!tmp || tmp.src !== video.currentSrc) tmpKeys.set(video, tmp = { src: video.currentSrc, key: 'tmp:' + Math.random().toString(36).slice(2) });
    return { key: tmp.key, title, url: location.href, persist: false };
  }

  async function stopEntry(entry, video) {
    const s = entry.session;
    entry.session = null;
    entry.starting = null;
    if (active && active.video === video) active = null;
    if (s) await s.stop();
    else entry.overlay.setState('off');
  }

  const isTargetLang = XLS.isTargetLang;

  // 视频自带目标语言的字幕（YouTube 的字幕轨、网页里的字幕轨）：返回给用户看的提示，没有就返回 null。
  // 只有原文或别的语言的字幕：不拦，直接翻译
  async function ownCaptions(video, info) {
    const { targetLang } = await XLS.useSettings();
    const langName = (XLS.LANGS.find((l) => l.id === targetLang) || XLS.LANGS[0]).name;
    if (IS_YT && info && info.key.startsWith('yt:')) {
      const r = await XLS.bg('page.captions').catch(() => null);
      if (!(r && r.id && 'yt:' + r.id === info.key && r.langs)) return null;
      const hit = r.langs.filter((l) => isTargetLang(l.replace(/:auto$/, ''), '', targetLang));
      if (!hit.length) return null;
      // 只有自动生成的目标语言字幕 = 视频本身说的就是这种语言
      if (hit.every((l) => l.endsWith(':auto'))) return T(`这个视频本身说的就是${langName}，播放器自带自动字幕：点右下角的「字幕」按钮打开就行。还想用插件，再点一次「译」。`, `This video is already in ${langName} and the player has automatic captions: turn them on with the CC button at the bottom right. To use the extension anyway, click “Sub” again.`);
      return T(`这个视频自带${langName}字幕，不用花钱翻译：点播放器右下角的「字幕」按钮选${langName}。还想用插件翻译，再点一次「译」。`, `This video already has ${langName} subtitles, so you don’t need to pay for a translation: pick ${langName} with the player’s CC button. To translate anyway, click “Sub” again.`);
    }
    if (IS_BILI) {
      const bv = (location.pathname.match(/\/video\/(BV\w+)/) || [])[1];
      const r = bv ? await XLS.bg('page.captions').catch(() => null) : null;
      const p = Number(new URLSearchParams(location.search).get('p') || 1);
      if (r && r.id === bv + ':' + p && r.langs) {
        const hit = r.langs.filter((l) => isTargetLang(l.replace(/:auto$/, ''), '', targetLang));
        if (hit.length && hit.every((l) => l.endsWith(':auto'))) return T(`这个视频本身说的就是${langName}，B 站有 AI 字幕：点播放器右下角的「字幕」按钮打开就行。还想用插件，再点一次「译」。`, `This video is already in ${langName} and Bilibili has AI subtitles: turn them on with the subtitle button at the bottom right of the player. To use the extension anyway, click “Sub” again.`);
        if (hit.length) return T(`这个视频自带${langName} CC 字幕，不用花钱翻译：点播放器右下角的「字幕」按钮选${langName}。还想用插件翻译，再点一次「译」。`, `This video already has ${langName} CC subtitles, so you don’t need to pay for a translation: pick ${langName} with the player’s subtitle button. To translate anyway, click “Sub” again.`);
      }
    }
    const tracks = [...(video.textTracks || [])].filter((t) => (t.kind === 'subtitles' || t.kind === 'captions') && !XLS.TRACK_LABELS.includes(t.label));
    if (tracks.some((t) => isTargetLang(t.language, t.label, targetLang))) return T(`这个视频自带${langName}字幕，可以用播放器的字幕按钮打开。还想用插件翻译，再点一次「译」。`, `This video already has ${langName} subtitles. Turn them on with the player’s subtitle button. To translate anyway, click “Sub” again.`);
    return null;
  }
  // 画面里烧进去的字幕（硬字幕）：截几帧给 Gemini 看；已经有目标语言的字幕就不用翻
  async function grabFrames(video, n = 3, gapMs = 1500) {
    const out = [];
    for (let i = 0; i < n; i++) {
      if (i) { await new Promise((r) => setTimeout(r, gapMs)); if (video.paused) break; }
      try {
        const w = 512, h = Math.round(w * (video.videoHeight || 9) / (video.videoWidth || 16));
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const g = c.getContext('2d');
        g.drawImage(video, 0, 0, w, h);
        const px = g.getImageData(0, 0, w, h).data; // 跨域视频这里会报错（画布被污染），就不查了
        let sum = 0; for (let k = 0; k < px.length; k += 64) sum += px[k] + px[k + 1] + px[k + 2];
        if (sum / (px.length / 64) < 12) continue; // 全黑（加密视频截不到画面）
        out.push(c.toDataURL('image/jpeg', 0.75).split(',')[1]);
      } catch (e) { return out; }
    }
    return out;
  }
  async function checkHardSubs(entry, video, session) {
    try {
      const s = session.settings;
      if (!s.keys.gemini || s.hardSubCheck === false) return;
      const imgs = await grabFrames(video);
      if (!imgs.length || entry.session !== session) return;
      const langName = (XLS.LANGS.find((l) => l.id === s.targetLang) || XLS.LANGS[0]).name;
      const r = await XLS.bg('vision.hardsub', { images: imgs, langName });
      XLS.log('hardsub', r);
      if (!r || !r.hasSubtitles || !r.hasTarget || entry.session !== session) return;
      await stopEntry(entry, video);
      entry.ccAt = performance.now();
      entry.ccKey = session.info.key;
      entry.overlay.message(T('画面里已经有', 'The picture already shows ') + langName.replace(/^(简体|繁體)/, '') + T('字幕了，不用再翻译（已停下）。还想用插件翻译，再点一次「译」。', ' subtitles, so there is nothing to translate (stopped). To translate anyway, click “Sub” again.'), 12000);
    } catch (e) { XLS.log('hardsub check failed', e); }
  }

  const CC_CONFIRM_MS = 30000; // 提示过自带字幕后，这么久内再点一次「译」就照常开始

  let lastClick = null; // 这个 frame 里最近一次点「译」（检查期间又点了别的，旧的作废）
  async function toggle(video, opts = {}) {
    const entry = attached.get(video);
    if (!entry) return;
    if (entry.session || entry.starting) { lastClick = null; entry.checking = null; return stopEntry(entry, video); }
    if (entry.checking) return; // 正在检查自带字幕：连点不重复开始
    const info = videoInfo(video), src = video.currentSrc;
    // 还是不是点的时候那个视频。能往回拖的直播时长一直在变，用"页面 + 时长"当的编号也跟着变：看片源换没换
    const same = () => { const k = videoInfo(video).key; return k === info.key || (/^(p|tmp):/.test(info.key) && /^(p|tmp):/.test(k) && video.currentSrc === src); };
    // 视频自带字幕：先提示用户用自带的（不花钱、和画面同步）；已经翻过一部分的视频不拦，接着用
    // 30 秒内对同一个视频再点一次 = 坚持要翻
    if (!(entry.ccAt && entry.ccKey === info.key && performance.now() - entry.ccAt < CC_CONFIRM_MS)) {
      const token = {};
      entry.checking = token;
      lastClick = token;
      let hint = null;
      try {
        hint = await ownCaptions(video, info);
        if (hint && info.persist !== false) {
          const s = await XLS.useSettings();
          const rec = await XLS.bg('cache.get', { key: `${info.key}|${s.targetLang}` }).catch(() => null);
          if (rec && rec.covered && rec.covered.length) hint = null;
        }
      } catch (e) { hint = null; }
      const stale = entry.checking !== token || lastClick !== token || entry.session || entry.starting || !video.isConnected || attached.get(video) !== entry || !same();
      if (entry.checking === token) entry.checking = null;
      if (stale) return;
      if (hint) { entry.ccAt = performance.now(); entry.ccKey = info.key; entry.overlay.message(hint, 12000); return; }
      // 没有自带字幕：边开始翻译，边看画面里是不是已经有硬字幕
      entry.ccAt = 0;
      await startEntry(entry, video, opts);
      const ses = entry.session;
      if (ses && !(ses.cache.covered || []).length) checkHardSubs(entry, video, ses);
      return;
    }
    entry.ccAt = 0;
    return startEntry(entry, video, opts);
  }

  async function startEntry(entry, video, opts) {

    // 只翻一个：先关掉别的（包括还在启动中的）
    if (active && active.video !== video) {
      const prev = attached.get(active.video);
      if (prev) stopEntry(prev, active.video);
    }
    // 在第一个 await 之前占住槽位，连点或同时点两个视频都不会多开
    const token = {};
    entry.starting = token;
    active = { video, token };
    // 同一个标签页里别的 frame（比如嵌入的播放器）如果也在翻译，让它停下
    XLS.bg('session.claim', { frame: FRAME }).catch(() => {});

    const settings = await XLS.useSettings();
    if (entry.starting !== token) return;
    entry.overlay.applySettings(settings);
    entry.overlay.message(''); // 清掉上次的出错提示
    const info = videoInfo(video);
    const session = new XLS.TranslationSession(video, entry.overlay, settings, info, opts);
    entry.session = session;
    entry.starting = null;
    try {
      await session.start();
    } catch (e) {
      await session.stop().catch(() => {});
      if (entry.session !== session) return; // 期间已被关掉或换成新会话
      entry.session = null;
      if (active && active.token === token) active = null;
      entry.overlay.setState('err', e.message);
      entry.overlay.message('⚠ ' + e.message, 15000);
    }
  }

  function attach(video) {
    if (attached.has(video) || !video.parentNode) return;
    const r = video.getBoundingClientRect();
    if (r.width && r.width < 160) return; // 太小的（头像动图等）不加
    if (IS_X && /tweet_video_thumb/.test(video.poster || '')) return; // X 的 GIF 动图没有声音，不加
    const overlay = new XLS.Overlay(video, () => toggle(video));
    XLS.useSettings().then((s) => overlay.applySettings(s));
    const entry = { overlay, session: null, starting: null };
    attached.set(video, entry);
    // 同一个 <video> 换了片源：换成别的视频就结束旧会话；还是同一个视频（换清晰度、YouTube 广告放完）就当作跳转，换一条新连接
    video.addEventListener('loadstart', () => {
      const s = entry.session;
      if (!s) return;
      if (s.info.persist && videoInfo(video).key !== s.info.key) stopEntry(entry, video);
      else if (s.handleSeek) s.handleSeek();
    });
  }

  function scan() {
    // 视频被 X 从页面上移走（换成了新的 <video>）：停掉翻译，拆掉旧字幕层和按钮
    for (const [v, e] of attached) {
      if (v.isConnected) continue;
      stopEntry(e, v);
      e.overlay.destroy();
      attached.delete(v);
    }
    allVideos().forEach((v) => {
      attach(v);
      const e = attached.get(v);
      if (e) e.overlay.placeButton(); // X 的控制栏是后画出来的，也可能重画
    });
  }

  // 鼠标移到视频上时才显示浮动按钮（放进控制栏的不受影响）
  let hoverT = 0;
  document.addEventListener('mousemove', (e) => {
    const now = performance.now();
    if (now - hoverT < 80) return;
    hoverT = now;
    if (DEEP && now - deepAt > 3000 && XLS.alive()) scan();
    for (const [v, ent] of attached) {
      const r = v.getBoundingClientRect();
      ent.overlay.setHover(e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom);
    }
  }, { passive: true, capture: true });
  // 鼠标移出整个窗口：不会再有 mousemove，当作离开了所有视频
  document.documentElement.addEventListener('mouseleave', () => {
    for (const [, ent] of attached) ent.overlay.setHover(false);
  });

  let pending = false;
  const mo = new MutationObserver(() => {
    if (pending) return;
    if (!XLS.alive()) { XLS.dead(); return; }
    pending = true;
    setTimeout(() => { pending = false; scan(); }, 400);
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  scan();
  // 往元素上加 Shadow DOM 不会触发上面的观察器：打开页面后的头 30 秒每 2 秒看一次，之后鼠标动了再看（见下面 mousemove）
  let peeks = 0;
  const peekT = DEEP && setInterval(() => { if (++peeks > 15 || !XLS.alive()) clearInterval(peekT); else if (!document.hidden) scan(); }, 2000);

  // 扩展被重载或更新了：这个页面里的旧脚本停掉翻译、拆掉按钮和字幕层，不再干活（刷新页面后新版本接手）
  XLS.onDead(() => {
    mo.disconnect();
    for (const [v, e] of attached) {
      try { e.session?.stop?.().catch(() => {}); } catch {}
      try { e.overlay.destroy(); } catch {}
      attached.delete(v);
    }
    active = null;
  });

  // 工具栏图标 / 快捷键（后台用 scripting 调这里）：整页取声音
  function mainVideo() {
    let best = null, bestScore = 0;
    for (const [v] of attached) {
      const r = v.getBoundingClientRect();
      const vis = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
      const score = vis * (v.paused ? 1 : 4); // 正在播的优先
      if (score > bestScore) { best = v; bestScore = score; }
    }
    return { video: best, score: bestScore };
  }
  XLS.tabAudio = {
    // 这个 frame 的情况：有没有在翻译、最大的视频在整个浏览器窗口里露出来多大
    // （iframe 里的视频要算上 iframe 本身被滚出去、被裁掉的部分：IntersectionObserver 默认按顶层窗口算）
    probe: async () => {
      scan();
      const { video, score } = mainVideo();
      if (!video || window === window.top) return { active: !!active, score };
      const seen = await new Promise((res) => {
        const io = new IntersectionObserver(([e]) => { io.disconnect(); res(e.intersectionRect.width * e.intersectionRect.height); });
        io.observe(video);
        setTimeout(() => { io.disconnect(); res(0); }, 500);
      });
      return { active: !!active, score: seen * (video.paused ? 1 : 4) };
    },
    // 小窗里点「翻译这个视频」：和点视频上的「译」一样
    start: () => { const { video } = mainVideo(); if (video) toggle(video); },
    // 用整页声音开始翻译主视频（已经在用直接取声音翻译的，换成整页声音）
    begin: async () => {
      const { video } = mainVideo();
      if (!video) return false;
      const entry = attached.get(video);
      if (entry.session || entry.starting) await stopEntry(entry, video);
      if (active && active.video !== video) { const prev = attached.get(active.video); if (prev) await stopEntry(prev, active.video); }
      startEntry(entry, video, { tab: true });
      return true;
    },
    end: async () => { if (!active) return; const e = attached.get(active.video); if (e) await stopEntry(e, active.video); },
    // 没找到视频时提示一下
    notice: (text) => { const { video } = mainVideo(); const e = video && attached.get(video); if (e) e.overlay.message(text, 6000); },
  };

  // 别的 frame 开始翻译了：这里的停掉
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== 'session.yield' || msg.keep === FRAME || !active) return;
    const e = attached.get(active.video);
    if (e) stopEntry(e, active.video);
  });

  // 设置改了：字幕样式立即生效；服务和语言下次打开时生效
  // 换了界面语言：视频上的按钮、提示、模型名马上跟着换
  XLSI18N.onChange(() => { for (const e of attached.values()) { e.overlay.relabel(); e.session?._showModel(); } });
  chrome.storage.onChanged.addListener((ch) => {
    if (!ch.settings || !XLS.alive()) return;
    XLS.useSettings().then((s) => {
      attached.forEach((e) => {
        e.overlay.applySettings(s);
        if (e.session && !s.keysOff !== !e.session.baseSettings.keysOff) e.session.rekey(s);
        if (e.session) { e.session.pres.mode = s.subtitleMode || 'both'; e.session.pres.waitMs = (s.liveTgtWait ?? 0) * 1000; }
      });
    });
  });
})();
