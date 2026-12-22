// 实时字幕怎么上屏：把原文、译文配成"一句原文 + 它的译文"，两行一起换块、一起消失
// （和 Gemini 4 Neon 商量后定的方案，见 README「字幕展示」）
//   - 千问：原文、译文本来就按句子成对（译文带 pair = 原文的编号）
//   - Gemini / OpenAI：两条独立的流，按时间顺序 + 中英文长度比例配对，可以处理"两句原文合成一句译文"和"一句原文译成两句"
//   - 直播时原文跟着说话人走：一句说完最多等译文 WAIT_DEF 毫秒（还在说的长句 1.5 秒后先出已说的部分），
//     等不到就先出原文，下面留着上一句的译文（变暗）。
//   - Gemini 实测译文比说完晚 3～5 秒：原文已经往下走了才到的译文不丢，接在下一行显示（"迟到的译文"），
//     等当前这句自己的译文到了再换掉。回放视频走预读（prefetch.js），没有这个问题。
//   - 一块一块整块切换（不逐词冒），两行按比例一起往后翻；说完了两行一起停 END_HOLD 毫秒再一起淡出
(() => {
  const XLS = globalThis.XLS;

  const C = {
    WAIT_DEF: 1500,      // Gemini / OpenAI：一句说完后最多等译文多久（设置里可改）
    PARTIAL: 300,        //   还没说完的句子：开口后 min(等待, 1 秒) + 这么久，先把已说的部分出了
    LATE_MAX: 7000,      //   迟到的译文最多挂多久
    HOLD_PAIRED: 1500,   // 千问：从这句开始说算起最多等译文多久
    TGT_TIMEOUT: 3000,   // 千问：原文说完这么久还没有译文，先往下走
    DIM_MAX: 5000,       // 变暗的上一句译文最多留多久
    ALIGN_WIN: 8000,     // 译文最多往回配多早说完的原文
    CONT_WAIT: 2000,     // 译文明显比原文短：再等这么久，看有没有后半句
    MIN_CHUNK: 1100,     // 每块最短显示
    MAX_CHUNK: 3200,     // 还有下一块时，每块最长显示
    MIN_CATCHUP: 850,    // 积压时每块最短显示
    CPS_LATIN: 18,       // 阅读速度：拉丁字母 字符/秒
    CPS_CJK: 8.5,        // 阅读速度：中日韩 字/秒
    MAX_QUEUE: 3,        // 最多积压几句，再多就跳过最旧的
    END_HOLD: 3000,      // 说完以后停留
    FADE_OUT: 400,       // 一起淡出
  };

  const END_P = /[.,;:!?…，。！？、；：”’"')）\]]$/;
  const CJK_RE = /[぀-ヿ㐀-鿿豈-﫿가-힯]/g;
  const cjkCount = (t) => (t.match(CJK_RE) || []).length;
  const isCJK = (t) => cjkCount(t) > t.length * 0.3;
  const len = (t) => (t || '').replace(/\s+/g, ' ').trim().length;
  const readMs = (t) => { if (!t) return 0; const c = cjkCount(t); return (c / C.CPS_CJK + (t.length - c) / C.CPS_LATIN) * 1000; };
  const join = (a, b) => (!a ? b : !b ? a : /[぀-ヿ㐀-鿿가-힯，。！？、；：]$/.test(a) || /^[぀-ヿ㐀-鿿가-힯]/.test(b) ? a + b : a + ' ' + b);

  let pairSeq = 0;
  const newPair = (now) => ({
    id: 'p' + (pairSeq++).toString(36), src: '', tgt: '', srcFinal: false, tgtFinal: false,
    srcAt: now, srcLast: now, srcFinalAt: 0, tgtAt: 0, tgtLast: 0, passed: false, ck: { src: {}, tgt: {} },
  });

  class Presenter {
    /** opts.waitSec：新一句原文最多等译文几秒（设置里可调；0 = 原文立刻出） */
    constructor(mode = 'both', opts = {}) { this.mode = mode; this.waitMs = opts.waitSec != null ? opts.waitSec * 1000 : null; this.reset(); }

    reset() {
      this.pairs = [];
      this.bySrc = new Map();
      this.byTgt = new Map();
      this.segText = new Map();
      this.cur = null;
      this.si = -1; this.ti = -1;
      this.stepAt = 0; this.stepDur = 0;
      this.dim = null;       // 上一句的译文（等新译文时变暗显示）{ text, since }
      this.lateT = null;     // 迟到的译文 { p, at }
      this.endAt = 0;
      this.paired = false;
      this.R = null;         // 原文长度 / 译文长度（运行中按配上的句子慢慢校准）
      this.lag = 1800;       // 译文一般比原文说完晚多少毫秒（同上）
    }

    // ---------- 收字幕 ----------
    /** seg: { kind: 'src'|'tgt', id, text, final, pair? } */
    push(seg, now = performance.now()) {
      if (!seg || !seg.text) return;
      if (seg.kind === 'src') {
        let p = this.bySrc.get(seg.id);
        if (!p) { p = newPair(now); this.pairs.push(p); this.bySrc.set(seg.id, p); }
        const old = this.segText.get(seg.id) || '';
        this.segText.set(seg.id, seg.text);
        // 已经结句（可能已和别的句子合并）后又补来一个标点：只把多出来的接上，不覆盖整句
        if (p.srcFinal && old && seg.text.startsWith(old)) p.src += seg.text.slice(old.length);
        else p.src = seg.text;
        p.srcLast = now;
        if (seg.final && !p.srcFinal) { p.srcFinal = true; p.srcFinalAt = now; p.soft = !!seg.soft; }
        this._prune();
        return;
      }
      // 千问：译文直接知道是哪句原文的
      if (seg.pair != null) {
        this.paired = true;
        let p = this.bySrc.get(seg.pair);
        if (!p) { p = newPair(now); p.srcFinal = true; p.srcFinalAt = now; this.pairs.push(p); this.bySrc.set(seg.pair, p); }
        p.tgt = seg.text;
        if (!p.tgtAt) p.tgtAt = now;
        p.tgtLast = now;
        if (seg.final) p.tgtFinal = true;
        this._late(p, now);
        if (p.passed && p !== this.cur && this.mode === 'both') this.lateT = { p, at: now }; // 千问的译文晚到了也接着显示
        this._prune();
        return;
      }
      // Gemini / OpenAI：译文一句说完才配对（配对要看长度）
      if (!seg.final) return;
      const had = this.byTgt.get(seg.id);
      if (had) { // 补来的标点
        const old = this.segText.get(seg.id) || '';
        if (seg.text.startsWith(old)) had.tgt += seg.text.slice(old.length);
        this.segText.set(seg.id, seg.text);
        return;
      }
      this.segText.set(seg.id, seg.text);
      this.byTgt.set(seg.id, this.assign(seg.text, now));
      this._prune();
    }

    // 只留最近 40 句（正在显示和还没显示的不删）；后台标签页里不画画面，也不会越攒越多
    _prune() {
      if (this.pairs.length <= 40) return;
      const keep = new Set(this.pairs.filter((p) => !p.passed || p === this.cur));
      const drop = this.pairs.slice(0, this.pairs.length - 40).filter((p) => !keep.has(p));
      if (!drop.length) return;
      const d = new Set(drop);
      this.pairs = this.pairs.filter((p) => !d.has(p));
      for (const m of [this.bySrc, this.byTgt]) for (const [k, v] of m) if (d.has(v)) { m.delete(k); this.segText.delete(k); }
    }

    // 这句刚才没等到译文就过去了，译文现在才到：只有屏幕已经空了、而且它是最后放过的一句，才重新放一遍；
    // 不倒回去（实测倒回去会让原文一会儿往前跳一会儿往回跳，更乱）
    _late(p, now) {
      if (!p.passed || p === this.cur || this.cur || now - (p.srcFinalAt || now) >= C.ALIGN_WIN) return;
      const pi = this.pairs.indexOf(p);
      if (pi < 0 || this.pairs.slice(pi + 1).some((q) => q.passed)) return;
      p.passed = false; p.ck = { src: {}, tgt: {} };
    }

    // 一段译文配给哪句原文
    assign(T, now) {
      const cands = this.pairs.filter((p) => !p.tgt && p.src && (p.srcFinal ? p.srcFinalAt : now) >= now - C.ALIGN_WIN);
      const last = [...this.pairs].reverse().find((p) => p.tgt);
      if (this.R == null) {
        const s = (cands[0] || last || {}).src || '';
        this.R = (isCJK(s) ? 1 : 3) / (isCJK(T) ? 1 : 3);
      }
      const need = len(T) * this.R;
      let best = null;
      // 配给最早还没译文的 1～3 句（多句：译文把几句原文合成了一句）；
      // 也可以跳过最前面一两句（那几句可能根本没被翻译），但要罚分，并看时间对不对得上
      for (let k = 0; k < Math.min(3, cands.length); k++) {
        let sum = 0;
        for (let m = 1; k + m <= Math.min(k + 3, cands.length); m++) {
          const c = cands[k + m - 1];
          if (m > 1 && (!cands[k + m - 2].srcFinal || !c.srcFinal || c.passed || c === this.cur || c.srcAt - cands[k].srcAt > 6500)) break;
          sum += len(c.src);
          const err = Math.abs(sum - need) / Math.max(need, 15) + 0.15 * (m - 1) + 0.2 * k + Math.abs(now - this._sentEnd(c, now) - this.lag) / 4000;
          if (!best || err < best.err) best = { err, k, m };
        }
      }
      // 或者接在上一句后面（一句原文被译成了两句）
      if (last && now - last.tgtLast < 4000) {
        const before = Math.abs(len(last.src) - len(last.tgt) * this.R);
        const after = Math.abs(len(last.src) - (len(last.tgt) + len(T)) * this.R);
        const err = after / Math.max(len(last.src), 15) + 0.1;
        const half = !END_P.test(last.tgt) && now - last.tgtLast < 3500; // 上一段译文停在半句（没有标点）：这段多半是它的后半截
        if ((after < before || half) && (!best || (half ? 0 : err) < best.err)) best = { err: half ? 0 : err, cont: last };
      }
      let p;
      if (!best) { // 没有原文可配（只开了译文，或原文没识别出来）
        p = newPair(now); p.srcFinal = true; p.srcFinalAt = now; this.pairs.push(p);
      } else if (best.cont) {
        p = best.cont;
      } else {
        p = cands[best.k];
        for (let i = 1; i < best.m; i++) { // 后面几句并进来
          const q = cands[best.k + i];
          p.src = join(p.src, q.src); p.srcFinal = q.srcFinal; p.srcFinalAt = Math.max(p.srcFinalAt, q.srcFinalAt);
          for (const [k, v] of this.bySrc) if (v === q) this.bySrc.set(k, p);
          this.pairs.splice(this.pairs.indexOf(q), 1);
        }
        if (p.srcFinal) {
          this.R = Math.min(6, Math.max(0.15, this.R * 0.8 + 0.2 * (len(p.src) / Math.max(1, len(T)))));
          this.lag = this.lag * 0.75 + 0.25 * Math.min(6000, Math.max(300, now - this._sentEnd(p, now)));
        }
      }
      p.tgt = join(p.tgt, T);
      if (!p.tgtAt) p.tgtAt = now;
      p.tgtLast = now;
      p.tgtFinal = true;
      this._late(p, now);
      if (p.passed && p !== this.cur && this.mode === 'both') this.lateT = { p, at: now }; // 原文已经过去了才到的译文
      return p;
    }

    // 这一段所在的整句话什么时候说完（太长被软切的段，要看到后面真正结束的那段；还没说完算现在）
    _sentEnd(p, now) {
      let i = this.pairs.indexOf(p);
      while (p.srcFinal && p.soft && i + 1 < this.pairs.length) p = this.pairs[++i];
      return p.srcFinal ? p.srcFinalAt : now;
    }

    // ---------- 上屏 ----------
    // 千问：从这句开始说算起最多等多久
    get hold() {
      return this.waitMs == null ? C.HOLD_PAIRED : Math.min(this.waitMs, C.HOLD_PAIRED); // 千问的译文来得快，不用等那么久
    }
    // Gemini / OpenAI：这句说完以后最多等译文多久
    get tgtWait() { return this.waitMs == null ? C.WAIT_DEF : this.waitMs; }
    // 这句原文已经等够了（不再等译文，先出原文）
    _waited(p, now) {
      if (this.paired) return now - p.srcAt >= this.hold;
      if (p.srcFinal) return now - p.srcFinalAt >= this.tgtWait;
      return now - p.srcAt >= Math.min(this.tgtWait, 1000) + C.PARTIAL; // 还在说：跟着说话人，先把说到的出了
    }

    // 这一行现在能显示哪些块：没说完的那句，最后一块还在长，先不算
    _chunks(p, kind, ch, partialOk = false) {
      const text = p[kind];
      if (!text || (kind === 'src' && this.mode === 'target') || (kind === 'tgt' && this.mode === 'source')) return [];
      const fin = kind === 'src' ? p.srcFinal : p.tgtFinal;
      const c = p.ck[kind];
      const bal = c.bal ?? fin; // 一开始就是整句的，长句平均分；边说边出的，从左往右装满（已经显示的块不会变）
      const key = text + '\u0000' + bal + '\u0000' + ch.v;
      if (c.key !== key) { c.key = key; c.list = ch[kind](text, bal); }
      if (fin) return c.list;
      if (!partialOk) return c.list.slice(0, -1);
      // 正在说的那块也放出来时，末尾可能是半个英文词（服务端下次才推后半截）：先去掉
      const l = c.list.slice();
      const last = l[l.length - 1].replace(/\s+\S*[A-Za-z\u00c0-\u024f\u0400-\u04ff]$/, '');
      if (last) l[l.length - 1] = last; else l.pop();
      return l;
    }

    _giveUp(p, now) {
      if (this.mode === 'source' || p.tgt) return false;
      let wait = this.paired ? C.TGT_TIMEOUT : this.tgtWait;
      if (this._backlog() >= 2) wait /= 2;
      return p.srcFinal && now - p.srcFinalAt >= wait;
    }
    _complete(p, now) {
      const srcOk = this.mode === 'target' || p.srcFinal || now - p.srcLast > 4000;
      if (this.mode === 'source') return srcOk;
      if (this._giveUp(p, now)) return true;
      if (!p.tgtFinal) return false;
      // 译文比原文短一大截：可能还有后半句，等一会儿
      const short = !this.paired && len(p.tgt) * (this.R || 1) < 0.6 * len(p.src);
      return srcOk && (!short || now - p.tgtLast > C.CONT_WAIT);
    }
    _ready(p, now, ch) {
      const S = this._chunks(p, 'src', ch), T = this._chunks(p, 'tgt', ch);
      if (this.mode === 'source') return S.length > 0;
      if (this.mode === 'target') return T.length > 0;
      if (T.length) return true;
      // 原文等译文：最多等 hold；原文说了很久还没断句，也先出（只要他在说话就要有字幕）
      return (S.length > 0 || len(p.src) > 0) && (this._waited(p, now) || this._giveUp(p, now));
    }
    _pending() { const i = this.cur ? this.pairs.indexOf(this.cur) : -1; return this.pairs.slice(i + 1).filter((p) => !p.passed); }
    _backlog() { return this._pending().length; }

    _enter(p, now) {
      if (this.cur) {
        this.cur.passed = true;
        if (this.ti >= 0 && this._lastTgt) this.dim = { text: this._lastTgt, since: now }; // 否则沿用原来的（不重新计时）
      }
      this.cur = p;
      this.si = -1; this.ti = -1;
      this.stepAt = now; this.stepDur = 0;
      this.endAt = 0;
    }

    _dur(s, t) {
      let ms = Math.min(C.MAX_CHUNK, Math.max(C.MIN_CHUNK, Math.max(readMs(s), readMs(t))));
      if (this._backlog() >= 2) ms = Math.max(C.MIN_CATCHUP, ms * 0.75);
      return ms;
    }

    /** 谁还在等着上屏、或正在屏幕上：会话据此决定显示实时字幕还是缓存字幕 */
    active() { return !!this.cur || this.pairs.some((p) => !p.passed); }

    /**
     * 每一帧调用。ch = { src(text, balance) → 块数组, tgt(...), v: 量宽器版本 }
     * 返回 { src: {text, key} | null, tgt: {text, key, dim} | null, opacity }
     */
    frame(now, ch) {
      // 积压太多：跳过最旧的几句，保证不越拖越晚
      const pend = this._pending();
      for (let i = 0; i < pend.length - C.MAX_QUEUE; i++) pend[i].passed = true;
      // 永远不会有内容的句子直接跳过（不然会卡在这一句上）：只显示译文时等不到译文的；只转录时只有译文、没有原文的
      for (const p of pend) {
        if (p.passed) continue;
        if (this.mode === 'target' && !p.tgt && this._giveUp(p, now)) p.passed = true;
        if (this.mode === 'source' && !p.src && p.srcFinal) p.passed = true;
      }

      if (!this.cur) {
        const nx = this._pending()[0];
        if (!nx || !this._ready(nx, now, ch)) return { src: null, tgt: null, opacity: 1 };
        this._enter(nx, now);
      }
      for (let guard = 0; guard < 4; guard++) {
        const p = this.cur;
        const holdOver = this._waited(p, now);
        let S = this._chunks(p, 'src', ch);
        // 这句原文还没断出一整块、但已经说了好一会儿：把正在说的这块也先放出来
        if (!S.length && p.src && this.mode !== 'target' && holdOver) S = this._chunks(p, 'src', ch, true);
        const T = this._chunks(p, 'tgt', ch);
        let changed = false;
        if (this.si < 0 && S.length) { this.si = 0; changed = true; p.ck.src.bal = p.ck.src.bal ?? p.srcFinal; }
        if (this.ti < 0 && T.length) { this.ti = 0; changed = true; p.ck.tgt.bal = p.ck.tgt.bal ?? p.tgtFinal; this.dim = null; }
        if (!changed && now - this.stepAt >= this.stepDur) {
          const canS = this.si < S.length - 1, canT = this.ti < T.length - 1;
          if (canS || canT) {
            // 两行按比例一起往后翻：谁落后翻谁，一样就一起翻
            const fs = S.length ? (this.si + 1) / S.length : 1, ft = T.length ? (this.ti + 1) / T.length : 1;
            if (canS && (!canT || fs <= ft + 1e-6)) this.si++;
            if (canT && (!canS || ft <= fs + 1e-6)) this.ti++;
            changed = true;
          }
        }
        const s = this.si >= 0 ? S[Math.min(this.si, S.length - 1)] : '';
        const t = this.ti >= 0 ? T[Math.min(this.ti, T.length - 1)] : '';
        if (changed) { this.stepAt = now; this.stepDur = this._dur(s, t); this.endAt = 0; }
        if (t) this._lastTgt = t;

        let opacity = 1;
        const allShown = this.si >= S.length - 1 && this.ti >= T.length - 1;
        if (!changed && allShown && now - this.stepAt >= this.stepDur && this._complete(p, now)) {
          const nx = this._pending()[0];
          if (nx && this._ready(nx, now, ch)) { this._enter(nx, now); continue; } // 换下一句，马上显示
          if (!nx) {
            // 说完了：停一会儿，两行一起淡出
            if (!this.endAt) this.endAt = now;
            const e = now - this.endAt;
            if (e >= C.END_HOLD + C.FADE_OUT) {
              p.passed = true; this.cur = null; this.dim = null;
              return { src: null, tgt: null, opacity: 1 };
            }
            if (e > C.END_HOLD) opacity = 1 - (e - C.END_HOLD) / C.FADE_OUT;
          } else this.endAt = 0; // 下一句还在等译文：这一句继续留着
        }

        // 一句话在没有标点的地方被拆开：块尾加"…"，让人知道后面还有
        const more = (x, i, L, fin) => (x && (i < L.length - 1 || !fin) && !END_P.test(x) ? x + '…' : x);
        const sOut = more(s, this.si, S, p.srcFinal), tOut = more(t, this.ti, T, p.tgtFinal);
        let tgt = tOut ? { text: tOut, key: p.id + ':t' + this.ti, dim: false } : null;
        if (tgt) this.lateT = null;
        if (!tgt && this.lateT && now - this.lateT.at < C.LATE_MAX) {
          // 迟到的译文：按阅读速度一块一块放完，最后一块留着，直到当前这句的译文到了
          const L = this._chunks(this.lateT.p, 'tgt', ch);
          let i = 0, acc = this.lateT.at;
          while (i < L.length - 1 && now - acc >= this._dur('', L[i])) { acc += this._dur('', L[i]); i++; }
          if (L.length) { tgt = { text: more(L[i], i, L, true), key: 'late:' + this.lateT.p.id + ':' + i, dim: false }; this.dim = { text: L[L.length - 1], since: now }; }
        }
        if (!tgt && this.dim && this.mode === 'both') {
          if (now - this.dim.since < C.DIM_MAX) tgt = { text: this.dim.text, key: 'dim:' + this.dim.text, dim: true };
          else this.dim = null;
        }
        return { src: sOut ? { text: sOut, key: p.id + ':s' + this.si } : null, tgt, opacity };
      }
      return { src: null, tgt: null, opacity: 1 };
    }
  }

  XLS.Presenter = Presenter;
  XLS.PRESENT = C;
})();
