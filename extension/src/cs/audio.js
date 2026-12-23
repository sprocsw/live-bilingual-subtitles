// 取声音 → 单声道 PCM16（16k/24k）→ 每 100ms 一块
// 两种来源：AudioCapture 直接从 <video> 取（只有这个视频的声音）；
// TabAudioCapture 用整页声音（后台离屏页面用 tabCapture 取到，再一块块转给这里），加密视频也能用
(() => {
  const XLS = globalThis.XLS;

  function int16ToBase64(i16) {
    const u8 = new Uint8Array(i16.buffer, i16.byteOffset, i16.byteLength);
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }

  class AudioCapture {
    /**
     * @param {HTMLVideoElement} video
     * @param {number} outRate 16000 | 24000
     * @param {(chunk:{b64:string, ms:number, videoTime:number, rms:number})=>void} onChunk
     */
    constructor(video, outRate, onChunk, stream = null) {
      this.video = video;
      this.extStream = stream; // 外面给的声音流（离屏页面里的整页声音）
      this.outRate = outRate;
      this.onChunk = onChunk;
      this.active = false;     // 为 false 时丢弃音频（暂停、播到已缓存的部分）
      this.streamMs = 0;       // 已送出的音频总时长（毫秒），供"音频时间 → 视频时间"换算
      this._carry = new Float32Array(0);
      this._pos = 0;
      this._pending = [];
      this._pendingLen = 0;
    }

    async start() {
      if (this.extStream) this.stream = this.extStream;
      else {
        const v = this.video;
        const cap = v.captureStream || v.mozCaptureStream;
        if (!cap) throw Object.assign(new Error(T('浏览器不支持 video.captureStream', 'This browser does not support video.captureStream')), { direct: true });
        try {
          this.stream = cap.call(v);
        } catch (e) {
          // 视频来自别的域名又没开跨域许可（SecurityError），或有版权加密（NotSupportedError）：不让直接取
          throw Object.assign(new Error(T('这个视频不让插件直接取声音', 'This video doesn’t let the extension read its audio')), { direct: true, cause: e });
        }
      }
      const ctx = this.ctx = new AudioContext();
      await ctx.resume();
      // 等的时候已经被停掉了（连点按钮、X 换掉了视频）：引擎已关闭，不再往上接任何东西
      if (this.stopped || ctx.state === 'closed') return;
      this.inRate = ctx.sampleRate;
      this.ratio = this.inRate / this.outRate;
      this.sink = ctx.createGain();
      this.sink.gain.value = 0;
      this.sink.connect(ctx.destination);
      // 优先用 AudioWorklet（新接口，在独立线程处理声音）；网站的安全策略不让加载时，退回旧的 ScriptProcessor
      try {
        await ctx.audioWorklet.addModule(chrome.runtime.getURL('src/pcm-worklet.js'));
        if (this.stopped || ctx.state === 'closed') return;
        this.proc = new AudioWorkletNode(ctx, 'xls-pcm-tap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
        this.proc.port.onmessage = (e) => this._onAudio(e.data);
        this.worklet = true;
      } catch (e) {
        if (this.stopped || ctx.state === 'closed') return;
        this.proc = ctx.createScriptProcessor(4096, 1, 1);
        this.proc.onaudioprocess = (ev) => this._onAudio(ev.inputBuffer.getChannelData(0));
        this.worklet = false;
      }
      this.proc.connect(this.sink);
      this._wire();
      // X 换清晰度或换片源时，音轨会被替换
      this._onTracks = () => this._wire();
      this.stream.addEventListener('addtrack', this._onTracks);
      this.stream.addEventListener('removetrack', this._onTracks);
    }

    _wire() {
      if (this.stopped || !this.ctx || this.ctx.state === 'closed' || !this.proc) return;
      if (this.src) { try { this.src.disconnect(); } catch {} this.src = null; }
      const tracks = this.stream.getAudioTracks();
      if (!tracks.length) return; // 还没有音轨（视频没开始播），等 addtrack
      this.src = this.ctx.createMediaStreamSource(new MediaStream(tracks));
      this.src.connect(this.proc);
    }

    // 暂停、跳转时清空两级缓冲，免得把前后两段声音拼成一块
    resetBuffers() {
      this._carry = new Float32Array(0);
      this._pos = 0;
      this._pending = [];
      this._pendingLen = 0;
    }

    hasAudioTrack() { return !!(this.stream && this.stream.getAudioTracks().length); }

    // 换了一家服务、它要的采样率不一样（OpenAI 24k，其他 16k）
    setRate(r) {
      if (r === this.outRate) return;
      this.outRate = r;
      if (this.inRate) this.ratio = this.inRate / r;
      this.resetBuffers();
    }

    _onAudio(input) {
      if (!this.active) { this.resetBuffers(); return; }
      // 降采样：盒式平均（顺带做了简单的抗混叠）
      const buf = new Float32Array(this._carry.length + input.length);
      buf.set(this._carry); buf.set(input, this._carry.length);
      const r = this.ratio;
      const out = [];
      let pos = this._pos;
      while (pos + r <= buf.length) {
        const a = Math.floor(pos), b = Math.max(a + 1, Math.floor(pos + r));
        let sum = 0;
        for (let i = a; i < b; i++) sum += buf[i];
        out.push(sum / (b - a));
        pos += r;
      }
      const consumed = Math.floor(pos);
      this._carry = buf.slice(consumed);
      this._pos = pos - consumed;
      if (out.length) this._push(Float32Array.from(out));
    }

    _push(f32) {
      this._pending.push(f32);
      this._pendingLen += f32.length;
      const chunkLen = this.outRate / 10; // 100ms
      while (this._pendingLen >= chunkLen) {
        const all = new Float32Array(this._pendingLen);
        let o = 0;
        for (const p of this._pending) { all.set(p, o); o += p.length; }
        const head = all.subarray(0, chunkLen);
        const rest = all.slice(chunkLen);
        this._pending = rest.length ? [rest] : [];
        this._pendingLen = rest.length;
        const i16 = new Int16Array(chunkLen);
        let sq = 0;
        for (let i = 0; i < chunkLen; i++) {
          const s = Math.max(-1, Math.min(1, head[i]));
          sq += s * s;
          i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        this.streamMs += 100;
        this.onChunk({ b64: int16ToBase64(i16), ms: this.streamMs, videoTime: this.video ? this.video.currentTime : 0, rms: Math.sqrt(sq / chunkLen) });
      }
    }

    stop() {
      this.active = false;
      this.stopped = true;
      if (this.stream && this._onTracks) {
        this.stream.removeEventListener('addtrack', this._onTracks);
        this.stream.removeEventListener('removetrack', this._onTracks);
      }
      try { this.proc && this.proc.port && (this.proc.port.onmessage = null); } catch {}
      try { this.proc && this.proc.disconnect(); } catch {}
      try { this.src && this.src.disconnect(); } catch {}
      try { this.ctx && this.ctx.close(); } catch {}
      if (!this.extStream) try { this.stream && this.stream.getTracks().forEach((t) => t.stop()); } catch {}
    }
  }

  // 整页声音：离屏页面已经在取这个标签页的声音（用户点过工具栏图标），这里订阅它转来的 PCM 块
  const TAB_LAG = 0.15; // 声音从离屏页面转过来大约晚这么多秒，记视频时间时扣掉
  // 和后台之间用长连接：这个页面没了（刷新、iframe 被移走），连接自动断开，后台就退订
  class TabAudioCapture {
    constructor(video, outRate, onChunk) {
      this.video = video; this.outRate = outRate; this.onChunk = onChunk;
      this._active = false; this.streamMs = 0; this.alive = false; this.tab = true;
      this.subId = Math.random().toString(36).slice(2);
    }
    // 只在真正要送声音时让离屏页面转发（暂停、播放已缓存的部分时不转发）
    get active() { return this._active; }
    set active(on) {
      on = !!on;
      if (on === this._active) return;
      this._active = on;
      try { this.port && this.port.postMessage({ type: 'active', on }); } catch {}
    }
    start() {
      return new Promise((resolve, reject) => {
        const fail = () => { this.stop(); reject(Object.assign(new Error(T('还没开整页取声音', 'Whole-tab audio is not on yet')), { needTab: true })); };
        this.port = chrome.runtime.connect({ name: 'xls-tabaudio' });
        this.port.onDisconnect.addListener(() => { this.alive = false; if (this._pending) { this._pending = false; fail(); } });
        this._pending = true;
        this.port.onMessage.addListener((m) => {
          if (m.type === 'ok' || m.type === 'fail') {
            if (!this._pending) return;
            this._pending = false;
            if (m.type === 'fail') return fail();
            this.alive = true;
            if (this._active) this.port.postMessage({ type: 'active', on: true });
            return resolve();
          }
          if (m.type === 'tabaudio.ended') { this.alive = false; return; }
          if (m.type !== 'tabaudio.chunk' || !this._active) return;
          this.streamMs += 100;
          const v = this.video;
          this.onChunk({ b64: m.b64, ms: this.streamMs, videoTime: Math.max(0, v.currentTime - TAB_LAG * (v.playbackRate || 1)), rms: m.rms });
        });
        this.port.postMessage({ type: 'sub', subId: this.subId, rate: this.outRate });
      });
    }
    hasAudioTrack() { return this.alive; }
    // 「同」：整页取声音时，译文语音要在离屏页面里播（在网页里播会被一起录进去、又送去翻译），原声也在那里压低
    dub(b64, rate) { try { this.port && this.port.postMessage({ type: 'dub', b64, rate }); } catch {} }
    duck(on) { try { this.port && this.port.postMessage({ type: 'duck', on: !!on }); } catch {} }
    resetBuffers() {}
    stop() {
      this._active = false; this.alive = false;
      try { this.port && this.port.disconnect(); } catch {}
      this.port = null;
    }
  }

  // 「同」：把同传服务发来的译文语音（PCM16 单声道，base64）按顺序接着播
  // 落后太多（网络卡了一阵、一下子来了一大堆）就丢掉积压的，从现在接着播，免得语音越拖越晚
  class DubPlayer {
    constructor() { this.ctx = null; this.next = 0; this.srcs = new Set(); }
    play(b64, rate = 24000) {
      if (!this.ctx || this.ctx.state === 'closed') { this.ctx = new AudioContext(); this.next = 0; }
      const ctx = this.ctx;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const bin = atob(b64), n = bin.length >> 1;
      if (!n) return;
      const buf = ctx.createBuffer(1, n, rate), ch = buf.getChannelData(0);
      for (let i = 0; i < n; i++) { let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); if (v >= 0x8000) v -= 0x10000; ch[i] = v / 0x8000; }
      const now = ctx.currentTime;
      if (this.next - now > 4) this.stop();
      const at = Math.max(now + 0.05, this.next);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.onended = () => this.srcs.delete(src);
      src.start(at);
      this.srcs.add(src);
      this.next = at + buf.duration;
    }
    stop() { for (const s of this.srcs) { try { s.stop(); } catch {} } this.srcs.clear(); this.next = 0; }
    close() { this.stop(); try { this.ctx && this.ctx.close(); } catch {} this.ctx = null; }
  }

  XLS.DubPlayer = DubPlayer;
  XLS.AudioCapture = AudioCapture;
  XLS.TabAudioCapture = TabAudioCapture;
})();
