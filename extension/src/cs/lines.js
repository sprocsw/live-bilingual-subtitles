// 字幕排版：把一句话切成"意群"小块，每块不超过一行宽；实时字幕一块一块地往下走
(() => {
  const XLS = globalThis.XLS;

  const CJK = '぀-ヿ㐀-鿿가-힯＀-￯';
  const CJK_RE = new RegExp(`[${CJK}]`);
  // 全角标点：后面直接断开
  const FULL_P = '，、；：。！？…';
  // 半角标点：后面跟空格或到结尾才断开（避开 3.5、1,000、10:30、U.S.）
  const HALF_P = ',;:.!?';
  const CLOSERS = '"\'”’）)]』」】';
  const cls = (chars) => chars.replace(/[\]\\^-]/g, '\\$&'); // 放进正则 [...] 里要转义 ] \ ^ -
  const SENT_END_RE = /[.!?。！？…]["'”’）)\]』」】]*\s*$/;
  // 这些词后面的点不算句号
  const ABBR_RE = /(?:^|\s)(?:(?:[A-Z]\.)+|(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|No|Inc|Corp|Ltd|Co|e\.g|i\.e)\.)$/;

  // 按标点切成小句，标点和后面的引号、空格留在前一句末尾
  function clauses(text) {
    const out = [];
    let start = 0, i = 0;
    while (i < text.length) {
      const ch = text[i];
      let k = i + 1;
      while (k < text.length && CLOSERS.includes(text[k])) k++; // 越过 "Go." 这样的闭引号、闭括号再看后面
      let brk = FULL_P.includes(ch) || (HALF_P.includes(ch) && (k >= text.length || /\s/.test(text[k])));
      if (brk && ch === '.' && ABBR_RE.test(text.slice(start, i + 1))) brk = false;
      if (brk) {
        let j = i + 1;
        while (j < text.length && (FULL_P.includes(text[j]) || HALF_P.includes(text[j]) || CLOSERS.includes(text[j]))) j++;
        while (j < text.length && /\s/.test(text[j])) j++;
        out.push(text.slice(start, j));
        start = i = j;
      } else i++;
    }
    if (start < text.length) out.push(text.slice(start));
    return out.filter((s) => s.trim());
  }

  // 一个小句还是太长：按词（中日韩按字）往一行里装，装满换下一行
  const TOKEN_RE = new RegExp(`[${CJK}][${cls(FULL_P + CLOSERS)}]*|[^\\s${CJK}]+\\s*|\\s+`, 'g');
  // balance=true 时把这一小句平均分成几行（整句已经说完时用）；false 时从左往右装满（实时追加时用，前面的行不会变）
  function splitLong(clause, m, balance) {
    // 单个词就超过一行（长网址、长串字母）：按字拆，免得被省略号截掉
    const toks = (clause.match(TOKEN_RE) || [clause]).flatMap((t) => (m.fits(t) ? [t] : [...t]));
    const n = Math.ceil(m.width(clause) / m.max);
    const target = balance ? m.width(clause) / n : Infinity;
    const out = [];
    let cur = '';
    for (const t of toks) {
      if (cur.trim() && (!m.fits(cur + t) || (m.width(cur) >= target * 0.92 && out.length < n - 1))) { out.push(cur); cur = t.replace(/^\s+/, ''); }
      else cur += t;
    }
    if (cur.trim()) out.push(cur);
    return out;
  }

  /**
   * 切块。m = { fits(text) → 放得进一行吗, short(text) → 是不是很短（不到三成行宽） }
   * 规则：一个小句一块；太长的小句按词拆；很短的小句（"So,"、"Mr. Huang,"、"嗯，"）和后面一个小句拼成一块（放得下的话）。
   * 不跨句拼（"So, look." 不会和下一句拼在一起）。
   * balance=false（实时）：后面那个小句说完了（有标点）才拼，免得拼上又拆开、字幕往回跳；长句从左往右装满。
   * balance=true（回放已保存的整句）：长句平均分成几块，断句更自然。
   */
  const CLAUSE_END_RE = new RegExp(`[${cls(FULL_P + HALF_P)}][${cls(CLOSERS)}]*\\s*$`);
  function chunk(text, m, balance = false) {
    const out = [];
    const cs = clauses(text || '');
    // 回放整句：一行放得下、中间也没有句号，就整句一行，不再按小句拆（上下两行都是完整的一句）
    if (balance && cs.length && m.fits(text) && !cs.slice(0, -1).some((c) => SENT_END_RE.test(c))) return [text.trim()];
    cs.forEach((c, k) => {
      const complete = k < cs.length - 1 || CLAUSE_END_RE.test(c);
      const last = out[out.length - 1];
      if (last != null && !SENT_END_RE.test(last) && m.short(last) && (balance || complete) && m.fits(last + c)) {
        out[out.length - 1] = last + c;
        return;
      }
      out.push(...(m.fits(c) ? [c] : splitLong(c, m, balance)));
    });
    return out.map((x) => x.trim()).filter(Boolean);
  }

  // 量文字宽度（用和字幕一样的字体）
  const canvas = document.createElement('canvas');
  const ctx2d = canvas.getContext('2d');
  function measurer(font, maxWidth) {
    const cache = new Map();
    const w = (t) => {
      t = t.trim();
      let v = cache.get(t);
      if (v == null) {
        ctx2d.font = font; // 原文、译文的量宽器共用一个画布，每次量之前设成自己的字体
        v = ctx2d.measureText(t).width;
        if (cache.size > 500) cache.clear();
        cache.set(t, v);
      }
      return v;
    };
    return { width: w, fits: (t) => w(t) <= maxWidth, short: (t) => w(t) < maxWidth * 0.3, max: maxWidth };
  }

  function chunkAt(chunks, progress, m) {
    if (chunks.length <= 1) return chunks[0] || '';
    const ws = chunks.map((c) => Math.max(1, m.width(c)));
    const total = ws.reduce((a, b) => a + b, 0);
    let acc = 0;
    const p = Math.min(Math.max(progress, 0), 0.9999) * total;
    for (let i = 0; i < chunks.length; i++) { acc += ws[i]; if (p < acc) return chunks[i]; }
    return chunks[chunks.length - 1];
  }

  // 回放长句分块：每块从什么时候开始显示。
  // 有逐词时间（w = [[在文字里的位置, 开始说的时间], …]）就按这块第一个词真正说出来的时间；没有就按字宽在 [s, e] 里摊开
  function chunkStarts(text, chunks, s, e, w, m) {
    if (chunks.length <= 1) return [s];
    const out = [];
    if (Array.isArray(w) && w.length) {
      let cur = 0;
      for (const c of chunks) {
        let pos = text.indexOf(c, cur);
        if (pos < 0) pos = cur;
        cur = pos + c.length;
        const word = w.find(([ci]) => ci >= pos);
        out.push(out.length ? (word ? word[1] : e) : s);
      }
    } else {
      const ws = chunks.map((c) => Math.max(1, m.width(c)));
      const total = ws.reduce((a, b) => a + b, 0);
      let acc = 0;
      for (const x of ws) { out.push(s + (e - s) * (acc / total)); acc += x; }
    }
    for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1]);
    return out;
  }
  // 译文块的换块时间向原文的换块时间靠：上下两行尽量同一刻一起换。块数一样就完全跟原文走
  function followStarts(tgtStarts, srcStarts, snap = 1.2) {
    if (tgtStarts.length === srcStarts.length) return srcStarts.slice();
    const out = [tgtStarts[0]];
    for (let j = 1; j < tgtStarts.length; j++) {
      let best = tgtStarts[j], bd = snap;
      for (let i = 1; i < srcStarts.length; i++) { const d = Math.abs(srcStarts[i] - tgtStarts[j]); if (d < bd) { bd = d; best = srcStarts[i]; } }
      // 吸过去会和前一块同时换（前一块一闪而过）就不吸
      out.push(best > out[j - 1] + 0.3 ? best : Math.max(tgtStarts[j], out[j - 1]));
    }
    return out;
  }
  const idxAt = (starts, at) => { let k = 0; for (let i = 1; i < starts.length; i++) if (starts[i] <= at) k = i; return k; };

  // 文字以一个"可能不是句号"的点结尾时返回原因：
  //   'abbr'  缩写（U. / U.S. / Mr.）：不当句号
  //   'digit' 数字后面紧跟点、还没有空格（3. 可能接 5）：等下一段再看
  const ambiguousEnd = (t) => {
    const trimmed = t.replace(/\s+$/, '');
    if (!trimmed.endsWith('.')) return false;
    if (ABBR_RE.test(trimmed)) return 'abbr';
    if (/\d\.$/.test(trimmed) && trimmed === t) return 'digit';
    return false;
  };

  XLS.lines = { clauses, chunk, measurer, chunkAt, chunkStarts, followStarts, idxAt, ambiguousEnd, hasCJK: (t) => CJK_RE.test(t) };
})();
