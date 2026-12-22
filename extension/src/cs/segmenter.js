// 把服务端推来的文字增量切成一句一句（Gemini、OpenAI 不告诉我们一句话在哪结束）
(() => {
  const XLS = globalThis.XLS;
  const END_RE = /[.!?。！？…]["'”’）)\]]*\s*$/;
  const CJK_RE = /[぀-ヿ㐀-鿿가-힯]/g;

  let seq = 0;
  const newId = (kind) => `${kind}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

  // 一句话太长时先切出一段：超过"软上限"后遇到逗号、分号就切；超过"硬上限"在最后一个空格处切
  function limitsFor(text) {
    const cjk = (text.match(CJK_RE) || []).length;
    return cjk > text.length * 0.3 ? { soft: 22, hard: 34 } : { soft: 65, hard: 95 };
  }
  // 半角逗号、分号后面要有空格才算（1,234,567 里的逗号不算）
  const SOFT_CUT_RE = /[,;](?=\s)\s*|[，；、]/g;
  const LEAD_PUNCT = /^[.,;:!?…。，、；：！？”’）)\]]+\s*/;

  class Segmenter {
    /** @param {'src'|'tgt'} kind @param {(seg:{kind,id,text,final})=>void} emit */
    constructor(kind, emit, { idleMs = 1400, minLen = 6 } = {}) {
      this.kind = kind; this.emit = emit; this.idleMs = idleMs; this.minLen = minLen;
      this.cur = null;
    }

    add(delta) {
      if (!delta) return;
      // 上一段以"可能不是句号"的点结尾（3. / U. / Mr.）：这次的开头是空格，才说明那确实是句号
      if (this.cur && this.cur.ambig) {
        this.cur.ambig = false;
        if (/^\s/.test(delta)) this.finalize();
      }
      if (!this.cur) {
        delta = delta.replace(/^\s+/, '');
        if (!delta) return;
        // 上一句因为停顿已经结了句，这次开头推来一个句号、问号：补到上一句末尾，不单独成句
        const m = delta.match(LEAD_PUNCT), L = this.last;
        if (m) {
          if (L && performance.now() - L.at < 4000) {
            L.text += m[0].trim(); L.at = performance.now();
            this.emit({ kind: this.kind, id: L.id, text: L.text, final: true, soft: L.soft });
          }
          delta = delta.slice(m[0].length).replace(/^\s+/, '');
          if (!delta) return;
        }
        this.cur = { id: newId(this.kind), text: '' };
      }
      this.cur.text += delta;
      this.cur.at = performance.now();
      const t = this.cur.text;
      if (END_RE.test(t) && t.trim().length >= this.minLen) {
        const why = XLS.lines?.ambiguousEnd(t);
        if (!why) return this.finalize();
        if (why === 'digit') this.cur.ambig = true; // "3." 先不结句：下一段以空格开头才算句号
        // 缩写（U.S. / Mr.）不当句号；真到句末的话，空闲超时会结句
      }
      const { soft, hard } = limitsFor(t);
      if (t.length > soft) {
        // 太长：软上限之后的逗号处切；再长就在硬上限以内最后一个空格处切
        let cut = -1;
        for (const m of t.matchAll(SOFT_CUT_RE)) if (m.index >= soft * 0.6 && m.index + m[0].length < t.length) cut = m.index;
        if (cut < 0 && t.length > hard) cut = t.lastIndexOf(' ', hard);
        if (cut <= soft * 0.4) cut = t.length > hard && soft < 30 ? hard - 1 : -1; // 中文一直没标点（或只有很靠前的空格）：到硬上限直接切
        if (cut > soft * 0.4) {
          const head = t.slice(0, cut + 1), tail = t.slice(cut + 1);
          this.cur.text = head;
          this.finalize(true);
          if (tail.trim()) this.add(tail);
          return;
        }
      }
      this.emit({ kind: this.kind, id: this.cur.id, text: this.cur.text, final: false });
    }

    tick(now = performance.now()) {
      if (this.cur && now - this.cur.at > this.idleMs) this.finalize();
    }

    // soft：太长被切开的一段（这句话其实还没说完）
    finalize(soft = false) {
      if (!this.cur) return;
      const { id, text } = this.cur;
      this.cur = null;
      if (!text.trim()) return;
      this.last = { id, text: text.trim(), soft, at: performance.now() };
      this.emit({ kind: this.kind, id, text: text.trim(), final: true, soft });
    }
  }

  XLS.Segmenter = Segmenter;
  XLS.newSegId = newId;
})();
