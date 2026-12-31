// 把 .md / .html 文章整理成 X 文章编辑器认的样子（只管读懂，不碰页面）。放进编辑器见 xarticle.js
// 思路来自 X Article Bridge（作者「谁是专家」@dboy_yi2025，MIT，见 NOTICE.md）：先放正文、图片处留标记，再逐个换成图片。
// 这里按 2026-12 X 换的新编辑器（Lexical）重写：它认标题（大小两级）、粗斜体、删除线、链接、列表、引用、代码块、分隔线、表格
(() => {
  if (globalThis.XLSArticle) return;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---------------- Markdown → HTML ----------------
  const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;
  const RAW = 'a|b|br|code|del|details|div|em|figcaption|figure|font|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|p|picture|s|small|source|span|strike|strong|sub|summary|sup|table|tbody|td|th|thead|tr|u|ul|blockquote|pre|center|video|iframe|section|article|header|footer|main';
  const RAWTAG = new RegExp(`^</?(?:${RAW})(?=[\\s/>])[^<>]*>`, 'i'), RAWLINE = new RegExp(`^ {0,3}</?(?:${RAW})(?=[\\s/>])`, 'i');
  const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/, ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(?:\s+(.*)|)$/, FENCE = /^( {0,3})(`{3,}|~{3,})\s*([^`]*)$/, HEAD = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
  const ROW = (l) => l.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  const DELIM = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  const width = (s) => s.replace(/\t/g, '    ').length;

  function markdown(source) {
    let text = String(source).replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'), title = '';
    // 开头的 --- 信息块：只取标题
    const fm = text.match(/^---\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/);
    if (fm && /^[\w-]+\s*:/m.test(fm[1])) { title = (fm[1].match(/^title\s*:\s*(.+)$/m)?.[1] || '').trim().replace(/^(['"])(.*)\1$/, '$2'); text = text.slice(fm[0].length); }
    const refs = {};
    let inFence = '';
    text = text.split('\n').filter((l) => {
      const f = l.match(FENCE); if (f) { if (!inFence) inFence = f[2]; else if (f[2][0] === inFence[0] && f[2].length >= inFence.length && !f[3].trim()) inFence = ''; return true; }
      const m = !inFence && l.match(/^ {0,3}\[([^\]^][^\]]*)\]:\s*<?([^\s>]+)>?(?:\s+["'(](.*)["')])?\s*$/);
      if (m) refs[m[1].toLowerCase()] = { url: m[2], t: m[3] || '' };
      return !m;
    }).join('\n');

    const inline = (s) => {
      const held = [], hold = (h) => `\u0000${held.push(h) - 1}\u0000`; // 已经定下来的先收起来，后面的规则碰不到
      const img = (src, t = '') => hold(`<img src="${esc(src)}"${t ? ` title="${esc(t)}"` : ''}>`);
      const TARGET = '\\(\\s*(?:<([^<>\\n]*)>|((?:[^\\s()\\\\]|\\\\.|\\((?:[^\\s()]|\\([^\\s()]*\\))*\\))*))(?:\\s+(?:"([^"]*)"|\'([^\']*)\'))?\\s*\\)';
      const url = (a, b) => (a ?? b ?? '').replace(/\\([()\\])/g, '$1');
      s = s.replace(/\u0000/g, '')
        .replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, _t, c) => hold(`<code>${esc(c.replace(/^ (.*\S.*) $/, '$1'))}</code>`))
        .replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_, p) => img(p.trim()))
        .replace(new RegExp(`!\\[(?:[^\\[\\]]|\\[[^\\]]*\\])*\\]${TARGET}`, 'g'), (_, a, b, t1, t2) => img(url(a, b), t1 || t2))
        .replace(/!\[[^\]]*\]\(\s*([^()<>"\n]+\.(?:png|jpe?g|gif|webp|svg|avif|bmp))\s*\)/gi, (_, p) => img(p.trim())) // 路径里带空格、又没加尖括号的
        .replace(/!\[([^\]]*)\]\[([^\]]*)\]/g, (m, a, id) => { const r = refs[(id || a).toLowerCase()]; return r ? img(r.url, r.t) : m; })
        .replace(/\\([\\`*_{}[\]()#+\-.!~|<>"'$&:])/g, (_, c) => hold(esc(c)))
        .replace(/<(https?:\/\/[^\s<>]+|mailto:[^\s<>]+)>/g, (_, u) => hold(`<a href="${esc(u)}">${esc(u.replace(/^mailto:/, ''))}</a>`))
        .replace(/<\/?[a-z][^<>]*>/gi, (m) => (RAWTAG.test(m) ? hold(m) : m))
        .replace(/<!--[\s\S]*?-->/g, '');
      s = s.replace(/&(?!(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const link = (t, u) => `${hold(`<a href="${esc(u)}">`)}${t}${hold('</a>')}`;
      s = s.replace(new RegExp(`\\[((?:[^\\[\\]]|\\[[^\\]]*\\])*)\\]${TARGET.replace('[^<>\\n]*', '(?:(?!&gt;).)*').replace('<(', '&lt;(').replace(')>', ')&gt;')}`, 'g'), (_, t, a, b) => link(t, url(a, b).replace(/&amp;/g, '&')))
        .replace(/\[([^\]]+)\]\[([^\]]*)\]/g, (m, t, id) => { const r = refs[(id || t).toLowerCase()]; return r ? link(t, r.url) : m; })
        .replace(/https?:\/\/[^\s<>\u0000\u2e80-\uffff]+/g, (u) => { const end = u.match(/(?:[.,;:!?'"*_~]|&gt;|\)(?![^(]*\())+$/)?.[0] || ''; const x = u.slice(0, u.length - end.length); return hold(`<a href="${x}">${x}</a>`) + end; });
      const W = '[\\p{L}\\p{N}]';
      s = s.replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, '<strong><em>$1</em></strong>').replace(/\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)/g, '<strong>$1</strong>')
        .replace(new RegExp(`(?<!${W}|_)__(?=\\S)([\\s\\S]*?\\S)__(?!${W}|_)`, 'gu'), '<strong>$1</strong>')
        .replace(/(?<![*\d])\*(?=[^\s*])([^*]*?[^\s*])\*(?!\*)/g, '<em>$1</em>')
        .replace(new RegExp(`(?<!${W}|_)_(?=[^\\s_])([^_]*?[^\\s_])_(?!${W}|_)`, 'gu'), '<em>$1</em>')
        .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<s>$1</s>').replace(/==(?=\S)([^=\n]*?\S)==/g, '$1');
      for (let i = 0; i < 4 && s.includes('\u0000'); i++) s = s.replace(/\u0000(\d+)\u0000/g, (_, n) => held[n]);
      return s;
    };
    // 段落里的换行：行尾两个空格或反斜杠才真换行；中文之间直接接上，不多出空格
    const join = (ls) => ls.reduce((a, l, i) => {
      if (!i) return l.trimStart();
      const p = ls[i - 1], cur = l.trimStart();
      if (/ {2,}$|\\$/.test(p)) return a.replace(/\s*\\?$/, '') + '<br>' + cur;
      a = a.trimEnd();
      return a + (CJK.test(a.at(-1) || '') && CJK.test(cur[0] || '') ? '' : ' ') + cur;
    }, '').trimEnd();

    const blocks = (lines, deep = 0) => {
      const out = [];
      let para = [];
      const flush = () => { if (para.length) out.push(`<p>${inline(join(para))}</p>`); para = []; };
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (!l.trim()) { flush(); continue; }
        const f = l.match(FENCE);
        if (f) {
          flush();
          const code = [], close = new RegExp(`^ {0,3}${f[2][0]}{${f[2].length},}\\s*$`);
          for (i++; i < lines.length && !close.test(lines[i]); i++) code.push(lines[i].replace(new RegExp(`^ {0,${f[1].length}}`), ''));
          out.push(`<pre data-language="${esc(f[3].trim().split(/[\s{]/)[0])}">\n${esc(code.join('\n'))}</pre>`);
          continue;
        }
        const h = l.match(HEAD);
        if (h) { flush(); if (h[2]) out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue; }
        if (para.length && /^ {0,3}(=+|-+)\s*$/.test(l)) { const n = l.includes('=') ? 1 : 2; out.push(`<h${n}>${inline(join(para))}</h${n}>`); para = []; continue; }
        if (HR.test(l)) { flush(); out.push('<hr>'); continue; }
        if (/^ {0,3}>/.test(l)) {
          flush();
          const q = [];
          for (; i < lines.length && lines[i].trim() && (/^ {0,3}>/.test(lines[i]) || !(HEAD.test(lines[i]) || FENCE.test(lines[i]) || HR.test(lines[i]) || ITEM.test(lines[i]))); i++) q.push(lines[i].replace(/^ {0,3}> ?/, ''));
          i--;
          out.push(`<blockquote>${deep < 8 ? blocks(q.map((x) => x.replace(/^\s*\[!(\w+)\][-+]?\s*/, '')), deep + 1) : esc(q.join(' '))}</blockquote>`);
          continue;
        }
        const it = l.match(ITEM);
        if (it && (!para.length || /^([-*+]|1[.)])$/.test(it[2])) && (it[3] || !para.length)) {
          flush();
          const base = width(it[1]), ord = /\d/.test(it[2]), items = [];
          for (; i < lines.length; i++) {
            const m = lines[i].match(ITEM), ind = width(lines[i].match(/^\s*/)[0]);
            const at = items.at(-1);
            if (m && !HR.test(lines[i]) && (ind < base + 2 || (at && ind < at.pad && ind < base + 4))) {
              if (/\d/.test(m[2]) !== ord || (at && ind < base)) break;
              items.push({ pad: ind + width(m[2]) + 1, ls: [m[3] || ''] });
            } else if (!lines[i].trim()) {
              const nx = lines.slice(i + 1).find((x) => x.trim());
              if (nx === undefined || !(width(nx.match(/^\s*/)[0]) >= base + 2 || (ITEM.test(nx) && !HR.test(nx) && width(nx.match(/^\s*/)[0]) >= base))) break;
              at.ls.push('');
            } else if (ind >= base + 2 || (at.ls.at(-1) && !(HEAD.test(lines[i]) || FENCE.test(lines[i]) || HR.test(lines[i]) || /^ {0,3}>/.test(lines[i])))) {
              let cut = Math.min(ind, at.pad), x = lines[i].replace(/\t/g, '    ');
              at.ls.push(x.slice(cut));
            } else break;
          }
          i--;
          const n = parseInt(it[2], 10);
          out.push(`<${ord ? `ol start="${n}"` : 'ul'}>${items.map(({ ls }) => {
            const task = ls[0].match(/^\[([ xX])\]\s+(.*)$/);
            if (task) ls = [(task[1] === ' ' ? '☐ ' : '☑ ') + task[2], ...ls.slice(1)];
            return `<li>${deep < 8 ? blocks(ls, deep + 1) : esc(ls.join(' '))}</li>`;
          }).join('')}</${ord ? 'ol' : 'ul'}>`);
          continue;
        }
        if (l.includes('|') && DELIM.test(lines[i + 1] || '') && ROW(l).length === ROW(lines[i + 1]).length) {
          flush();
          const head = ROW(l), body = [];
          for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes('|'); i++) body.push(ROW(lines[i]));
          i--;
          const tr = (cs, t) => `<tr>${head.map((_, k) => `<${t}>${inline(cs[k] || '')}</${t}>`).join('')}</tr>`;
          out.push(`<table>${tr(head, 'th')}${body.map((r) => tr(r, 'td')).join('')}</table>`);
          continue;
        }
        if (!para.length && RAWLINE.test(l) && !/^ {0,3}<(a|b|i|s|u|em|strong|code|span|font|mark|kbd|sub|sup|small|del|ins)\b/i.test(l)) { // 直接写的 HTML：原样留着，后面统一清理
          const raw = [];
          for (; i < lines.length && lines[i].trim(); i++) raw.push(lines[i]);
          i--;
          out.push(raw.join('\n'));
          continue;
        }
        para.push(l);
      }
      flush();
      return out.join('\n');
    };
    return { title, html: blocks(text.split('\n')) };
  }

  // ---------------- HTML → 编辑器认的块，图片换成标记 ----------------
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'NAV', 'BUTTON', 'SELECT', 'TEXTAREA', 'SVG', 'svg', 'CANVAS', 'HEAD', 'OBJECT', 'LINK', 'META', 'TITLE']);
  const INLINE = new Set(['A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'CODE', 'DEL', 'DFN', 'EM', 'FONT', 'I', 'INS', 'KBD', 'LABEL', 'MARK', 'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRIKE', 'STRONG', 'SUB', 'SUP', 'TIME', 'TT', 'U', 'VAR', 'WBR', 'PICTURE', 'INPUT']);
  const MARK = { B: 'strong', STRONG: 'strong', EM: 'em', I: 'em', CITE: 'em', DEL: 's', S: 's', STRIKE: 's' };
  const href = (u) => { try { const x = new URL(u); return ['http:', 'https:', 'mailto:'].includes(x.protocol) ? x.href : ''; } catch { return ''; } };
  const nameOf = (src) => { let n = /^data:/i.test(src) ? '' : src.split(/[?#]/)[0].split(/[/\\]/).pop(); try { n = decodeURIComponent(n); } catch {} return n; };

  /** @returns {{title, html, images: [{mark, src, name, caption}], lost: number, text}} */
  function build(source, title = '', label = (n, name) => `〔图${n}${name ? '·' + name : ''}〕`) {
    const doc = new DOMParser().parseFromString(source, 'text/html');
    const heads = [...doc.body.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter((h) => h.textContent.trim());
    // 第一个一级标题当文章标题，正文里不再重复；没有就用信息块、网页标题
    const first = heads.find((h) => h.tagName === 'H1');
    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const ttl = clean(first?.textContent) || clean(title) || clean(doc.title);
    const levels = [...new Set(heads.filter((h) => h !== first).map((h) => +h.tagName[1]))].sort();
    const images = [], out = [];
    let lost = 0, cur = '', box = null; // box：正在攒的引用 / 列表 / 标题 / 单元格；图片、代码块插进来时先把它收掉再接着攒
    const blank = (h) => !h.replace(/<br>/g, '').replace(/<[^>]+>/g, '').replace(/&nbsp;|\s/g, '');
    const tidy = (h) => h.replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/g, '').replace(/\s*<br>\s*/g, '<br>');
    const flush = () => {
      const h = tidy(cur); cur = '';
      if (blank(h)) return;
      if (box) box.parts.push(h); else out.push(`<p>${h}</p>`);
    };
    const shut = () => { // 收掉外层，返回接着攒时要用的
      flush();
      const b = box;
      if (!b) return;
      if (b.kind === 'quote' && b.parts.length) out.push(`<blockquote>${b.parts.map((p) => `<p>${p}</p>`).join('')}</blockquote>`);
      if (b.kind === 'list') { item(b); if (b.items.length) { out.push(`<${b.ord ? `ol${b.n > 1 ? ` start="${b.n}"` : ''}` : 'ul'}>${b.items.map((x) => `<li>${x}</li>`).join('')}</${b.ord ? 'ol' : 'ul'}>`); b.n += b.items.length; b.items = []; } }
      if (b.kind === 'head' && b.parts.length) out.push(`<${b.tag}>${b.parts.join(' ')}</${b.tag}>`);
      b.parts = [];
    };
    const item = (b) => { if (b.parts.length) b.items.push(b.parts.join('<br>')); b.parts = []; };
    const cut = (block) => { // 列表、引用中间来了一张图：在这里断开，图放中间。表格不断开，图放到表格后面
      if (box?.kind === 'cell') { flush(); box.after.push(block); return; }
      shut(); out.push(block);
    };
    const within = (b, fn) => { const up = box; box = b; fn(); shut(); box = up; };

    const image = (el, cap) => {
      let src = (el.getAttribute('src') || '').trim();
      if (!src || /^data:image\/(gif|svg)[^,]{0,40},.{0,400}$/i.test(src)) src = (el.getAttribute('data-src') || el.getAttribute('data-original') || el.getAttribute('data-lazy-src') || (el.getAttribute('srcset') || el.closest('picture')?.querySelector('source[srcset]')?.getAttribute('srcset') || '').split(/\s*,\s+|\s+/)[0] || src).trim();
      if (!src || (+el.getAttribute('width') === 1 && +el.getAttribute('height') === 1)) return;
      if (/^\/\//.test(src)) src = 'https:' + src;
      const name = nameOf(src), n = images.length + 1;
      const mark = label(n, name.replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N} _-]+/gu, ' ').trim().slice(0, 24));
      images.push({ n, mark, src, name: name || `image-${n}`, caption: clean(cap || el.getAttribute('title')) });
      cut(`<p>${esc(mark)}</p>`);
    };
    const walk = (node, marks) => {
      if (node.nodeType === 3) {
        const t = node.data.replace(/[\t\n\r\f ]+/g, ' ');
        if (t) cur += t === ' ' ? ' ' : marks.reduceRight((h, m) => `<${m[0]}>${h}</${m[1]}>`, esc(t));
        return;
      }
      if (node.nodeType !== 1 || SKIP.has(node.tagName) || node === first || node.hidden || /display\s*:\s*none/i.test(node.getAttribute('style') || '')) return;
      const tag = node.tagName, kids = (m = marks) => { for (const c of [...node.childNodes]) walk(c, m); };
      if (tag === 'BR') { cur += '<br>'; return; }
      if (tag === 'IMG') return image(node);
      if (tag === 'INPUT') { if (node.type === 'checkbox') cur += node.hasAttribute('checked') ? '☑ ' : '☐ '; return; }
      if (tag === 'A') { const u = href(node.getAttribute('href') || ''); return kids(u && !marks.some((m) => m[1] === 'a') ? [[`a href="${esc(u)}"`, 'a'], ...marks] : marks); }
      if (INLINE.has(tag)) { const m = MARK[tag]; return kids(m && !marks.some((x) => x[1] === m) ? [...marks, [m, m]] : marks); }
      flush();
      if (/^H[1-6]$/.test(tag)) { if (box) { kids(marks); flush(); return; } return within({ kind: 'head', tag: +tag[1] === levels[0] ? 'h1' : 'h2', parts: [] }, () => kids([])); }
      if (tag === 'HR') { if (box?.kind !== 'cell') cut('<hr>'); return; }
      if (tag === 'PRE') {
        for (const b of node.querySelectorAll('br')) b.replaceWith('\n');
        const code = node.textContent.replace(/^\n|\s+$/g, ''), c = node.querySelector('code');
        const lang = (node.dataset.language || node.dataset.lang || `${c?.className || ''} ${node.className}`.match(/(?:language|lang)-([\w+#-]+)/)?.[1] || '').toLowerCase();
        if (code.trim()) cut(`<pre${lang ? ` data-language="${esc(lang)}"` : ''}>${esc(code)}</pre>`);
        return;
      }
      if (tag === 'BLOCKQUOTE' && !box) return within({ kind: 'quote', parts: [] }, () => kids([]));
      if (tag === 'UL' || tag === 'OL') {
        if (box) { // 列表里套的列表：X 只有一层，内层接着排成同级；引用里的列表排成带点的行
          let k = +node.getAttribute('start') || 1;
          for (const li of node.children) { if (box.kind === 'list') item(box); else cur += tag === 'OL' ? `${k++}. ` : '• '; walk(li, []); flush(); }
          return;
        }
        return within({ kind: 'list', ord: tag === 'OL', n: +node.getAttribute('start') || 1, parts: [], items: [] }, () => { for (const li of node.childNodes) { flush(); item(box); walk(li, []); } });
      }
      if (tag === 'TABLE') {
        const rows = [...node.rows].map((r) => [...r.cells]).filter((r) => r.length);
        if (box || rows.flat().length < 2 || node.querySelector('table')) { for (const c of rows.flat()) { for (const k of [...c.childNodes]) walk(k, marks); flush(); } return; }
        const n = Math.max(...rows.map((r) => r.length)), after = [];
        const cell = (c) => { const b = { kind: 'cell', parts: [], after }; box = b; if (c) for (const k of [...c.childNodes]) walk(k, []); flush(); box = null; return b.parts.join('<br>'); };
        const html = rows.map((r) => `<tr>${Array.from({ length: n }, (_, i) => { const t = r[i]?.tagName === 'TH' ? 'th' : 'td'; return `<${t}>${cell(r[i])}</${t}>`; }).join('')}</tr>`).join('');
        const cap = node.caption && clean(node.caption.textContent);
        if (cap) out.push(`<p>${esc(cap)}</p>`);
        out.push(`<table>${html}</table>`, ...after);
        return;
      }
      if (tag === 'FIGURE') {
        const pics = node.querySelectorAll('img'), cap = node.querySelector('figcaption');
        if (pics.length === 1 && cap && !cap.contains(pics[0]) && !node.querySelector('table,pre,video,iframe')) { image(pics[0], cap.textContent); return; } // 图说明放进 X 图片自己的说明栏
      }
      if (tag === 'VIDEO' || tag === 'IFRAME' || tag === 'AUDIO' || tag === 'EMBED') {
        const u = href(node.getAttribute('src') || node.querySelector?.('source')?.getAttribute('src') || '');
        if (u && tag !== 'EMBED') { cur += `<a href="${esc(u)}">${esc(u)}</a>`; flush(); } else lost++;
        return;
      }
      kids(); flush();
    };
    for (const c of [...doc.body.childNodes]) walk(c, []);
    flush();
    const html = out.join('');
    return { title: ttl, html, images, lost, text: new DOMParser().parseFromString(html, 'text/html').body.textContent };
  }

  const parse = (name, source, label) => {
    if (/\.html?$/i.test(name)) return build(source, '', label);
    const m = markdown(source);
    return build(m.html, m.title, label);
  };

  // ---------------- 本地图片对上文件 ----------------
  const norm = (s) => { try { s = decodeURIComponent(s); } catch {} return s.normalize('NFC').replace(/\\/g, '/').replace(/[?#].*$/, '').replace(/^(file:\/\/)?\/*/, '').replace(/^(\.\.?\/)+/, '').toLowerCase(); };
  const isLocal = (src) => !/^(https?:|data:)/i.test(src);
  /** files: [{ path, file }]；路径从后往前对，对不上再看文件名（重名就算没找到，不乱猜） */
  function match(src, files) {
    const p = norm(src), one = (a) => (a.length === 1 ? a[0].file : null);
    const full = files.filter((f) => { const q = norm(f.path); return q === p || q.endsWith('/' + p) || p.endsWith('/' + q); });
    return one(full) || (full.length ? null : one(files.filter((f) => norm(f.path).split('/').pop() === p.split('/').pop())));
  }
  globalThis.XLSArticle = { markdown, build, parse, match, isLocal, esc };
})();
