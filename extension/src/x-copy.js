import { card } from './x-memo.js';
// X 帖子「复制」：把一条帖子整理成纯文本。full 是 FxTwitter 返回的 tweet（取不到就是 null），page 是页面上读到的（xposts.js 的 readPost）
const T = (zh, en) => (globalThis.T ? globalThis.T(zh, en) : zh); // 界面语言（i18n.js）；单元测试里没有就用中文
const who = (name, handle) => [name, handle && T(`（${handle}）`, ` (${handle})`)].filter(Boolean).join('') || T('未知作者', 'Unknown author');
const pad = (n) => String(n).padStart(2, '0');
export function localTime(t) {
  const d = new Date(t);
  return t && !Number.isNaN(+d) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
}
// 页面上显示的是不是译文：只比字母和数字（表情、链接、空白在页面上的写法不一样），五个字一段，大半在原文里找不到就算译文
export function isTranslation(shown, original) {
  const norm = (s) => (s || '').replace(/\S+\.\S+/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const a = norm(shown), b = norm(original);
  if (!a || !b) return false;
  if (a.length < 5) return !b.includes(a);
  let hit = 0, n = 0;
  for (let i = 0; i + 5 <= a.length; i++) { n++; if (b.includes(a.slice(i, i + 5))) hit++; }
  return hit / n < 0.5;
}
const orig = (u) => String(u || '').replace(/([?&]name=)\w+/, '$1orig');
// 长文章：标题 + 各段文字
const article = (t) => {
  const a = t?.article;
  if (!a) return '';
  const body = (a.content?.blocks || []).map((b) => b.text).filter((x) => x && x.trim()).join('\n\n');
  return [a.title, body || a.preview_text].filter(Boolean).join('\n\n');
};
const media = (full, page) => {
  if (full?.media?.all?.length) return full.media.all.map((m) => ({ video: m.type !== 'photo', url: m.type === 'photo' ? orig(m.url) : m.url, alt: m.altText || '' })).filter((m) => m.url);
  return (page?.images || []).map((m) => ({ video: m.video, cover: m.video, url: orig(m.url) }));
};

// 一条帖子（自己的或引用的）的正文、译文、图片、视频
function body(full, page) {
  const out = [];
  const shown = (page?.text || '').trim(), text = (full?.text || '').trim();
  const art = article(full);
  const fold = page?.truncated ? T('\n（页面上是折叠的，只有前面一段）', '\n(collapsed on the page, only the first part is here)') : '';
  if (text) {
    out.push(text);
    const tr = (page?.translated || '').trim() || (isTranslation(shown, text) ? shown : '');
    if (tr) out.push(T('【译文】\n', '[Translation]\n') + tr + (page?.translated ? '' : fold));
  } else if (shown) {
    out.push(shown + (art ? '' : fold));
    if (page?.translated) out.push(T('【译文】\n', '[Translation]\n') + page.translated.trim());
  }
  if (art) out.push(T('【文章】\n', '[Article]\n') + art);
  if (!out.length && page?.other) out.push(page.other.trim());
  if (full?.poll?.choices?.length) out.push(T('【投票】\n', '[Poll]\n') + full.poll.choices.map((c) => `- ${c.label}${c.percentage != null ? ` ${c.percentage}%` : ''}`).join('\n'));
  const m = media(full, page);
  const list = (title, xs) => xs.length && out.push(T(`【${title}】\n`, `[${title}]\n`) + xs.map((x) => x.url + (x.alt ? T(`\n图片说明：${x.alt}`, `\nImage description: ${x.alt}`) : '')).join('\n'));
  list(T('图片', 'Images'), m.filter((x) => !x.video));
  list(T('视频', 'Videos'), m.filter((x) => x.video && !x.cover));
  list(T('视频封面', 'Video covers'), m.filter((x) => x.cover));
  return out;
}

export function copyText({ post, full, url }) {
  const a = full?.author;
  const handle = post.handle || ((url || '').match(/x\.com\/(\w+)\/status/) || []).slice(1).map((h) => '@' + h)[0] || '';
  const head = [
    who(a?.name || String(post.author || '').replace(/\s*@\w+.*$/s, ''), a?.screen_name ? '@' + a.screen_name : handle),
    localTime(full?.created_timestamp ? full.created_timestamp * 1000 : post.time),
    full?.url || url,
    full?.replying_to && T(`回复 @${full.replying_to}${full.replying_to_status ? `：https://x.com/${full.replying_to}/status/${full.replying_to_status}` : ''}`, `Replying to @${full.replying_to}${full.replying_to_status ? `: https://x.com/${full.replying_to}/status/${full.replying_to_status}` : ''}`),
  ].filter(Boolean).join('\n');
  const out = [head, ...body(full, post)];
  if (post.card) out.push(T('【链接卡片】\n', '[Link card]\n') + post.card);
  const q = full?.quote, pq = post.quote;
  if (q || pq) {
    const qh = [T(`【引用】${who(q?.author?.name || pq?.author, q?.author?.screen_name ? '@' + q.author.screen_name : pq?.handle)}`, `[Quoted post] ${who(q?.author?.name || pq?.author, q?.author?.screen_name ? '@' + q.author.screen_name : pq?.handle)}`),
      q?.created_timestamp && localTime(q.created_timestamp * 1000), q?.url].filter(Boolean).join('\n');
    out.push([qh, ...body(q, pq)].join('\n\n'));
  }
  const note = full?.community_note;
  const noteText = typeof note === 'string' ? note : note?.text;
  if (noteText) out.push(T('【社区笔记】\n', '[Community note]\n') + noteText);
  if (full) {
    const st = [[T('回复', 'Replies'), full.replies], [T('转帖', 'Reposts'), full.retweets], [T('引用', 'Quotes'), full.quotes], [T('赞', 'Likes'), full.likes], [T('收藏', 'Bookmarks'), full.bookmarks], [T('浏览', 'Views'), full.views]]
      .filter(([, n]) => n != null).map(([k, n]) => `${k} ${n}`).join(' · ');
    if (st) out.push(T('【数据】', '[Stats] ') + st);
  }
  return out.join('\n\n') + '\n';
}

// ---------- 「历史」页「提问」：把问过的帖子整理成一份纯文本，拿去交给别的 AI ----------
// 存着的帖子内容是当时发给模型的那份（sw.js 的 xPostText），小标题是中文；英文界面换成英文。只认行首，正文里的字不动
const EN = [[/^这条帖子的作者：/gm, 'Author of this post: '], [/^作者：/gm, 'Author: '], [/^正文：$/gm, 'Text:'], [/^(  )?附带链接卡片：/gm, '$1Link card: '], [/^  那条帖子附带的链接卡片：/gm, '  Link card in that post: '],
  [/^这条帖子是下面这条帖子底下的评论（(.*)）：$/gm, 'A comment under this post ($1):'], [/^这条帖子是一条回复，它回复的是（(.*)）：$/gm, 'A reply to ($1):'],
  [/^引用的帖子（(.*)）：$/gm, 'Quoted post ($1):'], [/^  那条帖子引用的帖子（(.*)）：$/gm, '  Quoted in that post ($1):'], [/^（无文字）$/gm, '(no text)'], [/^（没有文字，内容都在图里）$/gm, '(no text, images only)'], [/^（没取到内容）$/gm, '(content not available)']];
function askedPost(r, c) {
  let text = r.an.ctx?.text || c.text || '', time = '';
  // 只有一条帖子、没有上一楼的：作者和时间放到最上面去，这里不重复
  const m = text.match(/^作者：[^\n]*?(?:，发于 ([^，\n]*))?\n\n正文：\n/);
  if (m) { text = text.slice(m[0].length); time = m[1] || ''; }
  text = text.replace(/^这条帖子（要分析的就是它）的作者：/gm, '这条帖子的作者：');
  if (T('zh', 'en') === 'en') for (const [a, b] of EN) text = text.replace(a, b);
  return { text: text.trim(), time };
}
const sources = (src) => {
  const l = (src || []).filter((s) => /^https?:\/\//.test(s.url)).map((s) => `- ${s.title && s.title !== s.url ? s.title + ' ' : ''}${s.url}`);
  return l.length ? '\n\n' + (src[0].seen ? T('查到的网页：', 'Pages found:') : T('来源：', 'Sources:')) + '\n' + l.join('\n') : '';
};
export function askedText(recs, now = Date.now()) {
  const split = (c) => { const m = !c.handle && String(c.author || '').match(/^(.*?)\s*(@\w+)$/s); return m ? { ...c, author: m[1], handle: m[2] } : c; }; // 作者名和账号连在一起的拆开
  const list = recs.map((r) => ({ r, c: split(card(r)) })).filter(({ c }) => c.turns.length || c.an);
  const parts = list.map(({ r, c }, i) => {
    const p = askedPost(r, c), stopped = new Set((r.an.turns || []).filter((t) => t.stopped).map((t) => t.at));
    return [
      [(list.length > 1 ? `${i + 1}. ` : '') + who(c.author, c.handle), c.id && `https://x.com/${c.handle ? c.handle.slice(1) : 'i'}/status/${c.id}`, p.time && T('发帖：', 'Posted: ') + (localTime(p.time) || p.time), T('提问：', 'Asked: ') + localTime(c.at)].filter(Boolean).join('\n'),
      T('【帖子】\n', '[Post]\n') + (p.text || T('（没有文字）', '(no text)')),
      c.tr && T('【译文】\n', '[Translation]\n') + c.tr,
      c.an && (c.why ? T('【发帖动机】\n', '[Why they posted it]\n') : T('【帖子分析】\n', '[Post explained]\n')) + c.an.text.trim() + sources(c.an.src),
      ...c.turns.map((t) => T('【问】', '[Question] ') + t.q.trim() + T('\n【答】', '\n[Answer] ') + t.a.trim() + (stopped.has(t.at) ? T('（没写完就停了）', ' (stopped early)') : '') + sources(t.src)),
    ].filter(Boolean).join('\n\n');
  });
  const head = list.length > 1 ? T(`我在 X 上问过 AI 的 ${list.length} 条帖子，每条有链接、帖子内容和问答。${localTime(now)} 整理。`, `${list.length} X posts I asked AI about, each with its link, content, questions and answers. Collected ${localTime(now)}.`) : '';
  return { n: list.length, text: [head, ...parts].filter(Boolean).join('\n\n==========\n\n') + '\n' };
}
