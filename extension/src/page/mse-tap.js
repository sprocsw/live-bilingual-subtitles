// 在网页自己的环境里运行（world: MAIN，页面一开始就装上）：
// 播放器用 MediaSource 往 <video> 里塞音视频数据时，把"音频"那一路悄悄复制一份留着。
// 回放视频时，插件就能拿到播放位置前面已经缓冲好的声音，提前转写、翻译（预读），字幕和说话完全同步。
//
// 播放器每次 append 的不一定是完整的一段（YouTube 把音频流切成任意大小的小块塞进去），所以：
// - 每个音轨按 append 的顺序把字节原样存下来（一条连续的字节流）；
// - 在字节流里找每一段的开头和它自己带的时间：WebM 的 Cluster（带 Timecode）、MP4 的 moof（带 tfdt）；
// - 要某个时间点的声音时，从时间不晚于它的那一段开头起，按顺序取连续的字节，前面接上初始化段，就能单独解码。
// 只复制音频（混在一起的音视频流也复制，但有上限）；最多留 MAX_BYTES，超了丢最早的；不改变播放器的任何行为。
(() => {
  if (window.__xlsTap) return;
  window.__xlsTap = true;
  const TAG = '__xls_tap__';
  const MAX_BYTES = 48 * 1024 * 1024;   // 这个页面最多存多少
  const MAX_RESP = 16 * 1024 * 1024;    // 一次最多给多少
  const AUDIO_RE = /^audio\/|mp4a|opus|vorbis|flac|ac-3|ec-3/i;

  const sources = new Map(); // MediaSource → { url, bufs: [Track] }
  let totalBytes = 0, seq = 0;

  // ---------- 小工具 ----------
  const u8of = (d) => (d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)));
  const vlen = (b) => { for (let i = 0; i < 8; i++) if (b & (0x80 >> i)) return i + 1; return 0; };
  const vval = (u, p, n) => { let v = u[p] & (0xff >> n); for (let i = 1; i < n; i++) v = v * 256 + u[p + i]; return v; };
  const uint = (u, p, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + u[p + i]; return v; };
  const type4 = (u, p) => String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3]);
  const isEBML = (u, p = 0) => u[p] === 0x1a && u[p + 1] === 0x45 && u[p + 2] === 0xdf && u[p + 3] === 0xa3;
  const isCluster = (u, p) => u[p] === 0x1f && u[p + 1] === 0x43 && u[p + 2] === 0xb6 && u[p + 3] === 0x75;

  // MP4：遍历 [p, end) 里的 box
  function* boxes(u, p, end) {
    while (p + 8 <= end) {
      let size = uint(u, p, 4), hdr = 8;
      if (size === 1) { size = uint(u, p + 8, 8); hdr = 16; } else if (size === 0) size = end - p;
      if (size < hdr || p + size > end) return;
      yield { type: type4(u, p + 4), p, end: p + size, body: p + hdr };
      p += size;
    }
  }
  // MP4 初始化段：音轨的 track_ID 和 timescale
  function mp4Init(u) {
    const moov = [...boxes(u, 0, u.length)].find((b) => b.type === 'moov');
    if (!moov) return null;
    let first = null;
    for (const trak of boxes(u, moov.body, moov.end)) {
      if (trak.type !== 'trak') continue;
      let id = 0, scale = 0, kind = '';
      for (const b of boxes(u, trak.body, trak.end)) {
        if (b.type === 'tkhd') id = uint(u, b.body + (u[b.body] === 1 ? 20 : 12), 4);
        if (b.type === 'mdia') {
          for (const c of boxes(u, b.body, b.end)) {
            if (c.type === 'mdhd') scale = uint(u, c.body + (u[c.body] === 1 ? 20 : 12), 4);
            if (c.type === 'hdlr') kind = type4(u, c.body + 8);
          }
        }
      }
      const t = { id, scale, kind };
      if (!first) first = t;
      if (kind === 'soun') return t;
    }
    return first;
  }
  // WebM 初始化段：TimecodeScale（默认 1 毫秒）
  function webmScale(u) {
    for (let i = 0; i + 4 < u.length; i++) {
      if (u[i] === 0x2a && u[i + 1] === 0xd7 && u[i + 2] === 0xb1) {
        const n = vlen(u[i + 3]), sz = vval(u, i + 3, n);
        if (sz >= 1 && sz <= 8) return uint(u, i + 3 + n, sz) / 1e9;
      }
    }
    return 1e-3;
  }
  // 初始化段在哪结束（后面接着媒体数据时）
  function initEnd(u) {
    if (isEBML(u)) { for (let i = 4; i + 4 <= u.length; i++) if (isCluster(u, i)) return i; return u.length; }
    for (const b of boxes(u, 0, u.length)) if (b.type === 'moof' || b.type === 'styp' || b.type === 'sidx' || b.type === 'emsg') return b.p;
    return u.length;
  }
  const looksInit = (u) => isEBML(u) || (u.length > 8 && /^(ftyp|moov)$/.test(type4(u, 4)));

  // ---------- 一个音轨 ----------
  class Track {
    constructor(sb, mime) {
      this.sb = sb; this.mime = mime; this.audioOnly = /^audio\//i.test(mime);
      this.pieces = [];   // { u8, n }
      this.marks = [];    // { t, piece, off, init } —— 一段的开头在哪个块的哪个位置、媒体时间多少
      this.init = null;   // { u8, webm, scale, track }
      this.tail = null;   // 上一块末尾的几十个字节（段头可能跨块）
    }
    setInit(u) {
      const webm = isEBML(u);
      this.init = { u8: u, webm, scale: webm ? webmScale(u) : 0, track: webm ? null : mp4Init(u) };
      this.tail = null;
    }
    add(u) {
      if (looksInit(u)) {
        const e = initEnd(u);
        this.setInit(u.slice(0, e));
        if (e >= u.length) return;
        u = u.slice(e);
      }
      if (!this.init) return; // 没见过初始化段（插件装上之前就开始播了）：这些数据用不上
      const piece = { u8: u, n: ++seq };
      this.pieces.push(piece);
      totalBytes += u.length;
      let tso = 0;
      try { tso = this.sb.timestampOffset || 0; } catch (e) {}
      this.scan(piece, tso);
    }
    // 在 (上一块末尾 + 这一块) 里找段头
    scan(piece, tso) {
      const T = this.tail, K = T ? T.u8.length : 0;
      const u = piece.u8;
      const at = (i) => (i < K ? T.u8[i] : u[i - K]);
      const len = K + u.length;
      const view = K ? (() => { const c = new Uint8Array(len); c.set(T.u8, 0); c.set(u, K); return c; })() : u;
      const where = (i) => (i < K ? { piece: T.piece, off: T.off + i } : { piece, off: i - K });
      const I = this.init;
      if (I.webm) {
        for (let i = 0; i + 6 < len; i++) {
          if (!(at(i) === 0x1f && at(i + 1) === 0x43 && at(i + 2) === 0xb6 && at(i + 3) === 0x75)) continue;
          if (i + 4 >= len) break;
          const sl = vlen(view[i + 4]);
          const j = i + 4 + sl;
          if (!sl || j + 2 >= len || view[j] !== 0xe7) continue;
          const tl = vlen(view[j + 1]);
          if (!tl || j + 1 + tl >= len) continue;
          const ts = vval(view, j + 1, tl);
          if (ts < 1 || ts > 8 || j + 1 + tl + ts > len) continue;
          const t = uint(view, j + 1 + tl, ts) * I.scale;
          if (!(t >= 0) || !isFinite(t)) continue;
          if (i < K && this.marks.some((m) => m.piece === T.piece && m.off === T.off + i)) continue;
          this.marks.push({ t: t + tso, ...where(i), init: I, brk: this._brk() });
        }
      } else if (I.track) {
        for (let i = 0; i + 8 < len; i++) {
          if (!(view[i + 4] === 0x6d && view[i + 5] === 0x6f && view[i + 6] === 0x6f && view[i + 7] === 0x66)) continue; // 'moof'
          const size = uint(view, i, 4);
          if (size < 16 || i + size > len) continue;
          let t = null;
          for (const tr of boxes(view, i + 8, i + size)) {
            if (tr.type !== 'traf') continue;
            let id = 0, dt = null;
            for (const b of boxes(view, tr.body, tr.end)) {
              if (b.type === 'tfhd') id = uint(view, b.body + 4, 4);
              if (b.type === 'tfdt') dt = view[b.body] === 1 ? uint(view, b.body + 4, 8) : uint(view, b.body + 4, 4);
            }
            if (dt != null && (!I.track.id || id === I.track.id)) { t = dt / (I.track.scale || 1); break; }
          }
          if (t == null || !isFinite(t)) continue;
          if (i < K && this.marks.some((m) => m.piece === T.piece && m.off === T.off + i)) continue;
          this.marks.push({ t: t + tso, ...where(i), init: I, brk: this._brk() });
        }
      }
      const keep = Math.min(48, len);
      const tailStart = len - keep;
      const w = where(tailStart);
      this.tail = { u8: view.slice(tailStart), piece: w.piece, off: w.off };
    }
    // 播放器中途放弃了一段（abort）：前后的字节不连续，下一段开头作为新的起点
    _brk() { const b = !!this.broken; this.broken = false; return b; }
    dropOldest() {
      const p = this.pieces.shift();
      if (!p) return 0;
      this.marks = this.marks.filter((m) => m.piece !== p);
      if (this.tail && this.tail.piece === p) this.tail = null;
      return p.u8.length;
    }
  }

  function evict() {
    // 已经关掉的播放器（YouTube 换视频时）整个丢掉
    for (const [ms, s] of sources) {
      let closed = false;
      try { closed = ms.readyState === 'closed' && !(s.url && document.querySelector('video[src="' + CSS.escape(s.url) + '"]')); } catch (e) {}
      if (closed) { for (const b of s.bufs) for (const p of b.pieces) totalBytes -= p.u8.length; sources.delete(ms); }
    }
    while (totalBytes > MAX_BYTES) {
      let oldest = null;
      for (const s of sources.values()) for (const b of s.bufs) if (b.pieces.length && (!oldest || b.pieces[0].n < oldest.pieces[0].n)) oldest = b;
      if (!oldest) break;
      totalBytes -= oldest.dropOldest();
    }
  }

  // ---------- 钩子 ----------
  function patch(MS) {
    if (!MS || !MS.prototype || MS.prototype.__xlsPatched) return;
    MS.prototype.__xlsPatched = true;
    const add = MS.prototype.addSourceBuffer;
    MS.prototype.addSourceBuffer = function (mime) {
      const sb = add.apply(this, arguments);
      try {
        if (AUDIO_RE.test(String(mime))) {
          let s = sources.get(this);
          if (!s) { s = { url: null, bufs: [] }; sources.set(this, s); }
          const tr = new Track(sb, String(mime));
          s.bufs.push(tr);
          Object.defineProperty(sb, '__xls', { value: tr });
        }
      } catch (e) {}
      return sb;
    };
  }
  patch(window.MediaSource);
  patch(window.ManagedMediaSource);

  const createURL = URL.createObjectURL;
  URL.createObjectURL = function (obj) {
    const url = createURL.apply(this, arguments);
    try {
      if (obj && /MediaSource/.test(Object.prototype.toString.call(obj))) {
        let s = sources.get(obj);
        if (!s) { s = { url: null, bufs: [] }; sources.set(obj, s); }
        s.url = url;
      }
    } catch (e) {}
    return url;
  };

  for (const SB of [window.SourceBuffer, window.ManagedSourceBuffer]) {
    if (!SB || SB.prototype.__xlsPatched) continue;
    SB.prototype.__xlsPatched = true;
    const append = SB.prototype.appendBuffer;
    SB.prototype.appendBuffer = function (data) {
      const r = append.apply(this, arguments); // 原生调用出错照常抛给播放器，这时不记录
      const tr = this.__xls;
      if (tr) { try { tr.add(u8of(data)); evict(); } catch (e) {} }
      return r;
    };
    const abort = SB.prototype.abort;
    SB.prototype.abort = function () {
      const r = abort.apply(this, arguments);
      const tr = this.__xls;
      if (tr) { tr.broken = true; tr.tail = null; }
      return r;
    };
  }

  // ---------- 取音频 ----------
  // 请求 { src: video.currentSrc, from, maxDur } → { ok, init, data, a（这段声音的开头时间）, b（已知的结尾时间或缓冲到哪）, why }
  function collect(req) {
    if (!req.src || typeof req.from !== 'number' || !(req.maxDur > 0)) return { ok: false, why: 'bad' };
    let src = null;
    for (const [ms, s] of sources) if (s.url && s.url === req.src) src = { ms, s };
    if (!src) return { ok: false, why: 'nosrc' };
    const tracks = src.s.bufs.filter((b) => b.marks.length);
    const tr = tracks.find((b) => b.audioOnly) || tracks[0];
    if (!tr) return { ok: false, why: src.s.bufs.some((b) => b.pieces.length) ? 'noparse' : 'nodata' };
    const from = req.from;
    // 开头：时间不晚于 from 的段里最晚的那个（同一时间被重复下载过的，取最近的一份）
    let start = -1;
    tr.marks.forEach((m, i) => { if (m.t <= from + 0.05 && from - m.t < 30 && (start < 0 || m.t > tr.marks[start].t - 1e-6)) start = i; });
    if (start < 0) {
      const ts = tr.marks.map((m) => m.t);
      return { ok: false, why: 'notbuffered', range: [Math.min(...ts), Math.max(...ts)] };
    }
    const m0 = tr.marks[start];
    let stop = null;
    for (let i = start + 1; i < tr.marks.length; i++) {
      const m = tr.marks[i], prev = tr.marks[i - 1];
      if (m.init !== m0.init || m.brk || m.t < prev.t - 0.01 || m.t - prev.t > 30) { stop = m; break; } // 换了初始化段、跳转过、中途放弃过：到这为止
      if (m.t >= from + req.maxDur) { stop = m; break; }
    }
    const pi0 = tr.pieces.indexOf(m0.piece);
    const pi1 = stop ? tr.pieces.indexOf(stop.piece) : tr.pieces.length - 1;
    if (pi0 < 0 || pi1 < pi0) return { ok: false, why: 'evicted' };
    const parts = [];
    let size = 0;
    for (let i = pi0; i <= pi1; i++) {
      const u = tr.pieces[i].u8;
      const a = i === pi0 ? m0.off : 0, b = stop && i === pi1 ? stop.off : u.length;
      if (b > a) { parts.push(u.subarray(a, b)); size += b - a; }
      if (size > MAX_RESP) break;
    }
    const data = new Uint8Array(m0.init.u8.length + size);
    data.set(m0.init.u8, 0);
    let o = m0.init.u8.length;
    for (const p of parts) { data.set(p.subarray(0, Math.min(p.length, data.length - o)), o); o += p.length; if (o >= data.length) break; }
    let bufEnd = null;
    try {
      const r = tr.sb.buffered;
      for (let i = 0; i < r.length; i++) if (r.start(i) <= from + 0.5 && r.end(i) > from) bufEnd = r.end(i);
    } catch (e) {}
    let dur = NaN;
    try { dur = src.ms.duration; } catch (e) {}
    return { ok: true, data, a: m0.t, b: stop && stop.t <= from + req.maxDur + 30 ? stop.t : bufEnd, known: !!stop, duration: dur };
  }

  window.addEventListener('message', (e) => {
    const d = e.data;
    if (e.source !== window || !d || d[TAG] !== 'req' || typeof d.id !== 'string') return;
    let res;
    try { res = collect(d); } catch (err) { res = { ok: false, why: 'error:' + err.message }; }
    window.postMessage({ [TAG]: 'res', id: d.id, ...res }, '*', res.ok ? [res.data.buffer] : []);
  });
})();

// YouTube：记下播放器取字幕用的地址（带令牌 pot）。插件翻自带字幕时照着这个地址换个语言再取一次；只记地址，不改请求
(() => {
  if (!/(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname) || window.__xlsTT) return;
  const list = (window.__xlsTT = []);
  const note = (u) => {
    try {
      const s = String(u && u.url || u);
      if (s.includes('/api/timedtext') && s.includes('pot=')) { list.push(s); if (list.length > 20) list.shift(); }
    } catch (e) {}
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, u) { note(u); return open.apply(this, arguments); };
  const f = window.fetch;
  window.fetch = function (u) { note(u); return f.apply(this, arguments); };
})();
