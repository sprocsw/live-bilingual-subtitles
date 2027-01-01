// X 的「历史」页（/i/history，左边栏的书签图标进去）：在「书签」「喜欢」右边加一栏「提问」，列出问过的帖子
// 2026-12-28 看的真实页面：header[data-page-header]（吸在顶上）里是 [role=tablist]，两个 [role=tab] 各占一半；
// 选中的那个是 <button>，没选中的是 <a>；最后一个子元素是底下那条线。列表是 header 后面的那个 div。
// 卡片是自己画的，不是 X 的帖子；记录在 x-memo.js，列出来不算「打开过」
(() => {
  const XLS = globalThis.XLS;
  if (!XLS || window.top !== window || XLS.xHistory) return;
  const PAGE = 30; // 一次画多少张，拉到底再接着画
  const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const plain = (s) => String(s || '').replace(/\[([^\]\n]+)\]\(https?:[^\s)]+\)/g, '$1').replace(/^\s*(#{1,6}|[-*•])\s+/gm, '').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
  const icon = (d, n = 17) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const BIN = icon('<path d="M4 6h16M9 6V4h6v2M6 6l1 14h10l1-14M10 10v6M14 10v6"/>'), FIND = icon('<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>', 16);
  const COPY = icon('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>'), DONE = icon('<path d="M5 13l4 4L19 7"/>');
  const TINT = ['#7856ff', '#00a884', '#f91880', '#ff7a00', '#1d9bf0', '#c2410c'];

  // 选了「提问」时：X 自己那两个标签变灰、去掉底线；X 的列表藏起来但不拆——
  // 不能用 display:none，它按每条的高度算该加载多少，量到 0 会一直往下加载
  const OUTER = `[data-xls-asked] > [role=tab], [data-xls-asked] > [role=tab] * { color: var(--xls-sub) !important; }
  [data-xls-asked] > [role=tab] > :last-child { background: transparent !important; }
  [data-xls-askpage] > header ~ :not(xls-xasked) { visibility: hidden !important; height: 0 !important; min-height: 0 !important; overflow: clip !important; }`;
  const TABCSS = `  button { all: unset; flex: 1; min-width: 0; margin: 0 calc(-1 * var(--pad, 0px)); position: relative; display: flex; align-items: center; justify-content: center; cursor: pointer; font-size: 15px; line-height: 20px; font-weight: 500; color: var(--sub); }
  button:hover { background: rgba(127,127,127,.1); } button:focus-visible { outline: 2px solid rgb(29,155,240); outline-offset: -2px; }
  button[aria-selected=true] { color: var(--fg); font-weight: 700; }
  button[aria-selected=true]::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 3px; border-radius: 99px; background: var(--fg); }`;
  const CSS = `:host { display: block; color: var(--fg); font: 15px/20px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; min-height: 80vh; }
  * { box-sizing: border-box; } [hidden] { display: none !important; }
  button { all: unset; cursor: pointer; } button:focus-visible, input:focus-visible, .card:focus-visible, a:focus-visible { outline: 2px solid rgb(29,155,240); outline-offset: -2px; }
  .find { display: flex; align-items: center; gap: 12px; padding: 10px 16px; border-bottom: 1px solid var(--line); }
  .find label { flex: 1; min-width: 0; position: relative; } .find label svg { position: absolute; left: 14px; top: 11px; color: var(--sub); }
  input { all: unset; box-sizing: border-box; width: 100%; height: 38px; padding: 0 16px 0 40px; border-radius: 99px; background: var(--field); color: var(--fg); font: inherit; } input::placeholder { color: var(--sub); }
  .n { color: var(--sub); font-size: 13px; white-space: nowrap; }
  .all { flex: none; display: flex; align-items: center; gap: 6px; height: 34px; padding: 0 14px; border-radius: 99px; border: 1px solid var(--line); font-size: 14px; font-weight: 600; white-space: nowrap; } .all:hover { background: var(--hover); } .all.ok { color: rgb(0,186,124); } .all.busy { opacity: .5; cursor: default; }
  .card { display: flex; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--line); cursor: pointer; } .card:hover { background: var(--hover); }
  .av { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; overflow: hidden; color: #fff; font-weight: 700; font-size: 17px; } .av img { width: 100%; height: 100%; object-fit: cover; }
  .m { flex: 1; min-width: 0; } .h { display: flex; align-items: center; gap: 4px; color: var(--sub); white-space: nowrap; }
  .h b, .h i { font-style: normal; overflow: hidden; text-overflow: ellipsis; min-width: 0; } .h b { color: var(--fg); } .h a { color: inherit; text-decoration: none; } .h a:hover { text-decoration: underline; }
  .cp { margin-left: auto !important; } .cp + .del { margin-left: 0; }
  .del, .cp { margin: -5px -8px -5px auto; flex: none; width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; color: var(--sub); opacity: 0; } .card:hover :is(.del, .cp), :is(.del, .cp):focus-visible, .cp.ok { opacity: 1; } .cp { margin-right: 0; } .cp:hover { color: rgb(29,155,240); background: rgba(29,155,240,.12); } .cp.ok { color: rgb(0,186,124); } .del:hover { color: rgb(244,33,46); background: rgba(244,33,46,.12); }
  .p { display: flex; gap: 12px; margin-top: 2px; align-items: flex-start; } .p p { flex: 1; min-width: 0; margin: 0; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; } .p .none { color: var(--sub); }
  .pic { flex: none; position: relative; width: 64px; height: 64px; margin-top: 2px; border-radius: 12px; border: 1px solid var(--line); overflow: hidden; } .pic img { display: block; width: 100%; height: 100%; object-fit: cover; }
  .pic.v::after { content: ''; position: absolute; left: 50%; top: 50%; width: 24px; height: 24px; margin: -12px; border-radius: 50%; background: rgba(0,0,0,.65) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M9 7l8 5-8 5z' fill='white'/%3E%3C/svg%3E"); }
  .qa { margin-top: 10px; padding: 10px 12px; border-radius: 14px; background: var(--qa); overflow-wrap: anywhere; } .qa.open { cursor: auto; }
  .q { display: flex; gap: 8px; font-weight: 600; } .q span:first-child, .tag { flex: none; color: rgb(29,155,240); font-weight: 700; }
  .a { margin-top: 4px; font-size: 14px; color: var(--ans); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; } .open .a { display: block; color: var(--fg); line-height: 1.5; }
  .turn + .turn { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); }
  .more { color: rgb(29,155,240); font-size: 13px; margin-top: 6px; } .more:hover { text-decoration: underline; }
  mark { background: rgba(29,155,240,.3); color: inherit; border-radius: 3px; }
  .empty { padding: 60px 24px; text-align: center; color: var(--sub); }
  .undo { position: fixed; z-index: 5; left: 50%; bottom: 28px; transform: translateX(-50%); display: flex; gap: 20px; padding: 10px 16px; border-radius: 6px; background: rgb(29,155,240); color: #fff; } .undo button { font-weight: 700; } .undo:not([hidden]) ~ .undo { bottom: 80px; }
  @media (hover: none) { .del, .cp { opacity: 1; } }`;

  XLS.xHistory = ({ GEN, testPage, md, srcHtml, ago, toClip, gone, back }) => {
    let open = false, tab = null, panel = null, outer = null, data = null, shown = PAGE, find = '', undo = null, dead = false, popped = 0;
    const opened = new Set(); // 展开着的
    // X 换页面时沿用外面那层，只换里面的：标签栏一没就马上收起来，别挡着新页面
    let watched = null;
    const left = new MutationObserver(() => { if (open && !(onPage() && tabsEl())) sync(); });
    let again = null;         // 从卡片点进帖子时记下拉到哪了，按返回时接着看
    const onPage = () => (testPage ? /^\/xmock\/i\/history(\/|$)/ : /^\/i\/history(\/|$)/).test(location.pathname);
    const tabsEl = () => document.querySelector('header[data-page-header] [role="tablist"]');

    // 颜色跟着 X 当时的主题走（白、暗蓝、黑）
    function paint(el, list) {
      const rgb = (getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) || [0, 0, 0]).map(Number), lum = rgb[3] === 0 ? 255 : (rgb[0] + rgb[1] + rgb[2]) / 3;
      const c = lum > 128 ? ['#0f1419', '#536471', '#eff3f4', '#fafafa', '#f0f3f5', '#536471', '#eff3f4'] : lum > 12 ? ['#f7f9f9', '#8b98a5', '#38444d', '#1a2836', '#1e2732', '#a4b1bd', '#273340'] : ['#e7e9ea', '#8b9095', '#2f3336', '#080808', '#16181c', '#9aa0a6', '#202327'];
      ['fg', 'sub', 'line', 'hover', 'qa', 'ans', 'field'].forEach((n, i) => el.style.setProperty('--' + n, c[i]));
      list?.style.setProperty('--xls-sub', c[1]);
    }

    function sync(on = true) {
      if (dead) return;
      const list = on && onPage() ? tabsEl() : null;
      if (!list) { if (open || tab) shut(); tab?.remove(); tab = null; return; }
      for (const o of list.querySelectorAll('xls-xasktab')) if (o !== tab) o.remove(); // 旧脚本留下的
      if (!tab) {
        tab = document.createElement('xls-xasktab');
        tab.dataset.gen = GEN;
        const sr = tab.attachShadow({ mode: 'open' });
        sr.innerHTML = `<style>${TABCSS}</style><button type="button" role="tab" aria-selected="false" title="${T('用「问」「分」问过、分析过的帖子', 'Posts you’ve asked about')}">${T('提问', 'Asked')}</button>`;
        sr.querySelector('button').addEventListener('click', (e) => { e.stopPropagation(); if (open) scrollTo({ top: 0, behavior: 'smooth' }); else show(); });
      }
      if (list.lastElementChild !== tab) list.append(tab);
      paint(tab);
      // 和旁边两个留一样的边，才一样宽。写在元素上：X 有一条把所有元素内边距清零的样式，会盖过 :host 里写的
      const pad = getComputedStyle(list.querySelector('[role="tab"]') || list).paddingLeft;
      if (tab.style.getPropertyValue('--pad') !== pad) { tab.style.cssText += `;flex:1 1 0%;box-sizing:border-box;display:flex;min-width:0;padding:0 ${pad}`; tab.style.setProperty('--pad', pad); }
      // 从卡片点进帖子、又按返回回来的：接着看刚才的位置
      if (!open && again && Date.now() - popped < 5000) { const y = again.y; again = null; show(y); }
      if (open) place(list);
    }
    // 放在标签栏下面；X 重画过页面就重新放
    function place(list) {
      const head = list.closest('header'), box = head.parentElement;
      if (!outer?.isConnected) { outer = document.createElement('style'); outer.textContent = OUTER; document.head.append(outer); }
      list.setAttribute('data-xls-asked', ''); box.setAttribute('data-xls-askpage', '');
      if (head.nextElementSibling !== panel) head.after(panel);
      paint(panel, list);
      if (watched !== box) { left.disconnect(); left.observe(watched = box, { childList: true }); }
      tab.shadowRoot.querySelector('button').setAttribute('aria-selected', 'true');
    }
    function show(y = 0) {
      const list = tabsEl();
      if (!list || !XLS.alive()) return;
      open = true; if (!y) shown = PAGE;
      if (!panel) build();
      place(list);
      scrollTo(0, 0);
      load().then(() => { if (y && open) { while (panel.offsetHeight < y + innerHeight && shown < hits().length) { shown += PAGE; draw(); } scrollTo(0, y); } });
    }
    function shut() {
      open = false;
      left.disconnect(); watched = null;
      panel?.remove(); outer?.remove(); outer = null;
      for (const n of ['data-xls-asked', 'data-xls-askpage']) for (const el of document.querySelectorAll(`[${n}]`)) { el.removeAttribute(n); el.style.removeProperty('--xls-sub'); }
      tab?.shadowRoot.querySelector('button').setAttribute('aria-selected', 'false');
    }

    function build() {
      panel = document.createElement('xls-xasked');
      panel.dataset.gen = GEN;
      const sr = panel.attachShadow({ mode: 'open' });
      sr.innerHTML = `<style>${CSS}</style><div class="find"><label>${FIND}<input type="text" aria-label="${T('搜帖子和问答', 'Search posts and answers')}" placeholder="${T('搜帖子和问答', 'Search posts and answers')}"></label><span class="n" role="status"></span><button type="button" class="all" hidden></button></div><div class="list"></div><div class="end"></div>
        <div class="undo" role="status" hidden><span>${T('已删除', 'Deleted')}</span><button type="button">${T('撤销', 'Undo')}</button></div><div class="undo said" role="status" hidden></div>`;
      sr.querySelector('.all').addEventListener('click', (e) => copy(hits(), e.currentTarget));
      const inp = sr.querySelector('input'); inp.value = find;
      inp.addEventListener('input', () => { find = inp.value; shown = PAGE; draw(); });
      // 打字时别触发 X 的快捷键（j、k、n…）
      for (const n of ['keydown', 'keypress', 'keyup']) panel.addEventListener(n, (e) => e.stopPropagation());
      sr.querySelector('.list').addEventListener('click', onClick);
      sr.querySelector('.list').addEventListener('auxclick', (e) => { const c = cardOf(e); if (e.button === 1 && c && !e.target.closest('a, button, .qa.open')) { e.preventDefault(); window.open(url(c), '_blank', 'noopener'); } });
      sr.querySelector('.list').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.classList.contains('card')) go(cardOf(e), e); });
      sr.querySelector('.undo button').addEventListener('click', putBack);
      // 图片地址失效了：头像换成名字的第一个字，配图去掉
      sr.addEventListener('error', (e) => { const im = e.target; if (im.tagName !== 'IMG') return; const av = im.closest('.av'); if (av) { av.textContent = av.dataset.c; av.style.background = av.dataset.bg; } else im.closest('.pic')?.remove(); }, true);
      new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting) && open && data && shown < hits().length) { shown += PAGE; draw(); } }, { rootMargin: '600px' }).observe(sr.querySelector('.end'));
      new ResizeObserver(() => { if (open) trim(); }).observe(panel);
    }
    async function load() {
      const r = await XLS.bg('x.askedList').catch(() => null);
      if (r) { data = r; if (open) draw(); }
    }
    const cardOf = (e) => { const k = e.target.closest?.('.card')?.dataset.k; return data?.list.find((c) => c.key === k); };
    const path = (c) => `/${c.handle ? c.handle.slice(1) : 'i'}/status/${c.id}`;
    const url = (c) => location.origin + (testPage ? '/xmock' : '') + path(c);
    const word = () => find.trim().toLowerCase();
    const inTurn = (t, k) => (t.q + '\n' + plain(t.a)).toLowerCase().includes(k);
    function hits() {
      const k = word();
      return !k ? data?.list || [] : data.list.filter((c) => [c.author, c.handle, c.text, c.tr, plain(c.an?.text)].join('\n').toLowerCase().includes(k) || c.turns.some((t) => inTurn(t, k)));
    }
    // 搜到的字标出来；字在后面、两行里露不出来时，从它前面一点开始显示
    function mark(s, near) {
      const k = word(); s = String(s || '');
      let i = k ? s.toLowerCase().indexOf(k) : -1;
      if (i < 0) return esc(s);
      if (near && i > 40) { s = '…' + s.slice(i - 20); }
      let out = '', at = 0; const low = s.toLowerCase();
      while ((i = low.indexOf(k, at)) >= 0) { out += esc(s.slice(at, i)) + '<mark>' + esc(s.slice(i, i + k.length)) + '</mark>'; at = i + k.length; }
      return out + esc(s.slice(at));
    }
    const when = (at) => ago(at) || (Date.now() - at < 6e4 ? T('刚刚', 'just now') : T(`${Math.floor((Date.now() - at) / 6e4)} 分钟前`, `${Math.floor((Date.now() - at) / 6e4)} min ago`));
    function html(c) {
      const k = word(), full = opened.has(c.key), name = c.author || c.handle || T('帖子', 'Post'), ch = [...name.replace(/^@/, '')][0] || '?', n = c.turns.length, tint = TINT[[...name].reduce((a, x) => a + x.codePointAt(0), 0) % TINT.length];
      const turn = (t) => `<div class="turn"><div class="q"><span>${T('问', 'Q')}</span><span>${mark(t.q)}</span></div><div class="a">${full ? md(t.a) + srcHtml(t.src) : mark(plain(t.a), true)}</div></div>`;
      const an = () => `<div class="turn"><div class="tag">${c.why ? T('发帖动机', 'Why they posted it') : T('帖子分析', 'Post explained')}</div><div class="a">${full ? md(c.an.text) + srcHtml(c.an.src) : mark(plain(c.an.text), true)}</div></div>`;
      const last = (k && c.turns.findLast((t) => inTurn(t, k))) || (k && c.an && plain(c.an.text).toLowerCase().includes(k) ? null : c.turns.at(-1));
      const more = full ? T('收起', 'Show less') : n > 1 ? T(`展开全部 ${n} 次问答`, `Show all ${n} questions`) : T('展开', 'Show more');
      const text = c.tr || c.text;
      return `<article class="card" tabindex="0" data-k="${esc(c.key)}"><div class="av" data-c="${esc(ch)}" data-bg="${tint}" style="background:${c.avatar ? 'var(--field)' : tint}">${c.avatar ? `<img src="${esc(c.avatar)}" alt="">` : esc(ch)}</div>
        <div class="m"><div class="h"><b>${mark(name)}</b>${c.handle && c.author ? `<i>${mark(c.handle)}</i>` : ''}<span>· <a href="${esc(url(c))}" title="${T('打开这条帖子', 'Open this post')}">${when(c.at)}</a></span><button type="button" class="cp" aria-label="${T('复制这条的帖子和问答', 'Copy this post and its answers')}" title="${T('复制这条的帖子和问答', 'Copy this post and its answers')}">${COPY}</button><button type="button" class="del" aria-label="${T('删除这条记录', 'Delete this record')}" title="${T('删除这条记录（帖子不受影响）', 'Delete this record (the post isn’t affected)')}">${BIN}</button></div>
        <div class="p"><p${text ? '' : ' class="none"'}>${text ? mark(text) : T('（没有文字）', '(no text)')}</p>${c.pic ? `<div class="pic${c.video ? ' v' : ''}"><img src="${esc(c.pic.replace(/name=\w+/, 'name=small'))}" alt="" loading="lazy"></div>` : ''}</div>
        <div class="qa${full ? ' open' : ''}">${full ? (c.an ? an() : '') + c.turns.map(turn).join('') : last ? turn(last) : an()}<button type="button" class="more" aria-expanded="${full}"${full || n > 1 || (n && c.an) ? '' : ' data-fit'}>${more}</button></div></div></article>`;
    }
    function draw() {
      if (!panel || !data) return;
      const sr = panel.shadowRoot, L = hits(), k = word();
      sr.querySelector('.find').hidden = !data.list.length;
      sr.querySelector('.n').textContent = k ? T(`找到 ${L.length} 条`, `${L.length} found`) : T(`${L.length} 条`, `${L.length} post${L.length === 1 ? '' : 's'}`);
      const all = sr.querySelector('.all'); all.hidden = !L.length;
      if (!all.classList.contains('ok')) all.innerHTML = COPY + (k ? T(`复制这 ${L.length} 条`, `Copy these ${L.length}`) : T('复制全部', 'Copy all'));
      all.title = T('把这些帖子的链接、全文、分析和问答一次复制下来，可以直接粘贴给别的 AI', 'Copy the link, full text, explanation, questions and answers of these posts, ready to paste into any AI');
      sr.querySelector('.list').innerHTML = L.slice(0, shown).map(html).join('') || `<div class="empty">${k ? T('没找到，换个词试试', 'Nothing found. Try another word') : data.on ? T('还没有问过帖子。在帖子下面点「问」，就会记在这里', 'Nothing yet. Click “Ask” under a post and it will show up here') : T('现在没有保存记录（设置里选了「不保存」，或者这是无痕窗口）', 'Records aren’t being saved (turned off in settings, or this is an incognito window)')}</div>`;
      trim();
    }
    // 两行已经放得下的，不用「展开」
    function trim() { for (const b of panel.shadowRoot.querySelectorAll('.more[data-fit]')) { const a = b.parentElement.querySelector('.a'); b.hidden = a.scrollHeight <= a.clientHeight + 1; } }

    function onClick(e) {
      const c = cardOf(e), el = e.target;
      if (!c) return;
      if (el.closest('.more')) {
        const art = el.closest('.card'), top = art.getBoundingClientRect().top;
        opened.has(c.key) ? opened.delete(c.key) : opened.add(c.key);
        const box = document.createElement('div'); box.innerHTML = html(c); const now = box.firstElementChild;
        art.replaceWith(now); trim(); now.querySelector('.more').focus({ preventScroll: true });
        if (top < 0) now.scrollIntoView({ block: 'center' }); // 很长的收起来以后，别让它跑到上面看不见
        return;
      }
      if (el.closest('.cp')) { copy([c], el.closest('.cp')); return; }
      if (el.closest('.del')) { drop(c); return; }
      if (el.closest('.qa.open')) return; // 展开着的：可以选字、点来源
      go(c, e);
    }
    // 打开帖子：不整页重新加载（X 认 popstate），按返回能回到这里；X 没反应就老老实实跳过去
    function go(c, e) {
      if (!c) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey) { if (!e.target.closest?.('a')) window.open(url(c), '_blank', 'noopener'); return; }
      e.preventDefault();
      const to = url(c);
      again = { y: scrollY };
      scrollTo(0, 0); // 帖子从头看起
      history.pushState({}, '', to);
      dispatchEvent(new PopStateEvent('popstate', { state: {} }));
      setTimeout(() => { if (location.href === to && tabsEl()) location.reload(); }, 2500);
    }

    // 复制：全部、搜到的、或某一条。内容由后台按存着的整条记录整理（x-copy.js 的 askedText）
    async function copy(list, btn) {
      if (btn.classList.contains('busy') || !list.length) return;
      btn.classList.add('busy');
      try {
        const r = await toClip(XLS.bg('x.askedCopy', { keys: list.map((c) => c.key) }).then((r) => { if (r && !r.n) throw new Error(T('这些记录已经不在了，刷新页面再试', 'These records are gone. Refresh the page and try again')); return r; }));
        const len = r.text.length, big = len >= 1e4 ? T(`${(len / 1e4).toFixed(1)} 万`, `${Math.round(len / 1e3)}k`) : String(len);
        say(T(`已复制 ${r.n} 条，约 ${big}字`.replace(/(\d)字$/, '$1 字'), `Copied ${r.n} post${r.n === 1 ? '' : 's'}, about ${big} characters`));
        btn.classList.add('ok'); btn.innerHTML = DONE + (btn.classList.contains('all') ? T('已复制', 'Copied') : '');
        setTimeout(() => { btn.classList.remove('ok'); if (btn.classList.contains('all')) draw(); else btn.innerHTML = COPY; }, 1800);
      } catch (e) { say(T('复制失败：', 'Copy failed: ') + (e.message || e)); } finally { btn.classList.remove('busy'); }
    }
    let sayT = 0;
    function say(s) {
      const el = panel?.shadowRoot.querySelector('.said'); if (!el) return;
      el.textContent = s; el.hidden = false; clearTimeout(sayT); sayT = setTimeout(() => { el.hidden = true; }, 3000);
    }
    async function drop(c) {
      const rec = await XLS.bg('x.memoDel', { key: c.key }).catch(() => null);
      if (!rec) return void load();
      gone(c.key);
      clearTimeout(undo?.t);
      undo = { rec, c, i: data.list.indexOf(c), t: setTimeout(() => { undo = null; bar(); }, 5000) };
      data.list = data.list.filter((x) => x.key !== c.key);
      draw(); bar();
    }
    const bar = () => { panel.shadowRoot.querySelector('.undo:not(.said)').hidden = !undo; };
    async function putBack() {
      const u = undo; if (!u) return;
      clearTimeout(u.t); undo = null; bar();
      await XLS.bg('x.memoBack', { rec: u.rec }).catch(() => null);
      back(u.c.key);
      await load();
    }

    // 点 X 自己的标签：收起「提问」。点的正好是 X 眼里已经选中的那个，只收起来，不传给 X（「书签」会弹出文件夹菜单）
    const onTab = (e) => {
      if (!open) return;
      const t = e.target.closest?.('[data-xls-asked] > [role="tab"]');
      if (!t) return;
      if (t.getAttribute('aria-selected') === 'true') { e.preventDefault(); e.stopImmediatePropagation(); if (e.type === 'click') { shut(); scrollTo(0, 0); } } else if (e.type === 'click') shut();
    };
    const TAPS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
    TAPS.forEach((n) => addEventListener(n, onTab, true));
    const onPop = () => {
      if (!onPage() || !again) return;
      popped = Date.now();
      const wait = () => { if (dead || open || !again || Date.now() - popped > 3000) return; if (tabsEl()) sync(); else requestAnimationFrame(wait); };
      wait(); // 标签栏一出来就接着看，不等下一次扫描
    };
    addEventListener('popstate', onPop);

    return {
      sync,
      refresh: () => { if (open && !dead && XLS.alive()) load(); },
      redraw: () => { const was = open; shut(); tab?.remove(); tab = null; panel = null; if (was) { sync(); show(); } },
      destroy: () => { dead = true; shut(); tab?.remove(); TAPS.forEach((n) => removeEventListener(n, onTab, true)); removeEventListener('popstate', onPop); },
    };
  };
})();
