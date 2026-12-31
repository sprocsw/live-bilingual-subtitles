// 视频自带原文字幕（不是目标语言）时：直接拿字幕的文字去翻译，不用听声音。
// 便宜（只花文字翻译的钱）、快、字幕和画面本来就是对齐的；加密视频、拿不到声音的视频也能用。
// - 字幕从哪来：网页的字幕轨（X 和大多数网站，video.textTracks）、YouTube 的字幕（json3）、B 站的 CC 字幕
// - 字幕切成词（带时间：X 和 YouTube 自动字幕有每个词的时间，其他按字数平分），交给后台按句切开、翻译
// - 一批一批地做：第一批 30 秒（尽快出字幕），之后每批约 2 分钟，最多提前 3 分钟；做好的存进缓存，记为已翻译
(() => {
  const XLS = globalThis.XLS;
  const C = { FIRST: 30, BATCH: 120, AHEAD: 180, BACK: 8 };
  const SKIP_LABEL = /^(clone|实时字幕|Live subtitles)$/i;
  const SENT_END = /[.!?。！？…]["'”’)）]*$/;

  const decode = (t) => {
    const d = document.createElement('textarea');
    d.innerHTML = t;
    return d.value;
  };
  const clean = (t) => decode(String(t || '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

  // 网站自己的字幕（YouTube 字幕、网页字幕轨）会和插件字幕叠在同一块地方：开始翻译时藏起来，停下时恢复。
  // 翻自带字幕和听声音翻译（含直播）都用。只显示译文时不藏（原文留给网站自己显示）。
  XLS.hideNativeCaps = (s, v) => {
    const o = { hidden: [], style: null };
    if (s.settings.subtitleMode !== 'target') {
      if (/^yt:/.test(s.info.key || '') && !document.getElementById('xls-hide-yt-cc')) {
        const st = document.createElement('style');
        st.id = 'xls-hide-yt-cc';
        st.textContent = '#movie_player .ytp-caption-window-container{display:none!important}';
        document.documentElement.appendChild(st);
        o.style = st;
      }
      for (const t of v.textTracks || []) {
        if (t.mode === 'showing' && !XLS.TRACK_LABELS.includes(t.label)) { t.mode = 'hidden'; o.hidden.push(t); }
      }
    }
    o.reHide = () => { for (const t of o.hidden) if (t.mode === 'showing') t.mode = 'hidden'; };
    o.restore = () => {
      if (o.style) { o.style.remove(); o.style = null; }
      for (const t of o.hidden) { try { if (t.mode === 'hidden') t.mode = 'showing'; } catch (e) {} }
      o.hidden = [];
    };
    return o;
  };

  // 一条字幕 → 词 [{t, s, e}]
  function cueWords(c) {
    // YouTube 自动字幕：只有每个词开始的时间，没有结束时间。按字母数估一个词说多久（不超过下一个词开始），这样才看得出停顿
    if (c.ws && c.ws.length) return c.ws.map(([t, s], i) => {
      const est = s + 0.12 + 0.065 * t.length;
      const next = i + 1 < c.ws.length ? c.ws[i + 1][1] : Infinity;
      return { t, s, e: +Math.max(s + 0.05, Math.min(est, next, c.e)).toFixed(3) };
    });
    // X：<X-word-ms ms=每个词的时长 character_ranges=每个词在文字里的位置>文字</X-word-ms>
    const m = /<X-word-ms\b([^>]*)>([\s\S]*?)<\/X-word-ms>/i.exec(c.t || '');
    if (m) {
      const ms = (/\bms=([\d,]+)/.exec(m[1]) || [])[1];
      const rg = (/\bcharacter_ranges=([\d,-]+)/.exec(m[1]) || [])[1];
      const text = decode(m[2]);
      if (ms && rg) {
        const d = ms.split(',').map(Number), r = rg.split(',').map((x) => x.split('-').map(Number));
        if (d.length === r.length) {
          const out = [];
          let at = c.s;
          r.forEach(([a, b], i) => {
            const t = text.slice(a, b + 1).trim();
            const e = at + d[i] / 1000;
            if (t) out.push({ t, s: +at.toFixed(3), e: +Math.min(e, c.e + 0.5).toFixed(3) });
            at = e;
          });
          if (out.length) return out;
        }
      }
    }
    // 其他：按字数把这条字幕的时长平分给每个词（中日文整条算一个词）
    const text = clean(c.t);
    if (!text) return [];
    const toks = /[぀-ヿ㐀-鿿]/.test(text) && !/\s/.test(text) ? [text] : text.split(' ');
    const total = toks.reduce((a, x) => a + x.length + 1, 0);
    const dur = Math.max(0.3, c.e - c.s);
    let at = c.s;
    return toks.map((t) => { const s = at; at += dur * (t.length + 1) / total; return { t, s: +s.toFixed(3), e: +at.toFixed(3) }; });
  }

  // 整理字幕：按时间排序；后一条是前一条的改写（更完整的同一句，X 自动字幕常见）或完全重复时，只留一条
  function tidy(cues) {
    const cs = cues.filter((c) => c && isFinite(c.s) && isFinite(c.e) && clean(c.t)).sort((a, b) => a.s - b.s);
    const out = [];
    for (const c of cs) {
      const prev = out[out.length - 1];
      if (prev && c.s < prev.e - 0.05) {
        const a = clean(prev.t).toLowerCase(), b = clean(c.t).toLowerCase();
        if (a === b) continue;
        if (b.startsWith(a)) { out[out.length - 1] = c; continue; }
      }
      out.push(c);
    }
    return out;
  }

  // 选哪条字幕：网页字幕轨里不是目标语言的那条（有好几条时：用户正在看的 > 标了默认的 > 英文 > 第一条）
  function pickTextTrack(video, target, manualOnly) {
    const ts = [...(video.textTracks || [])].filter((t) => (t.kind === 'subtitles' || t.kind === 'captions') && !SKIP_LABEL.test(t.label || '') &&
      !XLS.isTargetLang(t.language, t.label, target) && (t.language || t.label));
    const ok = ts.filter((t) => !(manualOnly && /auto/i.test(t.label || '')));
    const el = (t) => [...video.querySelectorAll('track')].find((x) => x.track === t);
    return ok.find((t) => t.mode === 'showing') || ok.find((t) => el(t)?.default) || ok.find((t) => /^en\b/i.test(t.language)) || ok[0] || null;
  }

  // YouTube / B 站：在字幕列表里选原文字幕。langs 形如 ['en', 'en:auto', 'ja']（:auto = 自动生成）
  // 说话的语言 = 自动字幕的语言（YouTube 只给原声生成自动字幕）；有这种语言的人工字幕用人工的，没有就用自动的
  function pickLang(langs, target, manualOnly, def) {
    const base = (l) => l.replace(/:auto$/, '');
    const notTarget = langs.filter((l) => !XLS.isTargetLang(base(l), '', target));
    const asr = langs.find((l) => l.endsWith(':auto'));
    if (asr && XLS.isTargetLang(base(asr), '', target)) return null; // 本身说的就是目标语言
    if (asr) {
      const spoken = base(asr).split('-')[0];
      const manual = notTarget.find((l) => !l.endsWith(':auto') && base(l).split('-')[0] === spoken);
      if (manual) return manual;
      return manualOnly ? null : asr;
    }
    const manual = notTarget.filter((l) => !l.endsWith(':auto'));
    if (def && manual.includes(def)) return def;
    return manual.find((l) => /^en\b/.test(l)) || manual[0] || null;
  }

  class CaptionSource {
    // 这个视频有能用的原文字幕：返回 CaptionSource，没有返回 null
    static async detect(session) {
      const st = session.settings, v = session.video, key = session.info.key || '';
      if (st.ownSubs === 'off') return null;
      const manualOnly = st.ownSubs === 'manual';
      if (/^(yt|bili):/.test(key)) {
        const r = await XLS.bg('page.captions').catch(() => null);
        const id = key.startsWith('yt:') ? 'yt:' + (r && r.id) : 'bili:' + String(r && r.id || '').replace(':', '?p=');
        if (!r || !r.langs || id !== key) return null;
        const lang = pickLang(r.langs, st.targetLang, manualOnly, r.def);
        if (!lang) return null;
        const src = new CaptionSource(session, { kind: 'page', lang, auto: lang.endsWith(':auto') });
        return (await src.load()) ? src : null;
      }
      const t = pickTextTrack(v, st.targetLang, manualOnly);
      if (!t) return null;
      const src = new CaptionSource(session, { kind: 'track', track: t, lang: t.language || '', auto: /auto/i.test(t.label || '') });
      return (await src.load()) ? src : null;
    }

    constructor(session, src) {
      this.s = session;
      this.v = session.video;
      this.src = src;
      this.lang = src.lang.replace(/:auto$/, '');
      this.cjk = /^(zh|ja)\b/i.test(this.lang);
      this.words = [];
      this.nCues = -1;
      this.complete = src.kind === 'page'; // 整条字幕一次拿到；网页字幕轨是边播边加载的
      this.busy = false;
      this.fails = 0;
      this.usable = true;
      this.err = '';
      this.status = 'idle';
      this.nat = null;
      this.retryAt = 0;
    }

    // 显示给用户的字幕名，例如"英文自动"
    get label() {
      const names = { en: T('英文', 'English'), ja: T('日文', 'Japanese'), ko: T('韩文', 'Korean'), es: T('西班牙文', 'Spanish'), fr: T('法文', 'French'), de: T('德文', 'German'), ru: T('俄文', 'Russian'), zh: T('中文', 'Chinese'), pt: T('葡萄牙文', 'Portuguese'), it: T('意大利文', 'Italian'), ar: T('阿拉伯文', 'Arabic'), hi: T('印地文', 'Hindi') };
      return (names[this.lang.split('-')[0].toLowerCase()] || this.lang || T('原文', 'original')) + (this.src.auto ? T('（自动生成）', ' (auto-generated)') : '');
    }

    async load() {
      if (this.src.kind === 'page') {
        const r = await XLS.bg('page.ccData', { lang: this.src.lang }).catch((e) => ({ error: e.message }));
        if (!r || r.error || !r.cues || !r.cues.length) { XLS.log('cc load failed', r && r.error); return false; }
        this.setCues(r.cues);
        return this.words.length > 0;
      }
      const t = this.src.track;
      if (t.mode === 'disabled') { t.mode = 'hidden'; this.enabled = true; }
      for (let i = 0; i < 12 && !(t.cues && t.cues.length); i++) await new Promise((r) => setTimeout(r, 250));
      if (!(t.cues && t.cues.length)) { if (this.enabled) t.mode = 'disabled'; return false; }
      this.pollTrack(true);
      return true;
    }

    setCues(cues) {
      const words = [];
      for (const c of tidy(cues)) for (const w of cueWords(c)) words.push(w);
      words.sort((a, b) => a.s - b.s);
      // 一个词不会说到下一个词开始以后（几条字幕时间重叠时）
      for (let i = 0; i + 1 < words.length; i++) if (words[i].e > words[i + 1].s) words[i].e = Math.max(words[i].s + 0.05, words[i + 1].s);
      this.words = words;
    }

    pollTrack(force) {
      const t = this.src.track;
      const n = t.cues ? t.cues.length : 0;
      if (force || n !== this.nCues) {
        this.nCues = n;
        this.grewAt = performance.now();
        this.setCues([...(t.cues || [])].map((c) => ({ s: c.startTime, e: c.endTime, t: c.text })));
      }
      // 字幕轨是边播边加载的，不知道后面还有没有：已经播过了最后一句、离结尾不远、而且 5 秒没再加新字幕，才当作加载完了
      const d = this.v.duration, last = this.words[this.words.length - 1];
      if (!this.complete && isFinite(d) && last && last.e > d - 15 && this.v.currentTime > last.e && performance.now() - this.grewAt > 5000) this.complete = true;
    }

    // 网站自己显示的原文字幕先藏起来（不然和插件的原文叠在一起）；停下时恢复
    hideNative() { if (!this.nat) this.nat = XLS.hideNativeCaps(this.s, this.v); }
    restoreNative() {
      if (this.nat) { this.nat.restore(); this.nat = null; }
      if (this.enabled && this.src.track) { try { this.src.track.mode = 'disabled'; } catch (e) {} }
    }

    start() { this.hideNative(); }
    stop() { this.gen = (this.gen || 0) + 1; this.restoreNative(); }

    // 从 p 往后第一个还没翻译的时间点
    nextGap(p) {
      for (const [a, b] of this.s.cache.covered) if (p >= a - 0.3 && p <= b) return { q: b, fromCovered: true };
      return { q: p, fromCovered: false };
    }

    tick() {
      if (!this.usable || this.s.stopped) return;
      if (this.src.kind === 'track') {
        this.pollTrack(false);
        // 网站可能又把自己的字幕打开了
        if (this.nat) this.nat.reHide();
      }
      if (this.busy || performance.now() < this.retryAt) return;
      const p = this.v.currentTime;
      const { q: q0, fromCovered } = this.nextGap(p);
      if (q0 - p > C.AHEAD) { this.status = 'ahead'; return; }
      const W = this.words;
      // 起点：接着已翻译的往后做；拖到没翻过的中间时，往回找到这句话的开头（最多 8 秒）
      let i0 = W.findIndex((w) => w.s >= q0 - (fromCovered ? 0.01 : 0));
      if (!fromCovered && i0 > 0) {
        let k = i0;
        const covEnd = Math.max(-Infinity, ...this.s.cache.covered.filter(([, b]) => b <= q0 + 0.01).map(([, b]) => b));
        while (k > 0 && q0 - W[k - 1].s < C.BACK && W[k - 1].s > covEnd && !SENT_END.test(W[k - 1].t) && W[k].s - W[k - 1].e < 0.8) k--;
        i0 = k;
      }
      if (i0 < 0) {
        // 后面没有字幕了：字幕完整就把剩下的记为已翻译（没有台词的部分）；还在加载就等
        if (this.complete) {
          const d = isFinite(this.v.duration) ? this.v.duration : q0 + 1;
          if (d > q0 + 0.5) this.s.addCues([], [q0, d]);
          this.status = 'done';
        } else this.status = 'waiting';
        return;
      }
      const first = !this.s.cache.covered.length || !fromCovered;
      const from = Math.min(q0, W[i0].s);
      const target = from + (first ? C.FIRST : C.BATCH);
      let i1 = i0;
      while (i1 + 1 < W.length && W[i1 + 1].s <= target) i1++;
      const more = i1 + 1 < W.length;
      if (more || !this.complete) {
        // 后面还有：切在句号或停顿处（后 40% 里找），不切断一句话
        let best = -1, bestScore = -1;
        for (let k = i1; k >= i0 && W[k].s >= from + (target - from) * 0.6; k--) {
          const next = W[k + 1];
          const gap = next ? next.s - W[k].e : 0;
          const score = (SENT_END.test(W[k].t) ? 2 : 0) + Math.min(gap, 1.5);
          if (next && score > bestScore) { best = k; bestScore = score; }
        }
        if (best >= 0) i1 = best;
        else if (!more) {
          // 字幕还在加载、也没找到好的切点：离播放位置还远就先等等
          if (q0 - p > 6 && W[i1].s - from < 8) { this.status = 'waiting'; return; }
        }
      }
      const words = W.slice(i0, i1 + 1);
      const nextW = W[i1 + 1];
      const end = nextW ? Math.max(words[words.length - 1].e, nextW.s - 0.05) : Math.max(words[words.length - 1].e, this.complete && isFinite(this.v.duration) ? this.v.duration : 0);
      this._run(words, [from, end]);
    }

    async _run(words, range) {
      const gen = this.gen = (this.gen || 0) + 1;
      this.busy = true;
      this.status = 'working';
      const st = this.s.settings;
      const langName = (XLS.LANGS.find((l) => l.id === st.targetLang) || XLS.LANGS[0]).name;
      // 前文：已经翻好的最后几句，翻译时参考（人名、语气保持一致）
      const tgt = this.s._tgtById();
      const context = this.s.cache.src.filter((c) => c.e <= range[0] + 0.1 && tgt.get(c.id)).slice(-4).map((c) => ({ t: c.t, tr: tgt.get(c.id).t }));
      try {
        const r = await XLS.bgLocal('cc.translate', { words, src: this.lang, langName, context, cjk: this.cjk, auto: !!this.src.auto, noTl: st.subtitleMode === 'source' }, (m) => this.s.ui.message(m, 2500));
        if (gen !== this.gen || this.s.stopped) return;
        const cues = [];
        for (const x of r.sents || []) {
          const id = 'cc:' + Math.round(x.s * 1000);
          cues.push({ kind: 'src', cue: { id, s: +x.s.toFixed(2), e: +x.e.toFixed(2), t: x.t, ...(x.w && x.w.length > 1 ? { w: x.w.map(([i, s]) => [i, +s.toFixed(2)]) } : {}) } });
          if (x.tr) cues.push({ kind: 'tgt', cue: { id, s: +x.s.toFixed(2), e: +x.e.toFixed(2), t: x.tr } });
        }
        this.s.addCues(cues, range);
        // 接力换了一家（前面的额度用完或出错）：提示一下，同一家不重复提示
        if (r.via && r.via !== this.via) {
          const short = globalThis.XLSRoute?.cand('text', r.cid)?.short || r.via;
          if (r.switched) this.s.ui.message(T(`${r.why} 用不了，文字翻译已换成 ${short}`, `${r.why} failed; text translation switched to ${short}`), 3500);
          this.via = r.via; this.s._tlVia = short; this.s._showModel?.();
        }
        XLS.bg('usage.add', { provider: 'cc', sec: Math.max(1, Math.round(range[1] - range[0])) }).catch(() => {});
        this.fails = 0;
        this.status = 'idle';
      } catch (e) {
        if (gen !== this.gen || this.s.stopped) return;
        this.fails++;
        this.err = e.message || String(e);
        XLS.log('cc translate failed', this.err);
        if (this.fails >= 2 || /Key|地址|填全|address|https/i.test(this.err)) { this.usable = false; this.status = 'error'; }
        else this.retryAt = performance.now() + 4000;
      } finally {
        if (gen === this.gen) this.busy = false;
      }
    }
  }

  XLS.CaptionSource = CaptionSource;
  XLS.captionsUtil = { cueWords, tidy, pickLang }; // 测试用
})();
