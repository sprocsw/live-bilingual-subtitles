// 一个视频的翻译会话：决定什么时候实时翻、什么时候读缓存，管理字幕显示和保存
//
// 几条规矩（都和"别白花钱、别存错"有关）：
// - 只有当前播放位置不在"已翻译区间"里、视频在播、有音轨时，才往服务端送声音。
// - "已翻译区间"只记到已经收到字幕的位置为止（声音送出去了但字幕没回来，不算）。
// - 每条连接有自己的时间轴（送了多少毫秒 ↔ 视频几秒）；拖动进度条就换一条新连接，
//   旧连接迟到的字幕按旧连接自己的时间轴入库，不会写到新位置上。
// - 所有异步步骤回来后都检查"会话还在不在、这次连接还算不算数"，不在就立刻关掉。
(() => {
  const XLS = globalThis.XLS;
  const IDLE_CLOSE_SEC = 20;    // 不需要实时翻译多久后断开连接
  const PRECONNECT_SEC = 4;     // 快播到没翻过的地方时，提前几秒连上
  const CONNECT_TIMEOUT = 15000;

  // hold：一句说完后字幕再留一会儿（下一句开始就换掉），句子之间短暂停顿时字幕不会一闪一闪
  const findCue = (cues, t, lead, hold = 2) => {
    let best = null;
    for (const c of cues) {
      if (c.s - lead <= t && t <= c.e - lead + hold && (!best || c.s > best.s)) best = c;
    }
    return best;
  };
  const DUCK = 0.15; // 开「同」时原声压到多少
  const inRanges = (ranges, t) => ranges.some(([a, b]) => t >= a && t <= b);

  class TranslationSession {
    constructor(video, overlay, settings, info, opts = {}) {
      this.video = video;
      this.forceTab = !!opts.tab;        // 用户点了工具栏图标：直接用整页声音
      this.ui = overlay;
      this.baseSettings = settings;     // 用户的设置；this.settings 是按当前用的那家服务改过的副本（见 _useRoute）
      this.settings = settings;
      this.info = info;                 // {key, title, url, persist}
      this.cacheKey = `${info.key}|${settings.targetLang}`;
      this.meta = XLS.PROVIDERS[settings.provider];
      this.routes = null;               // 省钱自动换：按顺序可用的几家（XLS.route）
      this.ri = 0;
      this.cache = { src: [], tgt: [], covered: [] };
      this.pres = new XLS.Presenter(settings.subtitleMode || 'both', { waitSec: settings.liveTgtWait ?? 0 }); // 实时字幕怎么上屏（原文、译文配对）
      this.provider = null;
      this.oldProviders = new Set();
      this.connGen = 0;
      this.connecting = false;
      this.range = null;                // 当前连续送声音的区间 {a, b, confirmed, provider}
      this.usageSec = 0;
      this.lastNeedLive = 0;
      this.nextRotateAt = 0;
      this.drops = [];
      this.stopped = false;
      this.halted = false;
      this.la = null;                   // 预读（回放视频提前转写翻译），见 prefetch.js
      this.multiSpk = false;
      this.dub = false;                 // 「同」：播放译文语音、压低原声（默认关）
      this.dubPlayer = null;
      this.dubber = null;               // 不是实时同传时的「同」：按字幕合成语音（dubber.js）
      this.ui.onDub = (on) => this.setDub(on);
      this.ui.onPick = (i) => this.pickRoute(i);
    }

    // 现在是不是在用实时同传（直播、没有提前翻译也没有自带字幕的视频）：是的话语音由同传服务出，否则按字幕合成
    get _liveMode() { return this.isLive || (!this.cc && !(this.la && this.la.usable)); }

    // 「同」开关：同传服务默认只出文字（省钱），开了才让它出语音——要换一条连接（OpenAI 本来就有语音，不用换）
    // 不在实时同传时（提前翻译、自带字幕、已保存的字幕）：按字幕一句句合成，按说话人的男女、年龄挑音色（要千问 Key）
    setDub(on) {
      on = !!on;
      if (on === this.dub || this.stopped) return;
      const live = this._liveMode;
      if (on && (live ? !XLSRoute.list('voice', this.baseSettings, this._health || {}, Date.now(), { dub: true }).length : !this.baseSettings.keys.qwen)) {
        this.ui.setDub(false);
        this.ui.message(this.baseSettings.keysOff ? T('Key 都关着，「同」用不了：到设置页「API Key」关掉「关闭所有 Key」', '“Dub” needs a key, and all keys are off. Turn off “Turn off all keys” under “API keys” in settings') : live ? T('「同」要 Key：到设置页「API Key」里填千问、Gemini 或 OpenAI', '“Dub” needs a Qwen, Gemini or OpenAI key. Add one under “API keys” in settings') : T('「同」要千问 Key：用它合成译文语音。到设置页「API Key」里填上千问的 Key', '“Dub” needs a Qwen key to create the translated voice. Add one under “API keys” in settings'), 8000);
        return;
      }
      this.dub = on;
      // 按字幕配音的播放器：在这次点击里建好（浏览器要求用户点过才能出声）；实时同传时也备着，播到已保存的部分时用
      if (on && this.baseSettings.keys.qwen) { (this.dubber = this.dubber || new XLS.CueDubber(this)).start(); }
      if (!on && this.dubber) this.dubber.close();
      this.baseSettings = { ...this.baseSettings, dub: on };
      this.settings = { ...this.settings, dub: on };
      for (const p of [this.provider, ...this.oldProviders]) if (p) p.settings = { ...p.settings, dub: on };
      // 按字幕配音时，等第一句配音开始放才压低原声（音色还没建好的那十几秒原声照常）
      if (!on || this._liveMode) this._duck(on);
      if (!on && this.dubPlayer) this.dubPlayer.stop();
      if (!this._liveMode) {
        this.ui.message(on ? T('同传语音已开：按字幕配音，按每个人的男女、年龄挑音色', 'Dubbing on: the subtitles are read aloud, with a voice picked for each speaker’s gender and age') : T('同传语音已关：只出字幕', 'Dubbing off: subtitles only'), on ? 6000 : 4000);
        return;
      }
      // 开了「同」优先用千问（能跟着说话人换音色），关了换回省钱的顺序
      // 只看字幕用「实时听写 + 翻文字」，要听译文语音换成同传那一档
      let note = '';
      if (this.routes) {
        this.routes = XLS.route(this.baseSettings, this._health || {});
        const want = this.routes[0];
        if (this.cur && want && want.id !== this.cur.id) { note = T(`，改用${want.name}`, `, now using ${want.name}`); this._switchRoute(0); }
      }
      if (!note && this.provider && this.provider.id !== 'openai') { this.provider.maxSessionSec = 0; this.nextRotateAt = 0; } // 同一家：主循环会无缝换一条（Gemini、千问要换连接才能开关语音）
      if (on && !note && this.cur && this.cur.provider !== 'qwen') note = T(`（${this.cur.name}的配音可能不跟着说话人换男女；填了千问 Key 会改用千问）`, ` (the ${this.cur.name} voice may not match each speaker’s gender; add a Qwen key to use Qwen instead)`);
      this.ui.message((on ? T('同传语音已开：播放译文语音、原声压低', 'Dubbing on: playing the translated voice, original audio lowered') : T('同传语音已关：只出字幕', 'Dubbing off: subtitles only')) + note, 5000);
    }
    _playDub(a) {
      if (!this.dub) return;
      if (this.audio && this.audio.tab) return this.audio.dub(a.b64, a.rate);
      (this.dubPlayer = this.dubPlayer || new XLS.DubPlayer()).play(a.b64, a.rate);
    }
    // 压低原声：直接取视频声音时调视频音量（不影响取到的声音）；整页取声音时在离屏页面里调
    // YouTube 播放器隔几秒会把音量改回它自己记的值：开着「同」时盯着音量，被改了就把新值当原音量、再压到 15%
    _duck(on) {
      if (this.audio && this.audio.tab) return this.audio.duck(on);
      const v = this.video;
      const apply = () => { this._volDucked = Math.round(this._volSaved * DUCK * 1000) / 1000; v.volume = this._volDucked; };
      if (on) {
        if (this._volSaved != null) return;
        this._volSaved = v.volume;
        apply();
        this._onVol = () => {
          if (this._volSaved == null || Math.abs(v.volume - this._volDucked) < 0.005) return;
          this._volSaved = v.volume; // 网站改回去了，或用户自己拖了音量条
          apply();
        };
        v.addEventListener('volumechange', this._onVol);
      } else if (this._volSaved != null) {
        v.removeEventListener('volumechange', this._onVol);
        const back = this._volSaved;
        this._volSaved = null;
        if (Math.abs(v.volume - this._volDucked) < 0.01) v.volume = back;
      }
    }

    // 先直接从视频取声音（只有这个视频的声音，最准）；不让取（跨域、加密）或设置成整页时，用整页声音
    async openAudio() {
      const onChunk = (c) => this.onChunk(c);
      const useTab = this.forceTab || this.settings.audioSource === 'tab';
      if (!useTab) {
        const a = new XLS.AudioCapture(this.video, this.meta.sampleRate, onChunk);
        try { await a.start(); return a; } catch (e) { a.stop(); if (!e.direct) throw e; }
      }
      const t = new XLS.TabAudioCapture(this.video, this.meta.sampleRate, onChunk);
      try { await t.start(); return t; } catch (e) {
        if (e.needTab) throw new Error((useTab ? '' : T('这个视频不让插件直接取声音（视频来自别的域名或有版权加密）。', 'This video doesn’t let the extension read its audio (it comes from another domain or is copy-protected). ')) +
          T('点一下浏览器右上角的插件图标（或按 Alt+Shift+Y），改成整页取声音：你能听到的声音都能翻译', 'Click the extension icon at the top right of the browser (or press Alt+Shift+Y) to use the whole tab’s audio instead: anything you can hear can be translated'));
        throw e;
      }
    }

    // 直播：时长是无穷大；或者网站说是直播（YouTube 能回看的直播时长是个有限的数，会越来越长）；或者看着时长在变长
    get isLive() { return !isFinite(this.video.duration) || !!this.liveFlag; }

    async _detectLive() {
      if (this.isLive || !/^yt:/.test(this.info.key || '')) return;
      const r = await XLS.bg('page.captions').catch(() => null);
      if (r && r.live && 'yt:' + r.id === this.info.key) this.liveFlag = true;
    }
    // 播着播着时长变长了（能回看的直播）：改用实时翻译
    _watchDuration(now) {
      const d = this.video.duration;
      if (this.liveFlag || !isFinite(d) || !(d > 0)) return;
      if (this._dur == null) { this._dur = d; this._durGrew = 0; return; }
      if (d > this._dur + 2) { this._dur = d; this._durGrew++; }
      if (this._durGrew >= 2) {
        this.liveFlag = true;
        if (this.la) { this.la.reset(); this.la = null; this.ui.message(T('这是直播，改成实时翻译', 'This is a live stream, switching to live translation'), 4000); }
      }
    }

    // 换用第 i 家服务：provider、Gemini Key、采样率都跟着换
    _useRoute(i) {
      const r = this.routes[i], b = this.baseSettings;
      this.ri = i;
      this.cur = r;
      const gem = /^gemini/.test(r.provider);
      this.settings = { ...b, provider: r.provider, keys: { ...b.keys, gemini: gem && r.key ? r.key : b.keys.gemini } };
      this.meta = XLS.PROVIDERS[r.provider];
      this._showModel();
    }
    async _loadRoutes() {
      this._health = await XLS.health();
      this.routes = XLS.route(this.baseSettings, this._health);
      this._useRoute(0);
      XLS.bg('tier.check', {}).catch(() => {}); // 后台顺便检查各把 Key（半天一次）
    }
    // 播放器上「译」旁边的小标签：现在用的是谁；点开能手动换
    _showModel() {
      if (!this.ui.setModel) return;
      if (this.cc) return this.ui.setModel({ label: this._tlVia ? T('字幕·', 'CC·') + this._tlVia : T('自带字幕', 'Own subs'), tip: T(`翻视频自带的${this.cc.label || ''}字幕${this._tlVia ? '，文字翻译用 ' + this._tlVia : ''}`, `Translating the video’s own ${this.cc.label || ''} subtitles${this._tlVia ? ', text translated by ' + this._tlVia : ''}`), menu: null });
      if (this._mk === 'la' && this.la && this.la.usable && !this.isLive && this.la.local) return this.ui.setModel({ label: T('提前·本机', 'Ahead·Local'), tip: T('回放：TinyASR 在这台电脑上提前听写，再翻文字', 'Recorded video: TinyASR transcribes ahead on this computer, then the text is translated') + (this._tlVia ? T('（', ' (') + this._tlVia + T('）', ')') : ''), menu: null });
      if (this._mk === 'la' && this.la && this.la.usable && !this.isLive) return this.ui.setModel({ label: T('提前·Gemini', 'Ahead·Gemini'), tip: T('回放：Gemini Transcribe 提前听写，再翻文字', 'Recorded video: Gemini Transcribe transcribes ahead, then the text is translated') + (this._tlVia ? T('（', ' (') + this._tlVia + T('）', ')') : ''), menu: null });
      const r = this.cur;
      if (!r) return;
      const asr = r.tier === 'live';
      this.ui.setModel({
        label: r.short + (asr && this._tlVia && !(r.cred === 'local' && this._tlVia === r.short) ? '+' + this._tlVia : ''),
        tip: T(`${XLSRoute.TIERS[r.tier]?.name || ''}：${r.name}`, `${XLSRoute.TIERS[r.tier]?.name || ''} · ${r.name}`) + (asr ? T(`，译文由文字翻译${this._tlVia ? '（' + this._tlVia + '）' : ''}补上`, `, translated by the text translation model${this._tlVia ? ' (' + this._tlVia + ')' : ''}`) : '') + T('。点这里手动换', '. Click to switch'),
        menu: this.routes.map((x, i) => ({ i, name: x.name, tier: XLSRoute.TIERS[x.tier]?.name || '', on: i === this.ri, bad: x.bad ? XLSRoute.badText(x.bad) : '' })),
      });
    }
    // 翻到一半开关了「关闭所有 Key」：马上换，不接着花钱。文字翻译、提前听写每次都由后台重新看设置，这里只管正连着的那一家
    rekey(s) {
      if (this.stopped) return;
      this.baseSettings = { ...s, dub: this.dub };
      if (s.keysOff && this.dub) { this.ui.setDub(false); this.setDub(false); }
      if (!this.routes) return;
      this.routes = XLS.route(this.baseSettings, this._health || {});
      if (this.la) this.la.local = XLSRoute.list('replay', this.baseSettings, this._health)[0]?.id === 'local';
      this._tlVia = '';
      if (this.halted) { this.halted = false; if (this.audio) this.audio.active = true; this.ui.setState('connecting'); }
      if (this.audio && !this.cc) this._switchRoute(0); else this._useRoute(0);
      this.ui.message(s.keysOff ? T('Key 都关了，改用本机免费的', 'All keys are off. Using the free local mode') : T('Key 又打开了', 'Keys are back on'), 4000);
    }
    // 在小菜单里手动选了第 i 个：这次就用它（设置页里能改成以后都固定用它）
    pickRoute(i) {
      if (!this.routes || !this.routes[i] || i === this.ri || this.stopped) return;
      const r = this.routes[i];
      if (this.halted) { this.halted = false; if (this.audio) this.audio.active = true; this.ui.setState('connecting'); }
      this._switchRoute(i);
      this.ui.message(T(`改用 ${r.name}`, `Now using ${r.name}`), 2500);
    }
    // 这一家用不了（额度用完、Key 不对、欠费、没开通、连不上）：记下原因和多久别再用，悄悄换下一家；都不行才报错停下
    _routeFail(msg) {
      const r = this.cur;
      let entry = null;
      if (r && !r.nokey) {
        const c = XLSRoute.cand(r.tier, r.cid);
        if (c) {
          const { slot, entry: e } = XLSRoute.badEntry(r.tier, c, msg, undefined, this.baseSettings);
          entry = e;
          this._health = { ...(this._health || {}), [slot]: e };
          r.bad = e; r.coolUntil = e.until;
          XLS.markBad(r, msg, this.baseSettings);
        }
      }
      // 同一把 Key 的问题（不对、欠费）：后面用同一把 Key 的也跳过，免得再报一次同样的错
      let next = this.ri + 1;
      if (entry && (entry.kind === 'auth' || entry.kind === 'billing')) while (this.routes && next < this.routes.length && this.routes[next].cred === r.cred) next++;
      if (!this.routes || next >= this.routes.length) {
        return this.fail(this.routes && this.routes.length > 1 ? T(`能用的几家都试过了，最后一家（${r.name}）：${msg}`, `Tried every available provider. The last one (${r.name}): ${msg}`) : msg);
      }
      this._flushUsage();
      this.connGen++;
      this.connecting = false;
      if (this.provider) { this.retire(this.provider); this.provider = null; }
      this.closeRange();
      this.drops = [];
      this._useRoute(next);
      // 只说一句：谁用不了（大概原因）、换成谁。详细原因在小标签的菜单和设置页里
      const why = entry ? XLSRoute.WHY[entry.kind] : T('出错', 'error');
      this.ui.message(T(`${r.short} ${why}，已换成 ${this.cur.short}`, `${r.short}: ${why}. Switched to ${this.cur.short}`), 3500);
      this._ensureRate();
    }
    // 主动换到第 i 家（开关「同」时）：旧连接收尾，主循环接着用新的一家连
    _switchRoute(i) {
      this._flushUsage();
      this.connGen++;
      this.connecting = false;
      if (this.provider) { this.retire(this.provider); this.provider = null; }
      this.closeRange();
      this.drops = [];
      this._useRoute(i);
      this._ensureRate();
    }
    // OpenAI 要 24k 的声音，其他两家 16k：换家时跟着改
    async _ensureRate() {
      const a = this.audio, rate = this.meta.sampleRate;
      if (!a || a.outRate === rate) return;
      if (a.setRate) return a.setRate(rate);
      this.switchingAudio = true;
      try {
        a.stop();
        const n = await this.openAudio();
        if (this.stopped) n.stop(); else this.audio = n;
      } catch (e) { this.audio = null; this.audioErr = e.message; } finally { this.switchingAudio = false; }
    }

    async start() {
      this.ui.setState('connecting');
      await this._loadRoutes();
      if (this.info.persist !== false) {
        try {
          const rec = await XLS.bg('cache.get', { key: this.cacheKey });
          if (rec && rec.key) this.cache = { src: rec.src || [], tgt: rec.tgt || [], covered: rec.covered || [] };
        } catch (e) { XLS.log('cache.get failed', e); }
      }
      if (this.stopped) return;
      await this._detectLive();
      if (this.stopped) return;
      this._checkSpk();
      // 视频自带原文字幕：直接翻字幕，不听声音（便宜、准）；用户点了工具栏图标（整页取声音）就照用户的来
      if (!this.isLive && !this.forceTab) {
        const cc = await XLS.CaptionSource.detect(this).catch((e) => { XLS.log('cc detect', e); return null; });
        if (this.stopped) { cc && cc.stop(); return; }
        if (cc) {
          this.cc = cc;
          cc.start();
          this.ui.message(T(`用视频自带的${cc.label}字幕翻译，不用听声音`, `Translating the video’s own ${cc.label} subtitles, no need to listen`), 4000);
          this._startLoop();
          return;
        }
      }
      return this._startAudio();
    }

    // 自带字幕翻不了（翻译接口出错）：改回听声音
    async _ccFallback() {
      const cc = this.cc;
      this.cc = null;
      cc.stop();
      this.ui.message(T('自带字幕翻译失败（', 'Couldn’t translate the video’s own subtitles (') + cc.err + T('），改成听声音翻译', '); translating from the audio instead'), 6000);
      try { await this._startAudio(true); } catch (e) {
        if (this.stopped) return;
        this.ui.setState('err', e.message);
        this.ui.message('⚠ ' + e.message, 15000);
      }
    }

    async _startAudio(looping = false) {
      // 回放视频、有 Gemini Key：先用预读；拿不到声音（加密视频、没刷新页面）再退回实时翻译
      // 用户点工具栏图标（整页取声音）或设置成整页声音：尊重这个选择，不用预读
      if (!this.isLive && this.settings.lookahead !== false && XLSRoute.list('replay', this.baseSettings, this._health).some((r) => !r.bad) && !this.forceTab && this.settings.audioSource !== 'tab') {
        this.la = new XLS.Prefetcher(this);
        this.la.local = XLSRoute.list('replay', this.baseSettings, this._health)[0]?.id === 'local'; // 小标签一开始就写对
      }

      let audio = null;
      try { audio = await this.openAudio(); } catch (e) {
        // 取不到声音，但这个视频有保存过的字幕：照样播放保存的部分，播到没翻过的地方再提示
        // 有预读的话也照样开始（预读不需要实时取声音）
        if ((!this.cache.covered.length && !this.la) || this.isLive) throw e;
        this.audioErr = e.message;
      }
      if (this.stopped) { audio && audio.stop(); return; }
      this.audio = audio;
      if (!this.nat) this.nat = XLS.hideNativeCaps(this, this.video);
      if (!looping) this._startLoop();
    }

    _startLoop() {
      this.onSeeking = () => this.handleSeek();
      this.video.addEventListener('seeking', this.onSeeking);
      this.timer = setInterval(() => this.loop(), 250);
      this.flushTimer = setInterval(() => this.flush(), 5000);
      this.loop();
    }

    // ---------- 主循环 ----------
    loop() {
      if (this.stopped) return;
      const v = this.video, t = v.currentTime, now = performance.now();
      const playing = !v.paused && !v.ended && v.readyState > 2;
      if (this.cc) return this._ccLoop(t, now, playing);
      if (this.ccFalling) return;
      const hasAudio = !!(this.audio && this.audio.hasAudioTrack());
      const covered = this.cache.covered;
      // 正在放广告：不读正片的缓存，也不显示正片的字幕
      const adNow = !!(this.info.noSave && this.info.noSave());
      this._watchDuration(now);
      const cachedNow = !this.isLive && !adNow && inRanges(covered, t + 0.2);
      if (this.la && !adNow) this.la.tick(now);
      const laOn = !!(this.la && this.la.usable && !adNow);
      const mk = this.cc ? 'cc' : laOn ? 'la' : 'live';
      if (mk !== this._mk) { this._mk = mk; this._showModel(); }
      if (this.la && !laOn && !this.laFellBack && !adNow) {
        this.laFellBack = true;
        this.ui.message(T('提前翻译用不了（', 'Can’t translate ahead (') + this.la.err + T('），改成实时翻译', '); switching to live translation'), 6000);
      }
      const needLive = playing && hasAudio && !cachedNow && !laOn;
      const preconnect = playing && hasAudio && cachedNow && !laOn && !inRanges(covered, t + PRECONNECT_SEC);

      if (needLive || preconnect) {
        this.lastNeedLive = now;
        if (!this.provider && !this.connecting && !this.halted && !this.switchingAudio) this.connect('normal');
      }
      const sending = needLive && !!(this.provider && this.provider.ready);
      if (this.audio) this.audio.active = sending;
      if (!sending) this.closeRange();

      if (this.provider && !needLive && !preconnect && now - this.lastNeedLive > IDLE_CLOSE_SEC * 1000) {
        this.retire(this.provider);
        this.provider = null;
      }

      // 连接快到时限：无缝换一条
      if (this.provider && this.provider.ready && !this.connecting && now >= this.nextRotateAt &&
          (now - this.providerSince) / 1000 > this.provider.maxSessionSec) this.connect('rotate');

      if (!this.halted) {
        if (sending) this.ui.setState('live');
        else if (this.connecting && needLive) this.ui.setState('connecting');
        else if (laOn && !cachedNow && playing) this.ui.setState('prefetch');
        else this.ui.setState(cachedNow ? 'cached' : 'paused');
        if (playing && !hasAudio && !cachedNow && !laOn) this.ui.message(this.audioErr ? '⚠ ' + this.audioErr : T('这个视频还没有可抓取的声音', 'This video has no audio to capture yet'), this.audioErr ? 4000 : 1500);
      }

      this.provider && this.provider.tick();
      this.oldProviders.forEach((p) => p.tick());
      // 「同」：实时同传在出声时由它出；没在实时翻（提前翻好的、保存过的）就按字幕合成
      if (this.dubber && this.dub) this.dubber.tick(t, playing && !sending && !adNow && !this.isLive);
      this.render(t, now, adNow);
    }

    // 翻自带字幕时的主循环：不连同传接口、不取声音，只管按批翻译和显示
    _ccLoop(t, now, playing) {
      const adNow = !!(this.info.noSave && this.info.noSave());
      if (!adNow) this.cc.tick();
      if (!this.cc.usable) {
        this.ccFalling = true;
        this._ccFallback().finally(() => { this.ccFalling = false; });
        return;
      }
      const cachedNow = !adNow && inRanges(this.cache.covered, t + 0.2);
      this.ui.setState(cachedNow ? 'cached' : playing ? 'prefetch' : 'paused');
      if (this.dubber && this.dub) this.dubber.tick(t, playing && !adNow);
      this.render(t, now, adNow);
    }

    render(t, now, adNow = false) {
      const lead = Number(this.settings.replayLead ?? 0.3);
      // 回放：这句话播到了百分之几（字幕按这个进度在几块之间切换）
      const cueLine = (c) => c && { id: c.id, text: c.t, s: c.s, e: c.e, at: t + lead, w: c.w, spk: this.multiSpk ? c.spk : undefined };
      // 原文、译文各自判断：有新鲜的实时字幕就用实时的，没有就看这个时间点有没有保存过的
      // 有实时字幕（正在说、或刚说完还在停留）就显示实时的；没有再看这个时间点有没有保存过的
      if (this.pres.active()) return this.ui.live(this.pres);
      if (this.isLive || adNow) return this.ui.show(null, null);
      // 原文、译文按同一个编号配对（预读的每句原文和译文编号相同），这样上下两行一定是同一句
      const sc = findCue(this.cache.src, t, lead);
      let tc = sc && this._tgtById().get(sc.id);
      if (!tc) { tc = findCue(this.cache.tgt, t, lead); if (tc && sc && this._srcById().has(tc.id) && tc.id !== sc.id) tc = null; }
      this.ui.show(cueLine(sc), cueLine(tc));
    }

    // ---------- 连接 ----------
    // mode: 'normal'（没有连接时建立）| 'rotate'（换一条，旧的继续用到新的就绪）
    async connect(mode) {
      if (this.connecting || this.stopped || this.halted) return;
      const gen = ++this.connGen;
      this.connecting = true;
      try {
        const p = await this.openProvider();
        if (this.stopped || gen !== this.connGen) { p.close(); return; }
        const old = this.provider;
        this.provider = p;
        this.providerSince = performance.now();
        this.rotateFails = 0;
        if (old) this.retire(old);
        // 省钱自动换：排在前面的那家最近用不了，开头说一句这次用的是谁（只说一次）
        if (!this._routeSaid && mode === 'normal') {
          this._routeSaid = true;
          const skipped = this.routes.slice(this.ri + 1).filter((r) => r.bad && XLSRoute.CANDS[r.tier].findIndex((c) => c.id === r.cid) < XLSRoute.CANDS[r.tier].findIndex((c) => c.id === this.cur.cid) && r.tier === this.cur.tier);
          if (skipped.length && !this.cur.bad) this.ui.message(T(`${skipped.map((r) => r.short + ' ' + XLSRoute.badText(r.bad)).join('；')}。这次用 ${this.cur.short}`, `${skipped.map((r) => r.short + ': ' + XLSRoute.badText(r.bad)).join('; ')}. Using ${this.cur.short} this time`), 4500);
        }
        if (this.cur && !this.cur.nokey) XLS.bg('tier.good', { tier: this.cur.tier, cid: this.cur.cid }).catch(() => {});
      } catch (e) {
        if (this.stopped || gen !== this.connGen) return;
        if (mode === 'rotate' && this.provider) {
          // 旧连接还能用：30 秒后再试，连续失败 3 次就提示
          this.rotateFails = (this.rotateFails || 0) + 1;
          this.nextRotateAt = performance.now() + 30000;
          if (this.rotateFails >= 3) this.ui.message(T('换新连接一直失败：', 'Reconnecting keeps failing: ') + e.message, 8000);
        } else {
          this._routeFail(e.message || String(e));
        }
      } finally {
        if (gen === this.connGen) this.connecting = false;
      }
    }

    async openProvider() {
      const p = XLS.createProvider(this.settings);
      p.sentMs = 0;
      p.anchors = [];       // 这条连接自己的 [{ms, videoTime}]
      p.lastVideoTime = null;
      p.firstSeen = {};
      p.uid = Math.random().toString(36).slice(2, 8); // 字幕编号加连接前缀：服务端的 item 编号只在一条连接内唯一
      p.on('seg', (s) => this.onSeg(s, p));
      p.on('audio', (a) => { if (p === this.provider && !p.noShow) this._playDub(a); });
      p.on('error', (msg) => { if (p === this.provider) this._routeFail(msg); });
      p.on('dropped', (msg) => this.onDropped(p, msg));
      p.on('rotate', () => { if (p === this.provider) { this.nextRotateAt = 0; p.maxSessionSec = 0; } });
      // 听写 + 翻文字：文字翻译换了家、或者各家都翻不了，说一句（原文照常出）
      p.on('note', (n) => {
        if (n.say && p === this.provider) this.ui.message(n.say, 2500);
        if (n.tl && n.tl !== this._tlVia) { this._tlVia = n.tl; this._showModel(); }
        if (n.tlErr && p === this.provider) this.ui.message(T('原文照常出，译文暂时翻不了：', 'The original text keeps showing, but it can’t be translated right now: ') + String(n.tlErr).slice(0, 80), 6000);
      });
      // OpenAI / 千问：只在这次握手期间、只对这个地址加鉴权头，握手结束立即撤掉
      let ruleId = null;
      const disarm = () => { if (ruleId != null) { const id = ruleId; ruleId = null; XLS.bg('dnr.disarm', { id }).catch(() => {}); } };
      if (p.needsAuthHeader()) {
        ruleId = (await XLS.bg('dnr.arm', { provider: this.settings.provider, url: p.buildUrl() })).id;
        p.on('open', disarm);
      }
      try {
        await Promise.race([
          p.connect(),
          new Promise((_, rej) => setTimeout(() => rej(new Error(T('连接超时（15 秒）', 'Connection timed out (15 s)'))), CONNECT_TIMEOUT)),
        ]);
      } catch (e) {
        p.close();
        throw e;
      } finally {
        disarm();
      }
      return p;
    }

    onDropped(p, msg) {
      this.oldProviders.delete(p);
      if (p !== this.provider) return;
      // 用着用着额度用完了（Gemini 会直接断开连接）：换下一家，不重连
      if (XLS.QUOTA_RE.test(msg)) return this._routeFail(msg);
      this.provider = null;
      this.closeRange();
      const now = performance.now();
      this.drops = this.drops.filter((t) => now - t < 120000).concat(now);
      if (this.drops.length > 3) return this._routeFail(T('连接反复断开：', 'The connection keeps dropping: ') + msg);
      this.ui.message(T('连接断开，正在重连…', 'Disconnected, reconnecting…'), 3000); // loop() 会自动重连
    }

    retire(p) {
      if (!p) return;
      this.oldProviders.add(p);
      p.close().finally(() => this.oldProviders.delete(p));
    }

    fail(msg) {
      // 出错后不自动重连，避免反复扣费；关掉再打开即可重试
      this.halted = true;
      this.connGen++;
      this.connecting = false;
      if (this.provider) { this.retire(this.provider); this.provider = null; }
      if (this.audio) this.audio.active = false;
      this.closeRange();
      this.ui.setState('err', msg);
      this.ui.message('⚠ ' + msg, 15000);
    }

    // 拖动进度条：旧连接收尾（迟到的字幕仍按旧时间轴入库），新位置用新连接
    handleSeek() {
      if (this.stopped) return;
      this.closeRange();
      this.pres.reset();
      if (this.la) this.la.reset();
      if (this.audio) this.audio.resetBuffers();
      if (this.dubPlayer) this.dubPlayer.stop(); // 拖动前排着的译文语音不再播
      if (this.dubber) this.dubber.reset();
      for (const o of this.oldProviders) o.noShow = true;
      if (this.provider) { this.provider.noShow = true; this.retire(this.provider); this.provider = null; } // 拖动前的迟到字幕只入库、不上屏
      this.connGen++; // 正在建立的连接作废
      this.connecting = false;
    }

    // ---------- 音频 ----------
    onChunk(c) {
      const p = this.provider;
      if (!p || !p.ready || this.stopped) return;
      p.sendAudio(c.b64);
      p.sentMs += 100;
      const noSave = !!(this.info.noSave && this.info.noSave()); // 比如 YouTube 正在放广告
      p.anchors.push({ ms: p.sentMs, videoTime: c.videoTime, noSave });
      if (p.anchors.length > 6000) p.anchors.splice(0, 1000);
      p.lastVideoTime = c.videoTime;
      this.usageSec += 0.1;
      const vt = c.videoTime;
      if (noSave) { this.closeRange(); return; } // 广告不算"已翻译"
      if (!this.range || this.range.provider !== p || Math.abs(vt - this.range.b) > 1.5) {
        this.closeRange();
        this.range = { a: vt, b: vt, confirmed: null, provider: p };
      } else {
        this.range.b = vt;
      }
    }

    // 把当前区间里"已经收到字幕"的部分记为已翻译
    commitRange() {
      const r = this.range;
      if (!r || r.confirmed == null) return;
      const end = Math.min(r.b, r.confirmed);
      if (end - r.a < 0.5) return;
      this.cache.covered = XLS.mergeRanges([...this.cache.covered, [r.a, end]]);
      this.pendingCovered = true;
    }
    closeRange() {
      this.commitRange();
      this.range = null;
    }

    msToVideo(p, ms) {
      if (ms == null || !p.anchors.length) return null;
      let best = p.anchors[0];
      for (const a of p.anchors) { if (Math.abs(a.ms - ms) < Math.abs(best.ms - ms)) best = a; }
      if (Math.abs(best.ms - ms) > 2000) return null;
      return best.videoTime + (ms - best.ms) / 1000;
    }

    // ---------- 字幕 ----------
    onSeg(s, p) {
      const vt = p.lastVideoTime ?? this.video.currentTime; // 这条连接自己的"现在"
      if (p.firstSeen[s.id] == null) p.firstSeen[s.id] = vt;
      // 换连接时旧连接收尾的字幕也要交给展示器（不然屏幕上那句一直等不到"说完"）
      if (!this.stopped && (p === this.provider || (this.oldProviders.has(p) && !p.noShow))) this.pres.push(s);
      if (s.final && s.text) this.saveCue(s, p, vt);
    }

    saveCue(s, p, vt) {
      // 这句话是在广告期间说的（或现在正在放广告）：只显示，不存
      const near = (ms) => {
        if (!p.anchors.length) return null;
        if (ms == null) return p.anchors[p.anchors.length - 1];
        return p.anchors.reduce((b, a) => (Math.abs(a.ms - ms) < Math.abs(b.ms - ms) ? a : b));
      };
      if (near(s.audioStartMs)?.noSave || near(s.audioEndMs)?.noSave) { delete p.firstSeen[s.id]; return; }
      const lat = s.kind === 'src' ? this.meta.srcLatency : this.meta.tgtLatency;
      let start = this.msToVideo(p, s.audioStartMs);
      let end = this.msToVideo(p, s.audioEndMs);
      if (start == null) start = Math.max(0, p.firstSeen[s.id] - lat);
      if (end == null) end = Math.max(start + 1, vt - lat * 0.5);
      if (end < start + 0.8) end = start + 0.8;
      delete p.firstSeen[s.id];
      let cue = { id: p.uid + ':' + s.id, s: +start.toFixed(2), e: +end.toFixed(2), t: s.text };
      const arr = this.cache[s.kind];
      const i = arr.findIndex((c) => c.id === cue.id);
      // 同一句后来又补了个标点（segmenter 重发 final）：只改文字，时间保持原样，也不推进"已翻译"边界
      if (i >= 0) { cue = { ...arr[i], t: s.text }; arr[i] = cue; this._cueV = (this._cueV || 0) + 1; }
      else arr.push(cue);
      if (i >= 0) {
        if (this.info.persist !== false) XLS.bg('cache.putCue', { key: this.cacheKey, info: this.cacheInfo(), kind: s.kind, cue }).catch(() => {});
        return;
      }
      // 收到字幕 = 这一段确实处理过了，可以推进"已翻译"的边界
      if (this.range && this.range.provider === p) {
        this.range.confirmed = Math.max(this.range.confirmed ?? -Infinity, end);
      }
      if (this.info.persist === false) return;
      XLS.bg('cache.putCue', { key: this.cacheKey, info: this.cacheInfo(), kind: s.kind, cue }).catch((e) => XLS.log('putCue', e));
    }

    _tgtById() { if (this._tgtMapN !== this.cache.tgt.length || this._tgtMapV !== this._cueV) { this._tgtMap = new Map(this.cache.tgt.map((c) => [c.id, c])); this._tgtMapN = this.cache.tgt.length; this._tgtMapV = this._cueV; } return this._tgtMap; }
    _srcById() { if (this._srcMapN !== this.cache.src.length || this._srcMapV !== this._cueV) { this._srcMap = new Map(this.cache.src.map((c) => [c.id, c])); this._srcMapN = this.cache.src.length; this._srcMapV = this._cueV; } return this._srcMap; }

    // 预读做好的一段：存进缓存，记为已翻译
    addCues(cues, range) {
      this._cueV = (this._cueV || 0) + 1;
      for (const { kind, cue } of cues) {
        const arr = this.cache[kind];
        const i = arr.findIndex((c) => c.id === cue.id);
        if (i >= 0) arr[i] = cue; else arr.push(cue);
      }
      this.cache.src.sort((a, b) => a.s - b.s);
      this.cache.tgt.sort((a, b) => a.s - b.s);
      this.cache.covered = XLS.mergeRanges([...this.cache.covered, range]);
      this._checkSpk();
      if (this.info.persist === false) return;
      XLS.bg('cache.putCues', { key: this.cacheKey, info: this.cacheInfo(), cues, covered: [range] }).catch((e) => XLS.log('putCues', e));
    }
    // 有两个以上说话人时，字幕按人上颜色
    _checkSpk() {
      const set = new Set();
      for (const c of this.cache.src) if (c.spk) set.add(c.spk);
      this.multiSpk = set.size > 1;
    }

    cacheInfo() {
      return { videoKey: this.info.key, lang: this.settings.targetLang, title: this.info.title, url: this.info.url, provider: this.settings.provider, live: this.isLive };
    }

    flush() {
      this.commitRange(); // 连续播放时也定期保存已确认的部分（防止直接关页面丢失）
      if (this.pendingCovered && this.info.persist !== false) {
        this.pendingCovered = false;
        XLS.bg('cache.setCovered', { key: this.cacheKey, info: this.cacheInfo(), covered: this.cache.covered }).catch(() => {});
      }
      if (this.usageSec >= 1) this._flushUsage();
    }
    // 用量按这家记：Gemini 免费层单独记（不花钱）
    _flushUsage() {
      const sec = Math.round(this.usageSec);
      if (sec < 1) return;
      this.usageSec -= sec;
      // 用量按模型记：免费层单独记（不花钱）；听写那几家是 gemini-asr / qwen-asr / openai-asr
      const id = this.cur && this.cur.cid === 'gemini-free' ? (this.cur.tier === 'live' ? 'gemini-asr-free' : 'gemini-free') : this.settings.provider;
      XLS.bg('usage.add', { provider: id, sec }).catch(() => {});
    }

    async stop() {
      if (this.stopped) return;
      this.stopped = true;
      this.connGen++;
      clearInterval(this.timer);
      clearInterval(this.flushTimer);
      if (this.la) this.la.reset();
      if (this.cc) this.cc.stop();
      if (this.nat) { this.nat.restore(); this.nat = null; }
      if (this.dub) { this._duck(false); this.dub = false; }
      if (this.dubPlayer) { this.dubPlayer.close(); this.dubPlayer = null; }
      if (this.dubber) { this.dubber.close(); this.dubber = null; }
      if (this.onSeeking) this.video.removeEventListener('seeking', this.onSeeking);
      if (this.audio) this.audio.active = false;
      const ps = [this.provider, ...this.oldProviders].filter(Boolean);
      this.provider = null;
      this.ui.clear();
      this.ui.message('');
      this.ui.setState('off');
      // 等最后几句译文回来再断开（期间到达的字幕照常保存，并推进已翻译区间）
      await Promise.all(ps.map((p) => p.close()));
      this.closeRange();
      this.flush();
      if (this.audio) this.audio.stop();
    }
  }

  XLS.mergeRanges = (ranges) => {
    const rs = ranges.filter((r) => r[1] > r[0]).map((r) => [r[0], r[1]]).sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const r of rs) {
      const last = out[out.length - 1];
      if (last && r[0] <= last[1] + 0.5) last[1] = Math.max(last[1], r[1]);
      else out.push(r);
    }
    return out;
  };
  XLS.TranslationSession = TranslationSession;
})();
