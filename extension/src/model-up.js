// 模型出新版：认系列、比版本、比价格。只管判断，不碰网络，方便单独测
// 规则（2026-12-25 用户定）：同一家、同系列的新版，价格一样或更便宜就自动换；更贵、查不到价格的只提示。走 CPA 的也按同一份价目表比
// 价格来自 OpenRouter 的公开列表（不用 Key），各家自己的模型列表都不带价格

// 模型名 → { series: 系列, ver: [主, 次] }。后缀不一样就算不同系列（-preview、-pro、-healthcare、带日期的），认不出返回 null
export function seriesOf(id) {
  const c = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id || '');
  if (c) return { series: 'claude-' + c[1], ver: [+c[2], +(c[3] || 0)] };
  const m = /^(gpt|gemini|qwen|grok)-?(\d+)(?:\.(\d+))?(?:-(.+))?$/.exec(id || '');
  if (!m) return null;
  // Grok 的 4.20 就是 4.2，排在 4.7 前面
  return { series: m[1] + (m[4] ? '-' + m[4] : ''), ver: [+m[2], m[1] === 'grok' ? +('0.' + (m[3] || 0)) : +(m[3] || 0)] };
}
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1];

// 模型名 → 价目表里的名字
export function priceKey(id) {
  const c = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id || '');
  if (c) return `anthropic/claude-${c[1]}-${c[2]}${c[3] ? '.' + c[3] : ''}`;
  const co = { gpt: 'openai', gemini: 'google', qwen: 'qwen', grok: 'x-ai' }[(/^[a-z]+/.exec(id || '') || [])[0]];
  return co ? `${co}/${id}` : '';
}
// OpenRouter 的 /models → { 名字: { in, out } }，每百万 token 多少美元
export function priceTable(json) {
  const out = {};
  for (const m of json?.data || []) {
    const a = Number(m.pricing?.prompt), b = Number(m.pricing?.completion);
    if (m.id && Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b > 0) out[m.id] = { in: +(a * 1e6).toFixed(4), out: +(b * 1e6).toFixed(4) };
  }
  return out;
}

// 列表里和 cur 同系列、比它新的，新的在前
export function newer(cur, ids) {
  const me = seriesOf(cur);
  if (!me) return [];
  return [...new Set(ids)].map((id) => ({ id, s: seriesOf(id) })).filter((x) => x.s && x.s.series === me.series && cmp(x.s.ver, me.ver) > 0)
    .sort((a, b) => cmp(b.s.ver, a.s.ver)).map((x) => x.id);
}
// auto：可以直接换上的（最新的那个）；ask：还有更新的、但更贵或查不到价格，要问用户
export function plan(cur, ids, prices) {
  const up = newer(cur, ids), old = prices[priceKey(cur)] || null;
  const of = (id) => prices[priceKey(id)] || null;
  const same = (p) => !!old && !!p && p.in <= old.in * 1.001 && p.out <= old.out * 1.001;
  const auto = up.find((id) => same(of(id))) || '';
  const top = up[0] && up[0] !== auto ? up[0] : '';
  return { auto, ask: top, old, autoPrice: auto ? of(auto) : null, askPrice: top ? of(top) : null };
}
// 给人看的名字：claude-sonnet-5-6 → Claude Sonnet 5.6，别家的原样
export function niceName(id) {
  const c = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id || '');
  return c ? `Claude ${c[1][0].toUpperCase()}${c[1].slice(1)} ${c[2]}${c[3] ? '.' + c[3] : ''}` : id;
}
