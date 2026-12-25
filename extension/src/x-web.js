// 「问」联网查：各家自带的搜索功能，请求里写明才会开。这里放和网络无关的部分：要求怎么写、消息格式怎么转、来源怎么摘
// 谁能查：Claude、OpenAI、Gemini、千问、本机 CPA。「其他模型」各家写法不一样，不开；
// 只有一种例外：填的是本机 CPA 里的 GPT（公开版教大家这样接 ChatGPT 订阅），和本机 CPA 一样能查。gpt-oss 这类本机小模型不算
export const canWeb = (r) => ['claude', 'openai', 'gemini', 'qwen', 'cpa'].includes(r.id) || (r.id === 'compat' && /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(r.cfg.base) && /^gpt-\d/.test(r.cfg.model));

// 提示词里先放记号，发给哪家再换成对应的话：换家时，不能上网的那家不会以为自己能上网
export const WEB = '⟦联网⟧', NEWS = '⟦新消息⟧';
const CAN = (id) => `你可以联网搜索。说到最近的事、价格、进展、真假、出处，或者读者叫你查，就先查再写，不要只说「需要核实」「我不确定」；观点、段子、常识，靠上面的内容就能讲清楚的，不用查。一般查一两次就够。要查就先查完再动笔，不要写「我去查一下」。查到的关键事实带上日期和是谁说的（比如「美联社 12 月 24 日报道」）${id === 'qwen' ? '' : '，不用写网址，链接会自动列在下面'}。几处说法对不上就直说；查了也没有，就说没查到，不要编。`;
const CANNOT = '你现在不能上网，问到你不知道的新消息就直说。';
const NO_NEWS = '\n- 只有去查最新新闻、问当事人才知道的（比如「官方回应了吗」）。';
export const fillWeb = (s, id) => s.replaceAll(WEB, id ? CAN(id) : CANNOT).replaceAll(NEWS, id ? '' : NO_NEWS);

// 聊天接口的消息 → OpenAI Responses 接口的 input（联网搜索要走这个接口）
export const toResponses = (msgs) => msgs.map((m) => ({ role: m.role, content: typeof m.content === 'string' ? m.content : m.content.map((p) => (p.type === 'image_url' ? { type: 'input_image', image_url: p.image_url.url } : { type: 'input_text', text: p.text })) }));
// → Gemini 原生接口的 contents（图片已经下好，是 data: 开头的）
export const toGemini = (msgs) => msgs.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: typeof m.content === 'string' ? [{ text: m.content }] : m.content.map((p) => {
  if (p.type !== 'image_url') return { text: p.text };
  const [, mimeType, data] = p.image_url.url.match(/^data:([^;,]+);base64,(.*)$/s) || [];
  return data ? { inlineData: { mimeType, data } } : { text: '' };
}) }));

// OpenAI 会在句尾插「([apnews.com](网址))」：正文里去掉，网址收进来源。live：还在写，末尾半截的先不给
const LINK = /\[([^\]\n]*)\]\((https?:\/\/[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)\)/g;
const CITE = /[ \t]*[(（](?:\[[^\]\n]*\]\(https?:\/\/[^\s()]*(?:\([^\s()]*\)[^\s()]*)*\)[,，;；、 ]*)+[)）]/g;
export const dropCites = (s, live) => {
  const t = s.replace(/\ue200[^\ue201]*\ue201/g, '').replace(CITE, '');
  return live ? t.replace(/\ue200[^\ue201]*$/, '').replace(/\s*(?:[(（](?:\[[^\n]*)?)?$/, '') : t.trim();
};
export const SRC_MAX = 6;
// 边收边整理：add 新出的字，look 开始查（q 是搜的词，可以没有），cite 用到的来源
export function collector(emit) {
  let raw = '', shown = '', gap = false;
  const src = new Map(), seen = [];
  const cite = (url, title) => {
    let u; try { u = new URL(url); } catch (e) { return; }
    if (!/^https?:$/.test(u.protocol)) return;
    if (u.searchParams.get('utm_source') === 'openai') u.searchParams.delete('utm_source');
    if (src.size < SRC_MAX && !src.has(u.href)) src.set(u.href, { url: u.href, host: u.hostname.replace(/^www\./, ''), title: String(title || '').slice(0, 200) });
  };
  return {
    cite,
    seen: (list) => { if (Array.isArray(list)) seen.push(...list.slice(0, 2)); }, // 搜到的网页：模型查了却没标用了哪条时，列这些
    // Gemini 给的是谷歌的中转网址，网站名在标题里
    citeAs: (url, host) => { cite(url, host); for (const s of src.values()) if (s.title === host) s.host = host; },
    add(t) {
      if (gap && raw && !/\n$/.test(raw)) raw += '\n\n';
      gap = false; raw += t;
      const v = dropCites(raw, true);
      if (v.length > shown.length && v.startsWith(shown)) { emit({ type: 'delta', text: v.slice(shown.length) }); shown = v; }
    },
    look(q = '') {
      const reset = raw.trim().length <= 150; // 查之前的「我先查一下」不要；已经写了一段的留着
      if (reset) raw = shown = ''; else gap = true;
      emit({ type: 'search', q: String(q).slice(0, 80), reset });
    },
    end() {
      for (const c of raw.match(CITE) || []) for (const m of c.matchAll(LINK)) cite(m[2], '');
      const only = !src.size && seen.length > 0;
      if (only) seen.slice(0, 4).forEach((s) => cite(s.url, s.title));
      return { text: dropCites(raw), src: [...src.values()].map((s) => (only ? { ...s, seen: true } : s)) };
    },
  };
}
