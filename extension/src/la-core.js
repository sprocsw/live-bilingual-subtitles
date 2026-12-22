// 预读的纯逻辑（不碰浏览器接口，方便单独测试）
export const secOf = (x) => (typeof x === 'number' ? x : parseFloat(String(x || '0').replace(/s$/, '')) || 0);

// 词 → 句：句号问号处、换人处、停顿超过 1.5 秒处断开；一句太长（8 秒以上遇到逗号，或 14 秒）也断开
// skipBefore：这个时间（秒）之前开始的词不出句子（和上一段重叠的部分），但仍按顺序定位
// soft：没有标点的自动字幕用：一句超过 soft.after 秒后，遇到 soft.gap 秒以上的停顿就断；超过 soft.max 秒硬断
export function toSentences(text, ann, skipBefore = -Infinity, { soft = null } = {}) {
  const words = [];
  let cur = 0;
  for (const a of ann || []) {
    if (!a || a.text == null || a.start_offset == null) continue;
    let pos = text.indexOf(a.text, cur);
    if (pos < 0) pos = cur;
    words.push({ i0: pos, i1: pos + a.text.length, s: secOf(a.start_offset), e: secOf(a.end_offset), spk: a.speaker || '' });
    cur = pos + a.text.length;
  }
  const out = [];
  let st = null;
  // w：句子里每个词 [在句子文字里的位置, 开始说的时间]，回放时长句按真实说话进度一块块换
  const push = () => {
    if (st) {
      const raw = text.slice(st.i0, st.i1), t = raw.trim();
      const off = st.i0 + (raw.length - raw.trimStart().length);
      if (t) out.push({ s: st.s, e: st.e, spk: st.spk, t, w: st.ws.map(([i, s]) => [Math.max(0, i - off), s]) });
    }
    st = null;
  };
  for (let k = 0; k < words.length; k++) {
    const w = words[k], next = words[k + 1];
    if (w.s < skipBefore) continue;
    const tail = text.slice(w.i1, next ? next.i0 : text.length);
    // 停顿：前面停在逗号上（话没说完、在换气）要停 3 秒以上才断；没有标点的停顿 1.5 秒就断
    const midPause = st && /[,;，；、]\s*$/.test(text.slice(st.i0, st.i1)) ? 3 : 1.5;
    if (st && (w.spk !== st.spk || w.s - st.e > midPause)) push();
    if (!st) st = { i0: w.i0, s: w.s, spk: w.spk, ws: [] };
    st.ws.push([w.i0, w.s]);
    st.i1 = w.i1 + (tail.match(/^[^\s\w㐀-鿿぀-ヿ가-힯]*/) || [''])[0].length;
    st.e = Math.max(w.e, w.s + 0.05);
    // 标点可能在词里（"show."），也可能在词后面
    const after = text.slice(w.i0, w.i1).slice(-2) + tail;
    const endP = /[.!?。！？…]["'”’)）]*\s*$/.test(after.trimEnd()) || /[.!?。！？…]/.test(tail);
    const long = (st.e - st.s > 8 && /[,;，；、]/.test(after)) || st.e - st.s > 14 ||
      (soft && next && st.e - st.s > soft.after && next.s - w.e >= soft.gap) || (soft && soft.max && st.e - st.s > soft.max);
    if (endP || long) push();
  }
  push();
  return out;
}

