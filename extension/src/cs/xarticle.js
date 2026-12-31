// X 文章编辑页（/compose/articles/edit/编号）：顶栏「预览」左边加「导入」，把 .md / .html 连图片一起放进草稿。只写草稿，从不碰「发布」
// 读懂文章在 xarticle-parse.js。和字幕、翻译完全分开：X 改版导致这里失灵，别的功能不受影响
// 想法和流程来自 X Article Bridge（作者「谁是专家」@dboy_yi2025，MIT，见 NOTICE.md）。它认的是 X 的老编辑器（Draft.js），
// 2026-12 X 换成 Lexical 后就用不了，这里重新写。2026-12-31 在真实页面上试出来的做法：
//  - 全部靠「粘贴」：先 ⌘A 再粘 HTML 就是整篇换掉；选中一段标记再粘图片文件，图片正好顶掉那一段，X 自己上传
//  - 图片块上传中有转圈（animate-spin），传完换成一个新元素；传失败整块直接消失，不留任何东西，所以要记住前后是谁，才能补回原位
//  - 一张一张来：下一张的标记还在，失败时就有地方可以找回去
(() => {
  const XLS = globalThis.XLS, A = globalThis.XLSArticle;
  if (!XLS || !A || window.top !== window) return;
  const testPage = location.hostname === 'localhost' && /^\/xmock(\/|$)/.test(location.pathname);
  if (!testPage && !/(^|\.)(x|twitter)\.com$/.test(location.hostname)) return;
  const GEN = Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  const DOC = /\.(md|markdown|html?)$/i, PIC = /\.(png|jpe?g|webp|gif|avif|bmp|svg)$/i;
  const MB = 1024 * 1024;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const onPage = () => /^\/(xmock\/)?compose\/articles\/edit\/\w+/.test(location.pathname);
  const part = (n) => document.querySelector(`[data-article-part="${n}"]`);
  const body = () => { const b = part('body'); return b?.isContentEditable && b.hasAttribute('data-lexical-editor') ? b : null; };
  const norm = (s) => s.replace(/[\s\u200b\ufeff]+/g, '');

  let settings = null;
  const load = async () => { settings = await XLS.loadSettings(); sync(); };

  // ---------------- 往编辑器里放 ----------------
  class Stop extends Error {}
  const until = async (fn, ms, gap = 100) => { for (const t = Date.now(); ;) { const v = fn(); if (v) return v; if (Date.now() - t > ms) return null; await sleep(gap); } };
  function live(job) {
    if (job.stop) throw new Stop(T('已停止', 'Stopped'));
    if (!XLS.alive()) throw new Stop(T('插件刚更新过，请刷新页面再导入', 'The extension was just updated. Refresh the page and import again'));
    if (location.pathname !== job.path || !job.root.isConnected) throw new Stop(T('文章已经切换，导入停在这里', 'You switched to another article, so the import stopped'));
  }
  function paste(root, set) {
    const dt = new DataTransfer();
    set(dt);
    const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
    root.dispatchEvent(e);
    return e.defaultPrevented;
  }
  // 选中（或把光标放到）某处，等编辑器跟上。中途用户点了别处就再来一次
  async function select(job, make) {
    for (let i = 0; i < 6; i++) {
      live(job);
      const r = make();
      if (!r) return false;
      if (document.activeElement !== job.root) { job.root.focus({ preventScroll: true }); await sleep(40); }
      const s = getSelection();
      s.removeAllRanges(); s.addRange(r);
      await sleep(140);
      const n = s.rangeCount && s.getRangeAt(0);
      if (n && document.activeElement === job.root && n.startContainer === r.startContainer && n.startOffset === r.startOffset && n.endContainer === r.endContainer && n.endOffset === r.endOffset) return true;
    }
    throw new Error(T('光标放不到位置上，导入时先别点正文', 'Couldn’t place the cursor. Please don’t click in the text while importing'));
  }
  const range = (a, i, b = a, j = i) => { const r = document.createRange(); r.setStart(a, i); r.setEnd(b, j); return r; };
  const textIn = (el, last) => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n, k = null; while ((n = w.nextNode())) { k = n; if (!last) break; } return k; };
  const find = (root, mark) => { for (const p of root.children) { if (!p.textContent.includes(mark)) continue; const a = textIn(p), b = textIn(p, true); return p.textContent.trim() === mark ? range(a, 0, b, b.data.length) : null; } return null; };
  const isPic = (el) => !!el?.querySelector?.('figure :is(img, video)');
  const pics = (root) => [...root.children].filter(isPic);
  const spinning = (el) => !!el.querySelector('[class*="animate-spin"], [role="progressbar"]');

  async function putBody(job) {
    const { root, art } = job;
    root.focus({ preventScroll: true });
    await sleep(60); live(job);
    const mac = /mac|iphone|ipad/i.test(navigator.platform);
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', keyCode: 65, metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true }));
    await sleep(250); live(job);
    paste(root, (d) => { d.setData('text/html', art.html); d.setData('text/plain', art.text); });
    const want = norm(art.text), ok = await until(() => {
      const got = norm(root.textContent);
      return got.length >= want.length * 0.6 && got.length <= want.length * 1.2 + 40 && art.images.every((m) => got.includes(norm(m.mark)));
    }, 6000);
    if (!ok) throw new Error(T('X 没收下正文。按 ⌘Z 可以回到导入前', 'X didn’t take the text. Press Ctrl/⌘+Z to go back'));
  }
  function putTitle(text) {
    const t = part('title');
    if (!t || !text) return false;
    const max = t.maxLength > 0 ? t.maxLength : 100, v = [...text].slice(0, max).join('').slice(0, max);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, v);
    t.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: v }));
    return v.length < text.length;
  }

  // 放一张。at：上次失败时记下的 { k 前面有几张图, prev, next }；没有就找标记
  async function putPic(job, im) {
    const { root } = job;
    let k, spot = im.at;
    if (!spot) {
      const r = find(root, im.mark);
      if (!r) throw new Error(T('正文里找不到它的位置（标记被改动了）', 'Its placeholder in the text is gone'));
      const p = [...root.children].find((x) => x.contains(r.startContainer));
      k = pics(root).filter((x) => x.compareDocumentPosition(p) & 4).length;
      spot = { k, prev: p.previousElementSibling, next: p.nextElementSibling };
      await select(job, () => find(root, im.mark));
    } else {
      k = spot.k;
      const okEl = (e) => e?.isConnected && root.contains(e) && !isPic(e), txt = (e) => /^(P|H[1-6])$/.test(e?.tagName || '');
      const go = okEl(spot.next) && txt(spot.next) ? () => { const n = textIn(spot.next); return n ? range(n, 0) : range(spot.next, 0); }
        : okEl(spot.prev) && textIn(spot.prev) ? () => { const n = textIn(spot.prev, true); return range(n, n.data.length); }
          : okEl(spot.next) && textIn(spot.next) ? () => range(textIn(spot.next), 0) : null;
      if (!go) throw new Error(T('原来的位置找不回来了，请手动放这一张', 'Couldn’t find its place again. Please add this one by hand'));
      await select(job, go);
    }
    live(job);
    const n = pics(root).length;
    paste(root, (d) => d.items.add(im.file));
    const t0 = Date.now();
    let seen = false, calm = 0;
    for (;;) {
      await sleep(120);
      live(job);
      const all = pics(root), el = all.length > n ? all[k] : null;
      if (el) {
        seen = true; im.at = null;
        spot = { k, prev: el.previousElementSibling, next: el.nextElementSibling };
        calm = spinning(el) ? 0 : calm + 1;
        if (calm >= 4) return el;
      } else if (seen || Date.now() - t0 > 4000) {
        im.at = seen || !find(root, im.mark) ? spot : null;
        throw new Error(seen ? T('没传上去', 'The upload failed') : T('X 不收这张图', 'X didn’t accept this image'));
      }
      if (Date.now() - t0 > 120000) { im.at = null; im.stuck = true; throw new Error(T('传了两分钟还没好', 'Still uploading after two minutes')); }
    }
  }
  function putCaption(el, text) {
    const t = el.querySelector('textarea');
    if (!t || !text) return;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, text);
    t.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    t.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  }

  // ---------------- 图片：读出来、X 不认的格式转一下、太大的压一下 ----------------
  async function toFile(blob, name) {
    const base = (name || 'image').replace(/\.[^.]*$/, '') || 'image', type = blob.type.split(';')[0];
    const small = (w, h) => { if (Math.min(w, h) < 4) throw Object.assign(new Error(T('不到 4 像素，放进去 X 会存不了草稿', 'Under 4 pixels. X can’t save a draft that contains it')), { tiny: true }); }; // 网页里的统计小点常是 1×1
    if (type === 'image/gif') { const g = await createImageBitmap(blob).catch(() => null); if (g) { small(g.width, g.height); g.close(); } if (blob.size > 15 * MB) throw new Error(T('GIF 超过 15 MB', 'GIF is over 15 MB')); return new File([blob], base + '.gif', { type }); }
    const fine = /^image\/(png|jpeg|webp)$/.test(type);
    let pic, w, h;
    try { pic = await createImageBitmap(blob); w = pic.width; h = pic.height; } catch {
      if (!/svg/.test(type) && !/\.svg$/i.test(name || '')) throw new Error(T('不是能打开的图片', 'Not a readable image'));
      const url = URL.createObjectURL(new Blob([blob], { type: 'image/svg+xml' }));
      try { pic = new Image(); pic.src = url; await pic.decode(); } catch { throw new Error(T('不是能打开的图片', 'Not a readable image')); } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
      w = pic.naturalWidth || 1200; h = pic.naturalHeight || 675;
      const up = Math.max(1, 1600 / w); w = Math.round(w * up); h = Math.round(h * up); // 矢量图放大到够清楚
    }
    small(w, h);
    if (fine && blob.size <= 5 * MB) { pic.close?.(); return new File([blob], base + ({ 'image/png': '.png', 'image/webp': '.webp' }[type] || '.jpg'), { type }); }
    const draw = (z, t, q) => {
      const c = new OffscreenCanvas(Math.max(1, Math.round(w * z)), Math.max(1, Math.round(h * z))), x = c.getContext('2d');
      if (t === 'image/jpeg') { x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); }
      x.drawImage(pic, 0, 0, c.width, c.height);
      return c.convertToBlob({ type: t, quality: q });
    };
    let out = fine ? null : await draw(1, 'image/png'), z = Math.min(1, 4096 / Math.max(w, h));
    for (let i = 0; (!out || out.size > 5 * MB) && i < 6; i++) { out = await draw(z, 'image/jpeg', 0.92 - i * 0.04); z *= 0.85; }
    pic.close?.();
    if (out.size > 5 * MB) throw new Error(T('图太大，压不到 5 MB', 'Too big to fit in 5 MB'));
    return new File([out], base + (out.type === 'image/png' ? '.png' : '.jpg'), { type: out.type });
  }
  const bytes = (b64) => { const s = atob(b64), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; };
  async function loadPic(im) {
    if (/^data:/i.test(im.src)) {
      const m = im.src.match(/^data:([^,]*?)(;base64)?,([\s\S]*)$/i);
      if (!m) throw new Error(T('图片数据坏了', 'Broken image data'));
      return toFile(new Blob([m[2] ? bytes(decodeURIComponent(m[3]).replace(/\s+/g, '')) : decodeURIComponent(m[3])], { type: m[1].split(';')[0] || 'image/png' }), im.name);
    }
    const r = await XLS.bg('x.artImage', { url: im.src }); // 网页自己取别的网站的图会被拦，让后台取
    return toFile(new Blob([bytes(r.b64)], { type: r.type }), im.name);
  }

  // ---------------- 界面 ----------------
  const CSS = `:host { position: relative; display: inline-flex; flex: none; font: 14px/20px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; color: var(--fg); }
  * { box-sizing: border-box; } [hidden] { display: none !important; }
  button { all: unset; box-sizing: border-box; cursor: pointer; font: inherit; } button:focus-visible { outline: 2px solid rgb(29,155,240); outline-offset: 1px; }
  .go { height: 32px; padding: 0 12px; border-radius: 99px; font-weight: 500; color: var(--sub); display: flex; align-items: center; gap: 6px; white-space: nowrap; } .go:hover, .go.on { background: var(--hover); color: var(--fg); }
  .go .n { font-variant-numeric: tabular-nums; color: rgb(29,155,240); }
  .box { position: absolute; z-index: 9; top: 40px; right: 0; width: 340px; max-width: 86vw; max-height: 74vh; overflow: auto; padding: 16px; border-radius: 16px; background: var(--bg); border: 1px solid var(--line); box-shadow: 0 8px 28px rgba(0,0,0,.28); cursor: default; white-space: normal; text-align: left; }
  h4 { margin: 0 28px 4px 0; font-size: 15px; font-weight: 700; overflow-wrap: anywhere; } p { margin: 0; color: var(--sub); font-size: 13px; line-height: 19px; overflow-wrap: anywhere; } p + p { margin-top: 6px; } .bad { color: rgb(244,33,46); } .good { color: rgb(0,186,124); }
  .x { position: absolute; top: 12px; right: 12px; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; color: var(--sub); } .x:hover { background: var(--hover); }
  .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; } .acts button { height: 34px; padding: 0 16px; border-radius: 99px; border: 1px solid var(--line); font-weight: 600; display: flex; align-items: center; } .acts button:hover { background: var(--hover); }
  .acts .main { background: rgb(29,155,240); border-color: transparent; color: #fff; } .acts .main:hover { background: rgb(26,140,216); }
  .drop { margin-top: 12px; padding: 22px 12px; border: 1.5px dashed var(--line); border-radius: 12px; text-align: center; color: var(--sub); font-size: 13px; }
  .bar { height: 4px; margin-top: 12px; border-radius: 9px; background: var(--line); overflow: hidden; } .bar i { display: block; height: 100%; background: rgb(29,155,240); transition: width .3s; }
  ul { margin: 8px 0 0; padding: 0; list-style: none; font-size: 13px; color: var(--sub); max-height: 130px; overflow: auto; } li { padding: 2px 0; overflow-wrap: anywhere; } li b { color: var(--fg); font-weight: 500; }
  .cov { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--line); } .th { display: flex; gap: 8px; margin-top: 8px; overflow-x: auto; padding: 2px; } .th button { flex: none; width: 90px; height: 36px; border-radius: 6px; overflow: hidden; border: 1px solid var(--line); } .th button.on { outline: 2px solid rgb(29,155,240); } .th img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .old { margin-top: 12px; padding: 8px 10px; border-radius: 10px; background: var(--hover); }`;
  let host = null, $ = null, job = null, view = null, urls = [];
  const e = A.esc;
  function paint(ref) {
    const rgb = (getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) || [0, 0, 0]).map(Number), lum = rgb[3] === 0 ? 255 : (rgb[0] + rgb[1] + rgb[2]) / 3;
    const c = lum > 128 ? ['#0f1419', '#536471', '#e1e8ed', '#eff3f4', '#fff'] : lum > 12 ? ['#f7f9f9', '#8b98a5', '#38444d', '#1e2732', '#15202b'] : ['#e7e9ea', '#8b9095', '#2f3336', '#16181c', '#000'];
    ['fg', 'sub', 'line', 'hover', 'bg'].forEach((n, i) => { if (host.style.getPropertyValue('--' + n) !== c[i]) host.style.setProperty('--' + n, c[i]); });
    if (ref) { const w = getComputedStyle(ref).color; if (w) host.style.setProperty('--sub', w); }
  }
  const busy = () => !!job && !job.over;
  function show(v) { view = v; draw(); }
  function draw() {
    if (!$) return;
    for (const u of urls) URL.revokeObjectURL(u); urls = [];
    const go = $('.go'), box = $('.box'), v = view;
    go.classList.toggle('on', !!v && !v.hide);
    go.innerHTML = `${T('导入', 'Import')}${busy() && v?.step ? `<span class="n">${v.step}</span>` : ''}`;
    box.hidden = !v || !!v.hide;
    if (box.hidden) { box.textContent = ''; return; }
    box.innerHTML = `<button class="x" type="button" aria-label="${T('收起', 'Hide')}">✕</button><h4 class="${v.cls || ''}">${e(v.head)}</h4>${(v.text || []).filter(Boolean).map((t) => `<p>${e(t)}</p>`).join('')}${v.drop ? `<div class="drop">${e(v.drop)}</div>` : ''}${v.bar >= 0 ? `<div class="bar"><i style="width:${Math.round(v.bar * 100)}%"></i></div>` : ''}${v.list?.length ? `<ul>${v.list.map(([a, b]) => `<li><b>${e(a)}</b>${b ? ' · ' + e(b) : ''}</li>`).join('')}</ul>` : ''}<div class="acts"></div>${v.cover ? `<div class="cov"><p>${T('选一张当封面（X 会裁成 5:2），也可以不设', 'Pick a cover (X crops it to 5:2), or skip this')}</p><div class="th"></div><div class="acts"></div><p class="cs" role="status" hidden></p></div>` : ''}${document.getElementById('xab-status-rail') ? `<p class="old">${T('旧的 X Article Bridge 还开着。X 换了新编辑器，它已经用不了，可以在扩展管理页关掉。', 'The old X Article Bridge is still on. It doesn’t work with X’s new editor, so you can turn it off.')}</p>` : ''}`;
    $('.x').onclick = () => { if (busy() || v.keep) show({ ...v, hide: true }); else { job = null; show(null); } };
    const put = (at, acts) => { for (const [label, fn, main] of acts || []) { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (main) b.className = 'main'; b.onclick = fn; at.append(b); } if (!at.children.length) at.remove(); };
    put($('.acts'), v.acts);
    if (v.cover) drawCover(v.cover, put);
  }
  const pick = (o) => new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.multiple = !o.one; if (o.dir) i.webkitdirectory = true; else i.accept = o.accept;
    i.onchange = () => res([...i.files].map((file) => ({ path: file.webkitRelativePath || file.name, file })));
    i.oncancel = () => res([]);
    api.pick = i; // 测试用
    i.click();
  });
  const IMGS = 'image/*,.svg,.avif';
  function home(msg) {
    show({ head: T('把文章放进这篇草稿', 'Put an article into this draft'), cls: msg ? 'bad' : '', ...(msg ? { head: msg } : {}),
      text: [T('支持 .md 和 .html，图片会放到原来的位置。只写草稿，不会发布。', 'Works with .md and .html. Images go where they belong. It only fills the draft and never publishes.')],
      drop: T('把文件或整个文件夹拖到页面上', 'Drop a file or a whole folder anywhere on this page'),
      acts: [[T('选文件', 'Choose files'), async () => { const f = await pick({ accept: '.md,.markdown,.html,.htm,' + IMGS }); if (f.length) start(f); }, true], [T('选文件夹', 'Choose a folder'), async () => { const f = await pick({ dir: true }); if (f.length) start(f); }]] });
  }
  const ask = (v, acts) => new Promise((res) => { const j = job; j.pics = !!v.pics; j.answer = (val) => { j.answer = null; res(val); }; show({ ...v, acts: acts.map(([l, val, main]) => [l, () => j.answer?.(val), main]) }); });

  async function start(files) {
    if (busy()) return show({ ...view, hide: false });
    const docs = files.filter((f) => DOC.test(f.path)), root = body();
    if (!root) return home(T('正文编辑框还没准备好，等一下再试', 'The editor isn’t ready yet. Try again in a moment'));
    if (!docs.length) return home(T('没有找到 .md 或 .html 文件', 'No .md or .html file found'));
    job = { root, path: location.pathname, files: files.filter((f) => !DOC.test(f.path)), left: [], done: 0 };
    const me = job;
    try {
      let doc = docs[0];
      if (docs.length > 1) {
        const i = await ask({ head: T('这里有几篇文章，导入哪一篇？', 'There are several articles here. Which one?') }, docs.slice(0, 12).map((d, n) => [d.path.split('/').pop(), n]).concat([[T('取消', 'Cancel'), -1]]));
        live(me);
        if (i < 0) { job = null; return show(null); }
        doc = docs[i];
      }
      await run(me, doc);
    } catch (err) {
      if (job !== me) return;
      me.over = true;
      const n = me.art?.images.filter((im) => !im.done && !im.gone).length;
      show({ head: err instanceof Stop ? err.message : T('没导入成：', 'Import didn’t finish: ') + (err.message || err), cls: err instanceof Stop ? '' : 'bad',
        text: [me.wrote ? T(`已经放进去的都在草稿里${n ? `，还有 ${n} 张图没放，正文里留着「〔图…〕」标出位置` : ''}。`, `What’s already in stays in the draft${n ? `. ${n} image${n > 1 ? 's' : ''} left; “[Image …]” in the text shows where they go` : ''}.`) : T('草稿没有动过。', 'The draft wasn’t changed.')],
        acts: [[T('重新导入', 'Start over'), () => { job = null; home(); }, true]] });
    }
  }
  async function run(me, doc) {
    show({ head: T('正在读文章…', 'Reading the article…'), text: [doc.path] });
    let src = await doc.file.text();
    if (src.includes('\ufffd')) { try { src = new TextDecoder('gb18030', { fatal: true }).decode(await doc.file.arrayBuffer()); } catch {} } // 老的中文网页常是 GBK
    let art = (me.art = A.parse(doc.path, src, (n, name) => T(`〔图${n}${name ? '：' + name : ''}〕`, `[Image ${n}${name ? ': ' + name : ''}]`)));
    if (!art.html) throw new Error(T('文件里没有正文', 'There’s no text in this file'));
    // 先把图片全部备好，再动草稿
    const dir = doc.path.includes('/') ? doc.path.replace(/[^/]*$/, '') : '';
    const get = async (im) => {
      try {
        if (A.isLocal(im.src)) { const f = A.match(dir + im.src, me.files) || A.match(im.src, me.files); if (!f) { im.why = ''; return; } im.file = await toFile(f, im.name); }
        else im.file = await loadPic(im);
      } catch (err) { im.why = err.message || String(err); im.tiny = !!err.tiny; }
    };
    const drop1 = (im) => { im.gone = true; me.left.push([im.name, im.why || T('没找到文件', 'file not found')]); art.html = art.html.replace(`<p>${e(im.mark)}</p>`, ''); art.text = art.text.replace(im.mark, ''); art.images = art.images.filter((x) => x !== im); };
    for (;;) {
      const todo = art.images.filter((im) => !im.file);
      if (!todo.length) break;
      let n = 0;
      const tick = () => { live(me); show({ head: T('正在读图片…', 'Loading images…'), text: [`${n} / ${todo.length}`], bar: n / todo.length, acts: [[T('停止', 'Stop'), () => { me.stop = true; }]] }); };
      tick();
      const q = [...todo];
      await Promise.all([1, 2, 3].map(async () => { while (q.length) { await get(q.shift()); n++; tick(); } }));
      for (const im of art.images.filter((x) => x.tiny)) drop1(im);
      const miss = art.images.filter((im) => !im.file);
      if (!miss.length) break;
      const a = await ask({ pics: true, head: T(`还差 ${miss.length} 张图`, `${miss.length} image${miss.length > 1 ? 's' : ''} missing`), text: [T('选中这些图片，或它们所在的文件夹，也可以直接拖进来。草稿还没有动。', 'Choose these images or the folder they’re in, or drop them here. The draft hasn’t been touched.')], list: miss.slice(0, 40).map((im) => [im.name, im.why]) },
        [[T('选图片', 'Choose images'), 'f', true], [T('选文件夹', 'Choose a folder'), 'd'], [T('不要这些图', 'Leave them out'), 'skip'], [T('取消', 'Cancel'), 'no']]);
      live(me);
      if (a === 'no') { job = null; return show(null); }
      if (a === 'skip') { miss.forEach(drop1); break; }
      const more = Array.isArray(a) ? a : await pick(a === 'd' ? { dir: true } : { accept: IMGS });
      const only = more.filter((f) => PIC.test(f.path) || /^image\//.test(f.file.type));
      me.files.push(...only);
      if (miss.length === 1 && only.length === 1) try { miss[0].file = await toFile(only[0].file, miss[0].name); } catch (err) { miss[0].why = err.message; } // 只差一张、只选了一张：就是它，文件名对不上也行
    }
    live(me);
    if (norm(me.root.textContent) || pics(me.root).length) {
      const ok = await ask({ head: T('这篇草稿里已经有内容', 'This draft already has content'), text: [T('导入会把正文整个换掉。', 'Importing replaces all of the text.')] }, [[T('换掉', 'Replace it'), true, true], [T('取消', 'Cancel'), false]]);
      live(me);
      if (!ok) { job = null; return show(null); }
    }
    const total = art.images.length;
    const prog = (i) => show({ hide: view?.hide, step: total ? `${i}/${total}` : '', head: total && i ? T(`正在放图片 ${i} / ${total}`, `Adding image ${i} of ${total}`) : T('正在放正文…', 'Adding the text…'), text: [T('先别动正文，也别离开这一页。', 'Please don’t edit the text or leave this page yet.')], bar: total ? Math.max(0, i - 1) / total : 0, acts: [[T('停止', 'Stop'), () => { me.stop = true; }]] });
    prog(0);
    const was = me.root.innerHTML;
    try { await putBody(me); } finally { me.wrote = !me.root.isConnected || me.root.innerHTML !== was; }
    const cut = putTitle(art.title);
    for (const [i, im] of art.images.entries()) {
      for (let tries = 0; ;) {
        prog(i + 1);
        try { const el = await putPic(me, im); im.done = true; me.done++; if (im.caption) putCaption(el, im.caption); break; } catch (err) {
          if (err instanceof Stop) throw err;
          if (++tries === 1 && !im.stuck) { await sleep(600); continue; } // 先自己再试一次
          const again = await ask({ head: T(`第 ${i + 1} 张没放成`, `Image ${i + 1} didn’t go in`), cls: 'bad', text: [`${im.name}：${err.message}`, T('位置已经记住了。', 'Its place is remembered.')] }, im.stuck ? [[T('跳过这张', 'Skip it'), false, true]] : [[T('再试一次', 'Try again'), true, true], [T('跳过这张', 'Skip it'), false]]);
          live(me);
          if (!again) { im.gone = true; me.left.push([im.name, err.message]); break; }
        }
      }
    }
    me.over = true;
    const left = me.left;
    show({ keep: true, cls: 'good', head: T('已经放进草稿', 'It’s in your draft'),
      text: [T(`正文${me.done ? `和 ${me.done} 张图` : ''}都放好了，看一遍再自己点「发布」。`, `The text${me.done ? ` and ${me.done} image${me.done > 1 ? 's are' : ' is'}` : ' is'} in place. Look it over, then publish it yourself.`),
        cut && T('标题超过 100 个字，后面的截掉了。', 'The title was over 100 characters, so the end was cut.'), art.lost && T(`有 ${art.lost} 个视频或嵌入内容没带进来。`, `${art.lost} video or embed couldn’t be brought in.`), left.length && T('这几张图没放进去：', 'These images were left out:')],
      list: left, acts: [[T('完成', 'Done'), () => { job = null; show(null); }, true]], cover: { files: art.images.filter((im) => im.done && im.file.type !== 'image/gif').map((im) => im.file), at: -1 } });
    watchSave(me);
  }
  // 图收下了不等于存得下：X 存草稿失败只在左上角变个红字，容易没看见。盯一分钟，存不下就在面板里说
  const saveFailed = () => [...part('header-start')?.querySelectorAll('span') || []].some((x) => { if (x.children.length || !x.textContent.trim()) return false; const [r, g, b] = (getComputedStyle(x).color.match(/[\d.]+/g) || []).map(Number); return r > 180 && g < 110 && b < 110; });
  async function watchSave(me) {
    const good = view;
    let bad = false, n = 0;
    for (const t = Date.now(); Date.now() - t < 60000;) {
      await sleep(700);
      if (job !== me || !host?.isConnected || !XLS.alive()) return;
      n = saveFailed() !== bad ? n + 1 : 0;
      if (n < 3 || good.cover.busy) continue; // 连着两秒都这样才算
      bad = !bad; n = 0;
      show(bad ? { ...good, cls: 'bad', head: T('内容放进去了，但 X 没存下这篇草稿', 'It’s in the editor, but X couldn’t save the draft'),
        text: [T('先别关页面。改动一下正文，X 会再存一次；还是不行，就把最可疑的图删掉再试。', 'Keep this page open. Edit the text and X will try again. If it still fails, remove the image that looks most suspicious.'), ...good.text] } : { ...good, hide: view?.hide });
    }
  }

  // ---------------- 封面 ----------------
  const coverInput = () => [...document.querySelectorAll('input[type=file]')].find((i) => /image\//.test(i.accept) && !/gif|video/.test(i.accept) && !i.closest('form'));
  const coverPics = () => { const t = part('title'), h = part('header-end'); return new Set([...document.querySelectorAll('img')].filter((i) => t && h && (i.compareDocumentPosition(t) & 4) && (h.compareDocumentPosition(i) & 4)).map((i) => i.src)); };
  function drawCover(c, put) {
    const th = $('.th'), say = (t, cls = '') => { const p = $('.cs'); if (!p) return; p.hidden = !t; p.textContent = t; p.className = 'cs ' + cls; };
    const use = async (file, i) => {
      if (c.busy) return;
      c.busy = true; say(T('正在设封面…', 'Setting the cover…'));
      try {
        const f = await toFile(file, file.name), inp = coverInput();
        if (location.pathname !== job?.path) throw new Error(T('文章已经切换', 'You switched to another article'));
        if (!inp) throw new Error(T('找不到 X 的封面入口，请用「添加封面」按钮设', 'Couldn’t find X’s cover control. Use its own “Add cover” button'));
        const was = coverPics(), dt = new DataTransfer();
        dt.items.add(f); inp.files = dt.files;
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        const ok = await until(() => [...coverPics()].some((s) => !was.has(s)), 20000, 200);
        c.at = i; [...th?.children || []].forEach((b, n) => b.classList.toggle('on', n === i));
        say(ok ? T('封面设好了', 'Cover set') : T('已交给 X，看一眼封面出来没有', 'Sent to X. Check that the cover shows up'), ok ? 'good' : '');
      } catch (err) { say(err.message || String(err), 'bad'); } finally { c.busy = false; }
    };
    if (!c.files.length) th.remove(); else c.files.slice(0, 30).forEach((f, i) => { const b = document.createElement('button'), im = document.createElement('img'), u = URL.createObjectURL(f); urls.push(u); im.src = u; im.alt = f.name; b.type = 'button'; b.title = f.name; if (i === c.at) b.className = 'on'; b.append(im); b.onclick = () => use(f, i); th.append(b); });
    put($('.cov .acts'), [[T('用别的图片', 'Use another image'), async () => { const [f] = await pick({ accept: IMGS, one: true }); if (f) use(f.file, -1); }]]);
  }

  // ---------------- 拖文件 ----------------
  const on = () => settings?.xArticle !== false && XLS.alive() && onPage() && !!host?.isConnected;
  const onlyMedia = (dt) => { const it = [...dt.items || []].filter((i) => i.kind === 'file'); return it.length > 0 && it.every((i) => /^(image|video)\//.test(i.type)); };
  const waiting = () => !!job?.answer && job.pics; // 正在等补图片
  const walk = async (en, base, out) => {
    if (out.length > 3000) return;
    if (en.isFile) { const file = await new Promise((r) => en.file(r, () => r(null))); if (file) out.push({ path: base + en.name, file }); return; }
    if (/^(\.|node_modules$)/.test(en.name)) return;
    const rd = en.createReader();
    for (;;) { const l = await new Promise((r) => rd.readEntries(r, () => r([]))); if (!l.length) break; for (const x of l) await walk(x, base + en.name + '/', out); }
  };
  const over = (ev) => { if (on() && ev.dataTransfer?.types?.includes('Files') && (waiting() || !onlyMedia(ev.dataTransfer))) ev.preventDefault(); };
  function drop(ev) {
    if (!on() || !ev.dataTransfer?.types?.includes('Files')) return;
    const files = [...ev.dataTransfer.files], ens = [...ev.dataTransfer.items].filter((i) => i.kind === 'file').map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    if (!waiting() && !files.some((f) => DOC.test(f.name)) && !ens.some((x) => x.isDirectory)) return; // 单独拖图片、视频进来：还是 X 自己处理
    ev.preventDefault(); ev.stopImmediatePropagation();
    (async () => {
      let out = [];
      if (ens.some((x) => x.isDirectory)) for (const x of ens) await walk(x, '', out);
      else out = files.map((file) => ({ path: file.name, file }));
      if (waiting()) job.answer(out); else start(out);
    })();
  }
  window.addEventListener('dragover', over, true);
  window.addEventListener('drop', drop, true);

  // ---------------- 放按钮：X 换页不刷新，盯着顶栏 ----------------
  function sync() {
    if (!settings) return;
    const bar = settings.xArticle !== false && onPage() && body() ? part('header-end') : null;
    if (job && (location.pathname !== job.path || !job.root.isConnected)) { // 离开这篇了：等着回答的问题不等了
      const j = job; j.stop = true; j.answer?.(false);
      if (j.over) job = null;
      show(null);
    }
    if (!bar) { host?.remove(); if (!job && view) show(null); return; }
    for (const o of bar.querySelectorAll('xls-xart')) if (o !== host) o.remove(); // 旧脚本留下的
    if (!host) {
      host = document.createElement('xls-xart');
      host.dataset.gen = GEN;
      const sr = host.attachShadow({ mode: 'open' });
      sr.innerHTML = `<style>${CSS}</style><button class="go" type="button" title="${T('把 .md 或 .html 文章连图片一起放进这篇草稿，不会发布', 'Put a .md or .html article, images included, into this draft. Nothing gets published')}"></button><div class="box" role="dialog" aria-label="${T('导入文章', 'Import an article')}" hidden></div>`;
      $ = (q) => sr.querySelector(q);
      $('.go').onclick = () => { if (view) show(view.hide ? { ...view, hide: false } : busy() || view.keep ? { ...view, hide: true } : (job = null)); else home(); };
      for (const n of ['keydown', 'keyup', 'paste', 'copy', 'mousedown', 'pointerdown', 'click']) host.addEventListener(n, (ev) => ev.stopPropagation()); // 别让 X 的快捷键、点击处理插手
      draw();
    }
    const ref = [...bar.children].find((c) => c !== host && c.tagName !== 'DIV' && getComputedStyle(c).display !== 'none') || null;
    if (host.parentElement !== bar || host.nextElementSibling !== ref) bar.insertBefore(host, ref);
    paint(ref?.tagName === 'A' ? ref : null);
  }
  let pending = false;
  const later = () => { if (!pending) { pending = true; setTimeout(() => { pending = false; if (!XLS.alive()) return destroy(); sync(); }, 250); } };
  const mo = new MutationObserver(later);
  function destroy() {
    mo.disconnect(); host?.remove();
    window.removeEventListener('dragover', over, true); window.removeEventListener('drop', drop, true);
  }
  const api = (XLS.xArticle = { start, destroy });
  XLSI18N.onChange(() => { if (!XLS.alive()) return; if (host && !busy()) { host.remove(); host = null; view = null; job = null; } sync(); });
  try { chrome.storage.onChanged.addListener((c) => { if (c.settings) load(); }); } catch {}
  mo.observe(document.documentElement, { childList: true, subtree: true });
  load();
})();
