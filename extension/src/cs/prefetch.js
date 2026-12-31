// 预读（回放视频专用）：趁播放器已经把后面几十秒缓冲好了，提前把那段声音转写、翻译好，存进缓存。
// 播到哪句就按时间显示哪句：上下两行同时出现、和说话人同步，也不会和别的视频的声音混在一起（只读这个播放器自己的数据）。
// - 声音来自 src/page/mse-tap.js（在网页自己的环境里复制播放器的音频数据）
// - 一段一段地做：第一段 8 秒（尽快出字幕），之后每段约 28 秒，切在没声音的地方；相邻两段重叠 2.5 秒，用来对齐说话人
// - 翻过的时间段记进"已翻译区间"，再看、拖回去都不会再花钱
(() => {
  const XLS = globalThis.XLS;
  const TAG = '__xls_tap__';
  const SR = 16000;
  const C = { FIRST: 8, CHUNK: 28, OVERLAP: 2.5, AHEAD: 150, QUIET_WIN: 5, STALL_SEC: 12 };

  // ---- 向网页里的 mse-tap 要音频 ----
  const waiting = new Map();
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (e.source !== window || !d || d[TAG] !== 'res') return;
    const f = waiting.get(d.id);
    if (f) { waiting.delete(d.id); f(d); }
  });
  function tapGet(video, from, maxDur) {
    return new Promise((resolve) => {
      const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
      waiting.set(id, resolve);
      window.postMessage({ [TAG]: 'req', id, src: video.currentSrc || video.src || '', from, maxDur }, '*');
      setTimeout(() => { if (waiting.delete(id)) resolve({ ok: false, why: 'timeout' }); }, 3000);
    });
  }

  // ---- 解码成 16kHz 单声道（数据从一段的开头起，解出来的第一个采样就是这段开头的时间 r.a）----
  async function decode(r) {
    const ctx = new OfflineAudioContext(1, 1, SR);
    const ab = await ctx.decodeAudioData(r.data.buffer.slice(r.data.byteOffset, r.data.byteOffset + r.data.byteLength));
    const n = ab.length, ch = ab.numberOfChannels;
    let pcm = ab.getChannelData(0);
    if (ch > 1) {
      const m = new Float32Array(n);
      for (let c = 0; c < ch; c++) { const d = ab.getChannelData(c); for (let i = 0; i < n; i++) m[i] += d[i] / ch; }
      pcm = m;
    }
    return { pcm, t0: r.a };
  }

  // 在 [a, b] 秒里找最安静的 50 毫秒，切在那里（不切断话）；同样安静时取靠后的
  function quietest(pcm, t0, a, b) {
    const F = SR / 20;
    let best = b, bestE = Infinity;
    for (let t = Math.max(a, t0); t + 0.05 <= b; t += 0.05) {
      const i = Math.round((t - t0) * SR);
      let e = 0;
      for (let k = i; k < i + F && k < pcm.length; k++) e += pcm[k] * pcm[k];
      if (e <= bestE * 1.05) { if (e < bestE) bestE = e; best = t + 0.025; }
    }
    return best;
  }

  function wavB64(pcm) {
    const n = pcm.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, SR, true);
    v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const x = Math.max(-1, Math.min(1, pcm[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
    const u = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  }

  const SPK = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  class Prefetcher {
    constructor(session) {
      this.s = session;
      this.v = session.video;
      this.busy = false;
      this.gen = 0;
      this.status = 'idle';   // idle | working | waiting | ahead | done | unsupported | error
      this.err = '';
      this.prevCut = null;    // 上一段切在哪（连续时下一段从这里接着做）
      this.prevCues = [];     // 上一段的句子（对齐说话人用）
      this.ctx = [];          // 最近翻过的几句（给翻译当上下文）
      this.spkN = 0;
      this.fails = 0;
      this.retryAt = 0;
      this.uncoveredSince = 0;
      this.langName = (XLS.LANGS.find((l) => l.id === session.settings.targetLang) || XLS.LANGS[0]).name;
    }
    get usable() { return this.status !== 'unsupported' && this.status !== 'error'; }

    // 拖动进度条：正在做的那段作废（结果来了也不要）
    reset() { this.gen++; this.prevCut = null; this.prevCues = []; this.ctx = []; this.uncoveredSince = 0; this.retryAt = 0; }

    // 播放位置往后第一个还没翻译的时间点，和这个空档到哪结束（下一段已翻译的开头，或视频结尾）
    _gap(t) {
      let p = t;
      const cov = this.s.cache.covered;
      for (const [a, b] of cov) if (p >= a - 0.3 && p < b) p = b;
      let end = isFinite(this.v.duration) ? this.v.duration : Infinity;
      for (const [a] of cov) if (a > p + 0.05 && a < end) end = a;
      return { p, end };
    }

    tick(now = performance.now()) {
      if (!this.usable || this.s.stopped) return;
      const v = this.v, t = v.currentTime;
      const { p, end } = this._gap(t);
      // 播放位置一直没被翻到（拿不到数据）：放弃预读，改用实时
      const playing = !v.paused && !v.ended;
      if (playing && p - t < 0.3 && end - p > 0.5) {
        if (!this.uncoveredSince) this.uncoveredSince = now;
        else if (now - this.uncoveredSince > C.STALL_SEC * 1000 && this.status === 'waiting') return this._give('unsupported', T('拿不到这个视频后面的声音', 'can’t get the audio further ahead in this video'));
      } else this.uncoveredSince = 0;
      if (this.busy || now < this.retryAt) return;
      if (end - p < 0.4) { this.status = 'done'; return; }
      if (p > t + C.AHEAD) { this.status = 'ahead'; return; }
      // 很小的缝（两段已翻译区间中间不到 0.8 秒）：没有话，直接算翻过了，不花钱
      if (end - p < 0.8 && isFinite(end)) { this.s.addCues([], [p, end]); return; }
      const cont = this.prevCut != null && Math.abs(p - this.prevCut) < 0.6;
      if (!cont) this.prevCut = null;
      // 前面紧挨着已经翻好的话（这一次翻的，或以前翻过、拖动后接上的）：多取一小段重叠，靠重叠里的声音认出是不是同一个人；
      // 翻译也把前面几句当上下文
      const before = this.s.cache.src.filter((c) => c.s < p + 0.05);
      this.prevCues = before.filter((c) => c.spk && c.e > p - C.OVERLAP - 0.5).map((c) => ({ s: c.s, e: c.e, spk: c.spk }));
      if (!cont) {
        const tg = this.s._tgtById();
        this.ctx = before.slice(-4).map((c) => ({ t: c.t, tr: tg.get(c.id)?.t || '' })).filter((x) => x.tr);
      }
      this._run(p, end, cont, p - t, this.prevCues.length > 0);
    }

    _give(status, why) {
      this.status = status;
      this.err = why;
      XLS.log('prefetch', status, why);
    }
    _wait(ms) { this.status = 'waiting'; this.retryAt = performance.now() + ms; }

    async _run(p, gapEnd, cont, lead, link = cont) {
      const gen = this.gen;
      this.busy = true; // 拖动时不放开：在途的那笔做完（结果丢掉）才开始新的，免得同一段同时付两次钱
      try {
        const v = this.v;
        const want = cont ? C.CHUNK : C.FIRST;
        const from = cont || link ? Math.max(0, p - C.OVERLAP) : p;
        const r = await tapGet(v, from, (p - from) + want + C.QUIET_WIN);
        if (gen !== this.gen) return;
        if (!r.ok) {
          if (r.why === 'nosrc' || r.why === 'timeout' || r.why === 'noparse' || r.why === 'bad') {
            return this._give('unsupported', r.why === 'noparse' ? T('认不出这个视频的音频格式', 'unknown audio format') : /^blob:/.test(v.currentSrc) ? T('刷新页面后才能提前翻译这个视频', 'refresh the page to translate this video ahead of time') : T('这个视频不是分段缓冲的，不能提前翻译', 'this video isn’t buffered in pieces, so it can’t be translated ahead of time'));
          }
          return this._wait(600); // 还没缓冲到（刚拖动过）
        }
        // 网页给的数据要核对（网页可以伪造）
        if (!(r.data instanceof Uint8Array) || r.data.byteLength > 16 * 1024 * 1024 || !isFinite(r.a) || r.a > from + 0.1 || from - r.a > 31) return this._wait(1000);
        const limit = Math.min(gapEnd, p + want + C.QUIET_WIN);
        const atEnd = isFinite(gapEnd) && limit >= gapEnd - 0.05;
        const haveEst = r.b != null ? r.b : r.a;
        let need = Math.min(want, gapEnd - p - 0.2);
        if (lead < 6) need = Math.min(need, Math.max(2, haveEst - p)); // 马上就要播到了：有多少先做多少
        if (haveEst - p < need) return this._wait(700);
        this.status = 'working';
        const { pcm, t0 } = await decode(r);
        if (gen !== this.gen) return;
        const have = t0 + pcm.length / SR;
        if (r.known && Math.abs(have - r.b) > 0.6) { this.bad = (this.bad || 0) + 1; if (this.bad >= 3) return this._give('unsupported', T('缓冲的音频不连续', 'the buffered audio has gaps')); return this._wait(1500); }
        const end = Math.min(limit, have);
        if (end - p < Math.min(1, gapEnd - p - 0.05)) return this._wait(700); // 没有新东西可做：不花钱
        const cut = atEnd && end >= gapEnd - 0.05 ? gapEnd : end - p < want ? end : quietest(pcm, t0, p + want, end);
        const i0 = Math.max(0, Math.round((from - t0) * SR)), i1 = Math.min(pcm.length, Math.round((cut - t0) * SR));
        const wavStart = t0 + i0 / SR;
        if (i1 - i0 < SR * 0.5 || cut - p < 0.3) return this._wait(700);
        const res = await XLS.bgLocal('la.process', { wav: wavB64(pcm.subarray(i0, i1)), langName: this.langName, context: this.ctx.slice(-4), keepFrom: Math.max(0, p - wavStart), sid: this.s.info?.key || '' }, (m) => this.s.ui.message(m, 2500));
        if (gen !== this.gen || this.s.stopped) return;
        this._accept(res, wavStart, p, cut);
        if (res.cid) { const v = globalThis.XLSRoute?.cand('text', res.cid)?.short; if (v && v !== this.s._tlVia) { this.s._tlVia = v; this.s._showModel(); } }
        if (!!this.local !== (res.asr === 'local')) { this.local = res.asr === 'local'; this.s._showModel(); }
        this.prevCut = cut;
        this.fails = 0;
        this.bad = 0;
        this.status = 'ok';
        if (!this.local) XLS.bg('usage.add', { provider: 'gemini-la', sec: Math.round(cut - wavStart) }).catch(() => {});
      } catch (e) {
        if (gen !== this.gen) return;
        this.fails++;
        const msg = e.message || String(e);
        XLS.log('prefetch error', msg);
        if (/API key|API_KEY|permission|PERMISSION|预读要用|401|403/i.test(msg) || this.fails >= 3) return this._give('error', msg);
        this.retryAt = performance.now() + (/429|quota|RESOURCE_EXHAUSTED|rate/i.test(msg) ? 8000 : 2000) * this.fails;
      } finally {
        this.busy = false;
      }
    }

    // 收到一段的结果（后台已经把和上一段重叠部分的词去掉了，只留下用来对齐说话人的时间）
    _accept(res, wavStart, p, cut) {
      const sents = (res.sents || []).map((x) => ({ ...x, s: wavStart + x.s, e: wavStart + x.e }));
      const ovl = (res.ovl || []).map((w) => ({ ...w, s: wavStart + w.s, e: wavStart + w.e }));
      // 说话人：每段的编号各自从 0 开始，用重叠部分的词和上一段的句子按时间对上号
      const vote = new Map();
      for (const w of ovl) {
        let best = null, bo = 0;
        for (const q of this.prevCues) { const o = Math.min(q.e, w.e) - Math.max(q.s, w.s); if (o > bo) { bo = o; best = q; } }
        if (best) { const m = vote.get(w.spk) || new Map(); m.set(best.spk, (m.get(best.spk) || 0) + bo); vote.set(w.spk, m); }
      }
      const map = new Map();
      for (const [k, m] of vote) map.set(k, [...m.entries()].sort((a, b) => b[1] - a[1])[0][0]);
      const used = new Set(map.values());
      const lastSpk = this.prevCues.length ? this.prevCues[this.prevCues.length - 1].spk : null;
      // 新的人用视频里还没用过的字母（以前翻过的部分可能已经有 A、B 了，别和他们混成一个人）
      const taken = new Set(this.s.cache.src.map((c) => c.spk).filter(Boolean));
      const fresh = () => {
        for (const ch of SPK) if (!taken.has(ch) && !used.has(ch)) { taken.add(ch); return ch; }
        return SPK[this.spkN++ % SPK.length];
      };
      for (const x of sents) {
        if (!map.has(x.spk)) {
          // 没有证据（重叠部分没人说话）：接着上一段最后说话的人；那个人已经对上别的编号了才算新的人
          if (lastSpk && !used.has(lastSpk)) map.set(x.spk, lastSpk);
          else map.set(x.spk, fresh());
          used.add(map.get(x.spk));
        }
        x.spk = map.get(x.spk);
      }
      const cues = [];
      for (const x of sents) {
        const s = Math.max(p, x.s), e = Math.max(s + 0.6, Math.min(x.e, cut + 0.3));
        const id = 'la:' + Math.round(s * 100);
        const base = { id, s: +s.toFixed(2), e: +e.toFixed(2) };
        if (x.spk) base.spk = x.spk;
        const src = { ...base, t: x.t };
        // 每个词什么时候说（绝对时间）：长句分块时上下两行跟着真实说话进度一起换
        if (Array.isArray(x.w) && x.w.length > 1) src.w = x.w.map(([c, ws]) => [c, +(wavStart + ws).toFixed(2)]);
        cues.push({ kind: 'src', cue: src });
        if (x.tr) { cues.push({ kind: 'tgt', cue: { ...base, t: x.tr } }); this.ctx.push({ t: x.t, tr: x.tr }); }
      }
      if (this.ctx.length > 12) this.ctx.splice(0, this.ctx.length - 12);
      this.prevCues = sents.map((x) => ({ s: x.s, e: x.e, spk: x.spk }));
      this.s.addCues(cues, [p, cut]);
    }
  }

  XLS.Prefetcher = Prefetcher;
  // 「同」复刻说话人声音时也要取一段原声：从播放器缓冲里取 [from, from+maxDur] 的声音，解码成 16kHz 单声道
  XLS.tapAudio = async (video, from, maxDur) => {
    const r = await tapGet(video, Math.max(0, from), maxDur);
    if (!r.ok) return { err: r.why || 'nodata' };
    if (!(r.data instanceof Uint8Array) || r.data.byteLength > 16 * 1024 * 1024 || !isFinite(r.a) || r.a > from + 0.1 || from - r.a > 31) return { err: 'bad' };
    return decode(r);
  };
  XLS.wavB64 = wavB64;
  XLS.TAP_SR = SR;
  XLS.PREFETCH = C;
})();
