// 「译」按钮 + 视频上的字幕（原文一行、译文一行，位置固定；一块意群整块出现）
// 任何网站都能用：字幕层按视频本身的位置和大小摆放；X、YouTube、B 站把按钮放进播放器控制栏，其他网站鼠标移到视频上时浮在右上角
// 都放在 Shadow DOM 里，不受网页样式影响
(() => {
  const XLS = globalThis.XLS;
  const FONT_FAMILY = '-apple-system, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif';

  const SUB_CSS = `
  :host { all: initial; }
  .root { position: absolute; inset: 0; pointer-events: none; font-family: ${FONT_FAMILY}; }
  .menu { position: absolute; right: 12px; bottom: 56px; z-index: 2; pointer-events: auto; min-width: 220px; max-width: min(360px, 90%);
    max-height: 70%; overflow: auto; padding: 6px; border-radius: 10px; background: rgba(20,20,22,.94); color: #fff;
    box-shadow: 0 6px 24px rgba(0,0,0,.45); font-size: 13px; line-height: 1.35; }
  .menu .hd { padding: 4px 8px 6px; font-size: 12px; opacity: .65; }
  .menu button { display: block; width: 100%; text-align: left; border: 0; background: none; color: inherit; font: inherit; padding: 6px 8px; border-radius: 6px; cursor: pointer; }
  .menu button:hover { background: rgba(255,255,255,.1); }
  .menu button.on { background: rgba(29,155,240,.25); }
  .menu .why { display: block; font-size: 11px; color: #f5b400; margin-top: 1px; }
  .menu .sub { display: block; font-size: 11px; opacity: .55; margin-top: 1px; }
  .menu .ft { padding: 6px 8px 2px; font-size: 11px; opacity: .55; }
  .subs { position: absolute; left: 0; right: 0; display: none; flex-direction: column; align-items: center; gap: 3px; }
  .subs.show { display: flex; }
  .line { max-width: 94%; box-sizing: border-box; padding: 1px 10px 2px; border-radius: 5px; background: rgba(0,0,0,.66);
    color: #fff; line-height: 1.35; text-shadow: 0 1px 2px rgba(0,0,0,.55);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* 原文、译文两行的位置固定：暂时没字的那行也占着高度（看不见），另一行不会上下跳 */
  .line.hide { visibility: hidden; }
  /* 用户点了「字」藏字幕：只藏原文、译文两行，提示消息照常显示 */
  .subs.muted .src, .subs.muted .tgt { display: none !important; }
  .msg:empty { display: none; }
  .src { color: rgba(255,255,255,.92); }
  .tgt { color: #ffe39a; font-weight: 600; transition: opacity .2s, color .2s; }
  /* 新一句的原文先出来了、译文还没到：上一句的译文留着，变暗 */
  .tgt.dim { opacity: .38; color: #cfc6a8; }
  /* 多人说话：每个人一种颜色（左边一道色条） */
  .line[data-spk] { border-left: 3px solid var(--spk); padding-left: 8px; }
  .main.src { color: #fff; font-weight: 500; }
  .msg { color: #ffd27a; white-space: normal; }
  .subs { transition: opacity .1s linear, bottom .22s ease; }
  /* 换块时整块轻轻淡入 */
  .swap { animation: xin .12s ease-out; }
  @keyframes xin { from { opacity: .25; } to { opacity: 1; } }
  `;

  const BTN_CSS = `
  :host { all: initial; display: flex; align-items: center; height: 100%; }
  .btn { position: relative; display: flex; align-items: center; justify-content: center; cursor: pointer; border: none; margin: 0;
    height: 36px; min-width: 36px; padding: 0 9px; border-radius: 999px; background: transparent; color: #fff;
    font: 600 15px/1 ${FONT_FAMILY}; transition: background .15s, opacity .2s; }
  .btn:hover { background: rgba(255,255,255,.12); }
  .btn:focus-visible { outline: 2px solid #1d9bf0; outline-offset: -2px; }
  .lbl { white-space: nowrap; letter-spacing: .5px; }
  .dot { position: absolute; top: 7px; right: 6px; width: 7px; height: 7px; border-radius: 50%; background: transparent; }
  .connecting .dot { background: #f5b400; animation: blink 1s infinite; }
  .live .dot { background: #ff3b30; animation: blink 1.2s infinite; }
  .cached .dot { background: #34c759; }
  .prefetch .dot { background: #34c759; animation: blink 1s infinite; }
  .paused .dot { background: #9aa0a6; }
  .err .dot { background: #f5b400; }
  .on .lbl { color: #fff; text-shadow: 0 0 6px rgba(29,155,240,.9); }
  /* 没有控制栏可放：浮在视频右上角，鼠标移到视频上才出现（已开启时一直显示） */
  :host(.floating) .btn { background: rgba(15,15,15,.62); height: 28px; min-width: 28px; font-size: 13px; padding: 0 9px; opacity: 0; }
  :host(.floating.hover) .btn, :host(.floating) .btn.on { opacity: 1; }
  @keyframes blink { 50% { opacity: .3; } }
  /* 「字」：开启翻译后才出现；点一下只藏字幕，翻译和保存照常 */
  .eye { display: none; font-size: 13px; min-width: 30px; padding: 0 6px; }
  .eye.vis { display: flex; }
  .eye.muted .lbl { text-decoration: line-through; opacity: .55; text-shadow: none; }
  /* 「同」：听声音翻译时才出现；默认关（打叉），点开后播放译文语音、原声压低 */
  .dub { display: none; font-size: 13px; min-width: 30px; padding: 0 6px; }
  .dub.vis { display: flex; }
  .dub.off .lbl { text-decoration: line-through; opacity: .55; text-shadow: none; }
  /* 现在用的模型：小字，点开能手动换 */
  .mdl { display: none; height: 22px; min-width: 0; max-width: 132px; padding: 0 7px; margin: 0 2px; font: 500 11px/1 ${FONT_FAMILY};
    border: 1px solid rgba(255,255,255,.35); opacity: .8; }
  .mdl.vis { display: flex; }
  .mdl:hover { opacity: 1; }
  .mdl .lbl { overflow: hidden; text-overflow: ellipsis; letter-spacing: 0; }
  :host(.floating) .mdl { height: 22px; }
  `;

  // 各网站播放器控制栏里放按钮的位置：在视频附近找，返回 { group, before, root }
  // 只在对应的网站用（不然普通网站的"设置"按钮也会被当成控制栏）；本机测试页按 X 的结构
  const HOST = location.hostname.replace(/^www\./, '');
  const SITE = /(^|\.)(x|twitter)\.com$/.test(HOST) || HOST === 'localhost' ? 'x'
    : /(^|\.)youtube(-nocookie)?\.com$/.test(HOST) ? 'yt'
    : /(^|\.)bilibili\.com$/.test(HOST) ? 'bili' : '';
  const ALL_SLOTS = {
    // X：放在设置（齿轮）按钮左边
    // 2026-12 起齿轮叫「视频设置」，外面还多包了两层 div：往上找到横排的那一行，放在齿轮那一格前面
    // 2026-12-11 起帖子头部"翻译自 英语 · 显示原文"后面多了个「关于自动翻译」齿轮，图标也是 icon-settings：
    // 只认落在视频画面里的齿轮（播放器控制栏盖在视频上），不然控制栏收起时按钮会跑到帖子头部
    x: (root) => {
      const v = root.querySelector('video');
      const vr = v && v.getBoundingClientRect();
      const inPlayer = (b) => {
        if (!vr || !vr.width) return true;
        const r = b.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        return r.width > 0 && cx >= vr.left && cx <= vr.right && cy >= vr.top - 4 && cy <= vr.bottom + 4;
      };
      const btn = [...root.querySelectorAll('svg[data-icon="icon-settings"]'),
        ...root.querySelectorAll('button[aria-label="视频设置"], button[aria-label="Video settings"], button[aria-label="影片設定"], button[aria-label="設定"], button[aria-label="设置"], button[aria-label="Settings"]')]
        .map((el) => el.closest('button')).find((b) => b && inPlayer(b));
      if (!btn || !btn.parentElement) return null;
      let cell = btn;
      for (let i = 0; i < 4 && cell.parentElement && cell.parentElement !== root; i++) {
        const p = cell.parentElement;
        if (p.children.length > 1 && getComputedStyle(p).flexDirection === 'row') return { group: p, before: cell };
        cell = p;
      }
      return { group: btn.parentElement, before: btn.parentElement.firstChild };
    },
    // YouTube：右侧控制区，放在字幕按钮前面
    yt: (root) => {
      const g = root.querySelector('.ytp-right-controls-left') || root.querySelector('.ytp-right-controls');
      if (!g) return null;
      const cc = g.querySelector(':scope > .ytp-subtitles-button');
      return { group: g, before: cc || g.firstChild };
    },
    // B 站：右侧控制区，放在字幕按钮前面
    bili: (root) => {
      const g = root.querySelector('.bpx-player-control-bottom-right');
      if (!g) return null;
      return { group: g, before: g.querySelector(':scope > .bpx-player-ctrl-subt') || g.firstChild };
    },
  };
  // 本机测试页也要能测 YouTube 结构
  const SLOTS = SITE === 'x' && HOST === 'localhost' ? [ALL_SLOTS.yt, ALL_SLOTS.x] : SITE ? [ALL_SLOTS[SITE]] : [];
  function findControlGroup(video) {
    let el = video.parentElement;
    for (let i = 0; i < 6 && el && el !== document.body; i++, el = el.parentElement) {
      if (el.querySelectorAll('video').length > 1) return null; // 往上找到别的视频了：不是这个播放器
      for (const slot of SLOTS) {
        const r = slot(el);
        if (r) return { ...r, root: el };
      }
    }
    return null;
  }

  // 字幕层挂在哪：从视频往上，第一个"把视频整个包住"的元素（YouTube 视频的父节点高度是 0，不能直接用）
  // 视频已经被网页移走（X 的时间线划走后会删掉 <video>）时返回 null
  function pickContainer(video) {
    if (!video.isConnected) return null;
    const vr = video.getBoundingClientRect();
    // 藏在 Shadow DOM 里的播放器（BBC）：外壳一层套一层，视频可能直接贴在外壳里、没有父元素，控制栏、广告又在别的外壳里盖在上面。
    // 挂到最外面那层、大小和视频差不多的外壳里，才不会被盖住
    let shell = null;
    for (let r = video.getRootNode(); r instanceof ShadowRoot; r = r.host.getRootNode()) {
      const h = r.host.getBoundingClientRect();
      if (h.width >= vr.width - 2 && h.height >= vr.height - 2 && h.width <= vr.width * 1.2 && h.height <= vr.height * 1.2 + 120) shell = r;
    }
    if (shell || !video.parentElement) return shell || video.parentNode;
    let el = video.parentElement;
    for (let i = 0; i < 4 && el && el !== document.body; i++, el = el.parentElement) {
      const r = el.getBoundingClientRect();
      if (r.width >= vr.width - 2 && r.height >= vr.height - 2) return el;
    }
    return video.parentElement;
  }

  const SPK_COLORS = ['#4fc3f7', '#ffb74d', '#81c784', '#f48fb1', '#b39ddb', '#e0e0e0'];
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  class Overlay {
    constructor(video, onToggle) {
      this.video = video;

      // 字幕层
      this.host = document.createElement('xls-overlay');
      this.host.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483000;display:block;';
      const sr = this.host.attachShadow({ mode: 'open' });
      sr.innerHTML = `<style>${SUB_CSS}</style>
        <div class="root">
          <div class="subs"><div class="line src hide">&nbsp;</div><div class="line tgt hide">&nbsp;</div><div class="line msg"></div></div>
        </div>`;
      this.root = sr.querySelector('.root');
      this.subs = sr.querySelector('.subs');
      this.els = { src: sr.querySelector('.src'), tgt: sr.querySelector('.tgt') };
      this.msgEl = sr.querySelector('.msg');
      this.container = pickContainer(video) || document.documentElement;
      this.container.appendChild(this.host);

      // 按钮（单独一个宿主，方便挪进控制栏）
      this.btnHost = document.createElement('xls-btn');
      const bs = this.btnHost.attachShadow({ mode: 'open' });
      bs.innerHTML = `<style>${BTN_CSS}</style><button class="btn main" type="button"><span class="lbl"></span><span class="dot"></span></button><button class="btn eye" type="button"><span class="lbl"></span></button><button class="btn dub off" type="button"><span class="lbl"></span></button><button class="btn mdl" type="button"><span class="lbl"></span></button>`;
      this.btn = bs.querySelector('.main');
      this.lbl = this.btn.querySelector('.lbl');
      this.eye = bs.querySelector('.eye');
      this.muted = false;
      this.dubBtn = bs.querySelector('.dub');
      this.dub = false;        // 「同」开着没有
      this.onDub = null;       // 会话接管：(on) => …
      this.mdlBtn = bs.querySelector('.mdl');
      this.model = null;       // 现在用的模型 { label, tip, menu: [{ i, name, tier, on, bad }] | null }
      this.onPick = null;      // 会话接管：手动换到第 i 个
      this.mdlBtn.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); if (e.isTrusted) this._toggleMenu(); });
      this.dubBtn.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); if (e.isTrusted) this.setDub(!this.dub, true); });
      this.eye.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); if (e.isTrusted) this.setMuted(!this.muted); });
      // 只认真实的鼠标点击：网页脚本伪造的点击不能替你开启翻译（会扣费）
      this.btn.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); if (e.isTrusted) onToggle(); });
      // 不让点击穿透到播放器（否则会暂停或打开大图）
      ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'keydown'].forEach((t) => this.btnHost.addEventListener(t, (e) => e.stopPropagation()));

      // 有的播放器收起控制栏时把整栏删掉、显示时重画（X）：盯着播放器，控制栏一出来就马上把按钮放回去
      this.everInBar = false;
      this.floatOk = false;
      this.mo = new MutationObserver(() => this.placeButton());
      this.observed = this.container;
      this.mo.observe(this.container, { childList: true, subtree: true });
      // 等一会儿还没见过控制栏，才让按钮浮在视频上
      this._floatT = setTimeout(() => { this.floatOk = true; this.placeButton(); }, 2500);
      this.placeButton();

      this.pres = null;                        // 实时字幕的展示器（presenter.js）
      this.rendered = { src: '', tgt: '' };   // 现在看得见的字
      this.renderKey = { src: '', tgt: '' };
      this.chv = 0;                            // 量宽器版本：窗口大小变了，块要重新切
      this.layoutKey = '';
      this.raf = 0;
      this.hover = false;
      this.barAt = 0;                          // 上次查控制栏的时间（查得太勤费性能）
      this.barShown = true;
      this.setState('off');
    }

    // 有控制栏就放进控制栏；从来没见过控制栏，才浮在视频右上角
    placeButton() {
      const found = findControlGroup(this.video);
      if (found) {
        this.everInBar = true;
        // 控制栏在字幕层容器外面的话，改为盯着更大的那一层，控制栏重画时才能马上发现
        if (found.root !== this.observed && found.root.contains(this.observed)) {
          this.mo.disconnect();
          this.observed = found.root;
          this.mo.observe(found.root, { childList: true, subtree: true });
        }
        // 放在 before 前面（before 已经是按钮自己，说明已经在位）
        const before = found.before && found.before.parentElement === found.group ? found.before : null;
        if (before !== this.btnHost && (this.btnHost.parentElement !== found.group || this.btnHost.nextSibling !== before)) {
          found.group.insertBefore(this.btnHost, before);
        }
        this.btnHost.classList.remove('floating');
        this.btnHost.style.cssText = '';
      } else if (!this.everInBar && this.floatOk && !this.btnHost.isConnected) {
        this.btnHost.classList.add('floating');
        this.btnHost.style.cssText = 'position:absolute;right:10px;top:10px;height:auto;pointer-events:auto;';
        this.root.appendChild(this.btnHost);
      }
    }

    /** 鼠标在不在视频上（浮动按钮只在这时出现）；出现前先按视频现在的位置重新对齐 */
    setHover(on) {
      if (on && this.btnHost.classList.contains('floating')) this._layout();
      this.btnHost.classList.toggle('hover', !!on);
      if (!!on !== this.hover) { this.hover = !!on; this.barAt = 0; if (this.subs.classList.contains('show')) this._layout(); }
    }

    /** 播放器的控制栏（进度条）现在露没露出来：露着时字幕要在它上面，收起了字幕就往下挪 */
    _controlsShown() {
      const v = this.video;
      if (SITE === 'yt' && HOST !== 'localhost') {
        const p = v.closest('.html5-video-player');
        if (p) return !p.classList.contains('ytp-autohide') && !p.classList.contains('ytp-hide-controls');
      }
      if (SITE === 'bili') {
        const c = v.closest('.bpx-player-container');
        if (c && c.hasAttribute('data-ctrl-hidden')) return c.getAttribute('data-ctrl-hidden') !== 'true';
      }
      if (SITE) {
        // X 收起控制栏时整栏删掉；别的网站可能是变透明：从按钮那组往上看透明度
        const f = findControlGroup(v);
        if (!f) return false;
        let op = 1;
        for (let el = f.group; el && el !== f.root.parentElement; el = el.parentElement) {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') return false;
          op *= Number(cs.opacity);
        }
        const r = f.group.getBoundingClientRect();
        return op > 0.3 && r.height > 0;
      }
      // 不认识的网站：多数播放器在鼠标移上去或暂停时才露出控制栏
      return this.hover || v.paused;
    }

    applySettings(s) {
      this.settings = s;
      this.layoutKey = '';
      this._layout();
    }

    // 字幕层对齐视频；字号随视频大小变化
    _layout() {
      const v = this.video;
      if (this.host.parentNode !== this.container || !this.container.isConnected) {
        const c = pickContainer(v);
        if (!c) return; // 视频已经不在页面上了（content.js 稍后会把它拆掉）
        this.container = c;
        this.container.appendChild(this.host);
      }
      // 对齐视频本身的位置和大小（相对字幕层的定位父元素）
      const vr = v.getBoundingClientRect();
      const op = this.host.offsetParent || document.documentElement;
      const or = op.getBoundingClientRect();
      // 定位父元素带 transform: scale(...) 时，屏幕上的尺寸要换算回它自己的坐标
      const sx = op.offsetWidth ? or.width / op.offsetWidth : 1, sy = op.offsetHeight ? or.height / op.offsetHeight : 1;
      const k = (n, f) => (f > 0.01 ? n / f : n);
      const left = k(vr.left - or.left, sx) - op.clientLeft + op.scrollLeft;
      const top = k(vr.top - or.top, sy) - op.clientTop + op.scrollTop;
      const st = this.host.style;
      const px = (n) => Math.round(n) + 'px';
      if (st.left !== px(left)) st.left = px(left);
      if (st.top !== px(top)) st.top = px(top);
      if (st.width !== px(k(vr.width, sx))) st.width = px(k(vr.width, sx));
      if (st.height !== px(k(vr.height, sy))) st.height = px(k(vr.height, sy));

      const s = this.settings || XLS.DEFAULTS;
      // 用字幕层自己的坐标（父元素带缩放时，屏幕上的宽度要换算回来），切块宽度和字幕框才一致
      const w = k(vr.width, sx) || 640, h = k(vr.height, sy) || 360;
      const mode = s.subtitleMode || 'both';
      // 控制栏露着：离底部 bottomOffset（在进度条上面）；收起了：往下挪到 bottomOffsetLow，少挡画面
      const now = performance.now();
      if (now - this.barAt > 150) { this.barAt = now; this.barShown = this._controlsShown(); }
      const hi = s.bottomOffset ?? 64, lo = Math.min(hi, s.bottomOffsetLow ?? 16);
      const bottom = Math.round((this.barShown ? hi : lo) * Math.sqrt(h / 360)) + 'px';
      if (this.subs.style.bottom !== bottom) this.subs.style.bottom = bottom;
      const key = [Math.round(w), Math.round(h), s.fontSize, mode].join('|');
      if (key === this.layoutKey) return;
      this.layoutKey = key;
      // 字号按"视频宽度的平方根"变化：小窗口字相对大一点，大窗口、全屏字相对小一点（字号本身还是变大的）
      //   视频宽 320 → 0.71 倍，640 → 1 倍（标准），1280 → 1.41 倍，1920 → 1.73 倍，2560 → 2 倍
      const base = s.fontSize || 20;
      const main = Math.round(Math.max(14, base * Math.sqrt(w / 640)));
      const second = Math.round(Math.max(12, main * 0.8));
      const srcSize = mode === 'source' ? main : second;
      this.els.src.style.fontSize = srcSize + 'px';
      this.els.tgt.style.fontSize = main + 'px';
      this.msgEl.style.fontSize = second + 'px';
      this.els.src.classList.toggle('main', mode === 'source');
      this.els.src.style.display = mode === 'target' ? 'none' : '';  // 藏字幕（muted）在 _refresh 里处理
      this.els.tgt.style.display = mode === 'source' ? 'none' : '';
      const maxW = w * 0.9 - 22; // 左右各留 5%
      this.m = {
        src: XLS.lines.measurer(`${mode === 'source' ? 500 : 400} ${srcSize}px ${FONT_FAMILY}`, maxW),
        tgt: XLS.lines.measurer(`600 ${main}px ${FONT_FAMILY}`, maxW),
      };
      this.ch = { v: ++this.chv, src: (t, bal) => XLS.lines.chunk(t, this.m.src, bal), tgt: (t, bal) => XLS.lines.chunk(t, this.m.tgt, bal) };
      this._styleTrack();
    }

    /** off | connecting | live | cached | paused | err */
    setState(state, detail = '') {
      this.state = state; this.detail = detail;
      this.btn.className = 'btn main ' + (state === 'off' ? '' : 'on ' + state);
      if (state === 'off') { this.muted = false; this.dub = false; this.model = null; } // 关了再开：字幕默认显示，「同」默认关
      this._eyeState();
      const titles = {
        off: T('实时字幕：已关闭（点击开启）', 'Live subtitles: off (click to turn on)'),
        connecting: T('正在连接…', 'Connecting…'),
        live: T('正在实时转写/翻译（点击关闭）', 'Transcribing and translating live (click to turn off)'),
        cached: T('正在播放已保存的字幕，不调用 API（点击关闭）', 'Playing saved subtitles, no API calls (click to turn off)'),
        prefetch: T('正在提前翻译这一段（点击关闭）', 'Translating this part ahead of time (click to turn off)'),
        paused: T('已开启，视频播放时开始（点击关闭）', 'On, starts when the video plays (click to turn off)'),
        err: T('出错了：', 'Something went wrong: ') + detail,
      };
      this.btn.title = titles[state] || '';
      this.btn.setAttribute('aria-label', this.btn.title);
      this.lbl.textContent = state === 'err' ? T('译!', 'Sub!') : T('译', 'Sub');
    }

    // 回放已保存的字幕：每个参数 { id, text, s, e, at（现在播到的时间）, w（逐词时间，可没有）, spk }
    // 长句切成几块，按说话进度换块；上下两行是同一句时，译文跟着原文同一刻换块
    show(src, tgt) {
      this.pres = null;
      this._layout();
      const L = XLS.lines;
      const prep = (x, kind) => {
        if (!x || !x.text) return null;
        const m = this.m[kind];
        const chunks = L.chunk(x.text, m, true);
        const s = x.s ?? 0, e = x.e ?? s + 1;
        return { x, chunks, starts: L.chunkStarts(x.text, chunks, s, e, kind === 'src' ? x.w : null, m) };
      };
      const ps = prep(src, 'src'), pt = prep(tgt, 'tgt');
      if (ps && pt && src.id === tgt.id) pt.starts = L.followStarts(pt.starts, ps.starts);
      const out = (p) => p && { text: p.chunks[L.idxAt(p.starts, p.x.at ?? Infinity)] || '', key: p.x.id, spk: p.x.spk };
      this._render({ src: out(ps), tgt: out(pt), opacity: 1 });
    }

    /** 实时字幕：交给展示器决定每一帧显示什么，动画循环一直跑到展示器没有内容 */
    live(pres) {
      this.pres = pres;
      if (this.raf) return;
      const loop = () => {
        if (!this.pres) { this.raf = 0; return; }
        this._layout();
        this._render(this.pres.frame(performance.now(), this.ch));
        if (!this.pres.active()) { this.pres = null; this.raf = 0; return; }
        this.raf = requestAnimationFrame(loop);
      };
      this.raf = requestAnimationFrame(loop);
    }

    _render(out) {
      for (const kind of ['src', 'tgt']) {
        const x = out[kind], el = this.els[kind];
        const text = x ? x.text : '';
        const key = x ? x.key + '\u0000' + text + (x.dim ? '\u0000d' : '') : '';
        if (key === this.renderKey[kind]) continue;
        const prevKey = this.renderKey[kind].split('\u0000')[0];
        this.renderKey[kind] = key;
        this.rendered[kind] = x && !x.dim ? text : '';
        el.textContent = text || '\u00a0'; // 没字也占着一行高
        el.classList.toggle('hide', !text);
        el.classList.toggle('dim', !!(x && x.dim));
        const spk = x && x.spk;
        if (spk) { el.dataset.spk = spk; el.style.setProperty('--spk', SPK_COLORS[(spk.charCodeAt(0) - 65) % SPK_COLORS.length]); }
        else if (el.dataset.spk) { delete el.dataset.spk; el.style.removeProperty('--spk'); }
        // 换了一块才淡入；同一块里字变多（正在说的那块）不闪
        if (text && x.key !== prevKey) { el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap'); }
      }
      const op = String(Math.round((out.opacity ?? 1) * 100) / 100);
      if (this.subs.style.opacity !== op) this.subs.style.opacity = op;
      this._refresh();
      this._syncTrack();
    }

    /** 藏字幕但继续翻译（翻译结果照样保存，下次看这段直接用，不再花钱） */
    setMuted(on) {
      this.muted = !!on;
      this._eyeState();
      this._refresh();
      this._trackText = null;
      this._syncTrack();
    }
    _eyeState() {
      this.eye.querySelector('.lbl').textContent = T('字', 'Text');
      this.dubBtn.querySelector('.lbl').textContent = T('同', 'Dub');
      const vis = this.state && this.state !== 'off';
      this.eye.className = 'btn eye' + (vis ? ' vis on' : '') + (this.muted ? ' muted' : '');
      this.eye.title = this.muted ? T('字幕已隐藏，翻译照常进行并保存（点击显示字幕）', 'Subtitles hidden; translation keeps running and saving (click to show them)') : T('隐藏字幕，翻译照常进行并保存（点击）', 'Hide the subtitles; translation keeps running and saving');
      this.eye.setAttribute('aria-label', this.eye.title);
      const dv = vis; // 「译」开着就有「同」：直播用同传语音，回放、自带字幕按字幕配音
      this.dubBtn.className = 'btn dub' + (dv ? ' vis' : '') + (this.dub ? ' on' : ' off');
      this.dubBtn.title = this.dub ? T('同传语音已开：播放译文语音、原声压低（点击关闭）', 'Dubbing is on: translated voice playing, original audio lowered (click to turn off)') : T('同传语音：默认关闭，省钱（点击开启：播放译文语音，声音跟着原说话人，原声压低；费用会高一些）', 'Dubbing: off by default to save money (click to hear the translation in a voice that follows the speaker, with the original audio lowered; costs a bit more)');
      this.dubBtn.setAttribute('aria-label', this.dubBtn.title);
      this.mdlBtn.className = 'btn mdl' + (vis && this.model ? ' vis' : '');
      if (!vis) this._closeMenu();
    }

    /** 换了界面语言：按钮上的字和提示重写一遍 */
    relabel() { this.setState(this.state || 'off', this.detail); }

    /** 播放器上显示现在用的模型 */
    setModel(m) {
      this.model = m && m.label ? m : null;
      if (this.model) {
        this.mdlBtn.querySelector('.lbl').textContent = this.model.label;
        this.mdlBtn.title = this.model.tip || this.model.label;
        this.mdlBtn.setAttribute('aria-label', this.mdlBtn.title);
        this.mdlBtn.style.cursor = this.model.menu ? 'pointer' : 'default';
      }
      this._eyeState();
      if (this.menuEl) this._openMenu(); // 菜单开着：刷新
    }
    _toggleMenu() { if (this.menuEl) this._closeMenu(); else this._openMenu(); }
    _closeMenu() {
      if (!this.menuEl) return;
      this.menuEl.remove(); this.menuEl = null;
      document.removeEventListener('pointerdown', this._menuAway, true);
    }
    _openMenu() {
      const m = this.model;
      if (!m || !m.menu || !m.menu.length) { if (m) this.message(m.tip || m.label, 4000); return; }
      const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      const el = this.menuEl || document.createElement('div');
      el.className = 'menu';
      el.innerHTML = T('<div class="hd">换一个模型（只这次；以后都用哪个到设置页定）</div>', '<div class="hd">Switch model (just this time; set the default in settings)</div>') +
        m.menu.map((x) => `<button type="button" data-i="${x.i}" class="${x.on ? 'on' : ''}">${x.on ? '✓ ' : ''}${esc(x.name)}<span class="sub">${esc(x.tier)}</span>${x.bad ? `<span class="why">${esc(x.bad)}</span>` : ''}</button>`).join('') +
        T('<div class="ft">按顺序从便宜到贵；用不了的排在最后</div>', '<div class="ft">Cheapest first; the ones that aren’t working are last</div>');
      if (!this.menuEl) {
        this.menuEl = el;
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const b = e.target.closest('button[data-i]');
          if (!b || !e.isTrusted) return;
          this._closeMenu();
          if (this.onPick) this.onPick(Number(b.dataset.i));
        });
        ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick'].forEach((t) => el.addEventListener(t, (e) => e.stopPropagation()));
        this.root.appendChild(el);
        this._menuAway = (e) => { if (!e.composedPath().includes(el) && !e.composedPath().includes(this.mdlBtn)) this._closeMenu(); };
        document.addEventListener('pointerdown', this._menuAway, true);
      }
    }

    /** 「同」：开了就播放译文语音、压低原声（默认关） */
    setDub(on, byUser) {
      this.dub = !!on;
      this._eyeState();
      if (byUser && this.onDub) this.onDub(this.dub);
    }

    message(text, ms = 6000) {
      this.msgEl.textContent = text || '';
      clearTimeout(this._msgT);
      if (text && ms) this._msgT = setTimeout(() => { this.msgEl.textContent = ''; this._refresh(); }, ms);
      this._refresh();
    }

    _refresh() {
      const mode = (this.settings && this.settings.subtitleMode) || 'both';
      const has = (k) => !this.muted && !this.els[k].classList.contains('hide');
      const any = (mode !== 'target' && has('src')) || (mode !== 'source' && has('tgt')) || this.msgEl.textContent;
      this.subs.classList.toggle('show', !!any);
      this.subs.classList.toggle('muted', !!this.muted);
    }

    // ---- 视频自己全屏（全屏的是 <video> 元素本身）时，网页上的东西都盖不上去：改用视频自带的字幕轨显示 ----
    _syncTrack() {
      const v = this.video;
      const native = document.fullscreenElement === v || document.webkitFullscreenElement === v;
      if (!native) {
        if (this.track && this.track.mode !== 'disabled') { this.track.mode = 'disabled'; Overlay.releaseCueStyle(this); }
        return;
      }
      if (!this.track) {
        this.track = v.addTextTrack('subtitles', T(...XLS.TRACK_LABELS), 'und');
        this._styleTrack();
      }
      if (this.track.mode !== 'showing') { this.track.mode = 'showing'; this._styleTrack(); }
      const mode = (this.settings && this.settings.subtitleMode) || 'both';
      const lines = this.muted ? [] : [mode !== 'target' && this.rendered.src, mode !== 'source' && this.rendered.tgt].filter(Boolean);
      const text = lines.join('\n');
      if (text === this._trackText) return;
      this._trackText = text;
      for (const c of [...(this.track.cues || [])]) this.track.removeCue(c);
      if (text) {
        // 用专属的 class 包住，样式只作用在插件自己的字幕上
        const vtt = text.split('\n').map((l) => '<c.xlsub>' + l.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</c>').join('\n');
        const cue = new VTTCue(Math.max(0, v.currentTime - 1), v.currentTime + 3600, vtt);
        cue.line = -2;
        this.track.addCue(cue);
      }
    }
    _styleTrack() {
      if (!this.track || this.track.mode !== 'showing') return;
      if (!Overlay.cueStyle) {
        Overlay.cueStyle = document.createElement('style');
        (document.head || document.documentElement).appendChild(Overlay.cueStyle);
      }
      Overlay.cueUsers.add(this);
      // 全屏时按屏幕宽度算字号
      const px = Math.round(Math.max(18, (this.settings?.fontSize || 20) * Math.sqrt(screen.width / 640)));
      Overlay.cueStyle.textContent = `video::cue(.xlsub) { background: rgba(0,0,0,.66); color: #ffe39a; font-size: ${px}px; font-family: ${FONT_FAMILY}; }`;
    }
    static releaseCueStyle(o) {
      Overlay.cueUsers.delete(o);
      if (!Overlay.cueUsers.size && Overlay.cueStyle) { Overlay.cueStyle.remove(); Overlay.cueStyle = null; }
    }

    clear() { this.show(null, null); }
    destroy() {
      this.mo.disconnect();
      clearTimeout(this._floatT);
      cancelAnimationFrame(this.raf);
      if (this.track) this.track.mode = 'disabled';
      Overlay.releaseCueStyle(this);
      this.host.remove();
      this.btnHost.remove();
    }
  }

  Overlay.cueUsers = new Set();
  XLS.Overlay = Overlay;
  XLS.findControlGroup = findControlGroup;
})();
