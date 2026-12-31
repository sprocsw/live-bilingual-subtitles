// 三家实时同传服务的适配器。对外统一：connect() / sendAudio(b64) / tick() / close()
// 事件：'seg' {kind:'src'|'tgt', id, text, final, audioStartMs?, audioEndMs?}
//       'audio' {b64, rate}（只在开了「同」时：译文的语音，PCM16 单声道）
//       'ready' | 'rotate'（服务端要求换连接）| 'error' (msg) | 'closed'
(() => {
  const XLS = globalThis.XLS;

  class Emitter {
    constructor() { this._h = {}; }
    on(ev, fn) { (this._h[ev] = this._h[ev] || []).push(fn); return this; }
    emit(ev, ...a) { (this._h[ev] || []).forEach((fn) => { try { fn(...a); } catch (e) { console.error(e); } }); }
  }

  // 服务端的错误：代码和说明都带上（"Arrearage""insufficient_quota" 这类代码才看得出是欠费、额度用完）
  const errText = (e) => (e ? [e.code, e.message].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(T('：', ': ')) : '');

  class BaseProvider extends Emitter {
    constructor(settings, id) {
      super();
      this.id = id;
      this.settings = settings;
      this.meta = XLS.PROVIDERS[id];
      this.sampleRate = this.meta.sampleRate;
      this.ready = false;
      this.closing = false;
      this._queue = [];
      this.src = new XLS.Segmenter('src', (s) => this.emit('seg', s));
      this.tgt = new XLS.Segmenter('tgt', (s) => this.emit('seg', s), { idleMs: 3000 }); // 译文常停在半句等后面的原文：多等一会儿再结句，免得把"正强化"拆成两句
    }
    lang() { return XLS.langCode(this.id, this.settings.targetLang); }
    _send(obj) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); }
    _open(url, protocols) {
      return new Promise((resolve, reject) => {
        const ws = (this.ws = protocols ? new WebSocket(url, protocols) : new WebSocket(url));
        ws.binaryType = 'arraybuffer';
        this._resolveReady = resolve;
        this._rejectReady = reject;
        ws.onopen = () => { this.emit('open'); this.onOpen(); };
        ws.onmessage = (e) => {
          let txt = e.data;
          if (typeof txt !== 'string') txt = new TextDecoder().decode(txt);
          let msg;
          try { msg = JSON.parse(txt); } catch { return; }
          this.onMessage(msg);
        };
        ws.onerror = () => {};
        ws.onclose = (e) => {
          const wasReady = this.ready;
          this.ready = false;
          this.src.finalize(); this.tgt.finalize();
          if (!wasReady && !this.closing) {
            reject(new Error(this.describeClose(e)));
          } else if (!this.closing) {
            this.emit('dropped', this.describeClose(e)); // 用着用着断了：交给会话决定要不要重连
          }
          this.emit('closed');
        };
      });
    }
    describeClose(e) {
      const why = e.reason ? T(`：${e.reason}`, `: ${e.reason}`) : '';
      if (e.code === 1006) return T(`连接失败（${this.meta.name}）。多半是 API Key 不对、没开通这个模型，或网络不通${why}`, `Connection failed (${this.meta.name}). Most likely the API key is wrong, this model isn’t enabled for it, or the network is down${why}`);
      return T(`连接断开 ${e.code}${why}`, `Connection closed ${e.code}${why}`);
    }
    // 握手阶段的错误让 connect() 直接失败（带原因）；用着用着出的错交给会话处理
    reportError(msg) {
      if (!this.ready && this._rejectReady) {
        const rej = this._rejectReady;
        this._rejectReady = null;
        this.closing = true;
        try { this.ws && this.ws.close(); } catch {}
        rej(new Error(msg));
      } else {
        this.emit('error', msg);
      }
    }
    markReady() {
      if (this.ready) return;
      this.ready = true;
      const q = this._queue; this._queue = [];
      q.forEach((b) => this.sendAudio(b));
      this._resolveReady && this._resolveReady();
      this.emit('ready');
    }
    sendAudio(b64) {
      if (this.closing) return;
      if (!this.ready) { this._queue.push(b64); if (this._queue.length > 50) this._queue.shift(); return; }
      this.sendAudioNow(b64);
    }
    tick() { this.src.tick(); this.tgt.tick(); }
    async close() {
      if (this.closing) return;
      this.closing = true;
      try { await this.drain(); } catch {}
      this.src.finalize(); this.tgt.finalize();
      try { this.ws && this.ws.close(); } catch {}
    }
    drain() { return Promise.resolve(); }
    _waitFor(pred, ms) {
      return new Promise((resolve) => {
        const t0 = Date.now();
        const iv = setInterval(() => { if (pred() || Date.now() - t0 > ms || !this.ws || this.ws.readyState > 1) { clearInterval(iv); resolve(); } }, 100);
      });
    }
  }

  // ---------------- Gemini 4 Live Translate ----------------
  class GeminiProvider extends BaseProvider {
    constructor(s) { super(s, 'gemini'); this.maxSessionSec = 9 * 60; }
    needsAuthHeader() { return false; }
    buildUrl() {
      const base = this.settings.devEndpoints?.gemini || 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
      return base + '?key=' + encodeURIComponent(this.settings.keys.gemini);
    }
    async connect() {
      if (!this.settings.keys.gemini) throw new Error(T('还没填 Gemini API Key（设置页）', 'No Gemini API key yet (add it in settings)'));
      return this._open(this.buildUrl());
    }
    onOpen() {
      this._send({
        setup: {
          model: 'models/gemini-4-live-translate',
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          generationConfig: {
            // 默认只要译文文字，不让它生成用不上的中文语音（语音输出占了费用的大头）；开了「同」才要语音
            responseModalities: [this.settings.dub ? 'AUDIO' : 'TEXT'],
            translationConfig: { targetLanguageCode: this.lang(), echoTargetLanguage: false },
          },
        },
      });
    }
    onMessage(m) {
      if (m.setupComplete) return this.markReady();
      if (m.goAway) return this.emit('rotate');
      const sc = m.serverContent;
      if (sc) {
        if (sc.inputTranscription && sc.inputTranscription.text) this.src.add(sc.inputTranscription.text);
        if (sc.outputTranscription && sc.outputTranscription.text) this.tgt.add(sc.outputTranscription.text);
        if (this.settings.dub) for (const p of sc.modelTurn?.parts || []) {
          const d = p.inlineData;
          if (d && d.data && /^audio\//.test(d.mimeType || '')) this.emit('audio', { b64: d.data, rate: +((d.mimeType.match(/rate=(\d+)/) || [])[1]) || 24000 });
        }
      }
      if (m.error) this.reportError(m.error.message || JSON.stringify(m.error));
    }
    sendAudioNow(b64) {
      this._send({ realtimeInput: { audio: { data: b64, mimeType: 'audio/pcm;rate=16000' } } });
    }
    async drain() {
      this._send({ realtimeInput: { audioStreamEnd: true } });
      await new Promise((r) => setTimeout(r, 2500)); // 等最后几句的转写回来
    }
  }

  // ---------------- OpenAI gpt-realtime-translate ----------------
  // 鉴权：后台用 declarativeNetRequest 给本标签页的握手请求加 Authorization 头，Key 不进网页
  class OpenAIProvider extends BaseProvider {
    constructor(s) { super(s, 'openai'); this.maxSessionSec = 25 * 60; }
    needsAuthHeader() { return true; }
    buildUrl() { return (this.settings.devEndpoints?.openai || 'wss://api.openai.com/v1/realtime/translations') + '?model=gpt-realtime-translate'; }
    async connect() {
      if (!this.settings.keys.openai) throw new Error(T('还没填 OpenAI API Key（设置页）', 'No OpenAI API key yet (add it in settings)'));
      return this._open(this.buildUrl());
    }
    onOpen() {
      this._send({
        type: 'session.update',
        session: { audio: { input: { transcription: { model: 'gpt-realtime-whisper' } }, output: { language: this.lang() } } },
      });
      this.markReady();
    }
    onMessage(m) {
      switch (m.type) {
        case 'session.input_transcript.delta': return this.src.add(m.delta);
        case 'session.output_transcript.delta': return this.tgt.add(m.delta);
        // OpenAI 同传关不掉语音（按分钟计费，关了也不省钱）：没开「同」就不理它
        case 'session.output_audio.delta': if (this.settings.dub && m.delta) this.emit('audio', { b64: m.delta, rate: m.sample_rate || 24000 }); return;
        case 'session.closed': this._closedAck = true; return;
        case 'error': return this.reportError(errText(m.error) || T('OpenAI 返回错误', 'OpenAI returned an error'));
      }
    }
    sendAudioNow(b64) { this._send({ type: 'session.input_audio_buffer.append', audio: b64 }); }
    async drain() {
      this._send({ type: 'session.close' });
      await this._waitFor(() => this._closedAck, 8000);
    }
  }

  // ---------------- 千问同传 qwen3.8-livetranslate-flash-realtime ----------------
  class QwenProvider extends BaseProvider {
    constructor(s) {
      super(s, 'qwen');
      this.maxSessionSec = 25 * 60;
      this.items = {};   // 原文 item_id → {startMs, endMs, text}
      this.tgtMap = {};  // 译文 item_id → 原文 item_id
      this.tgtText = {};
    }
    needsAuthHeader() { return true; }
    buildUrl() {
      const { region, workspaceId } = this.settings.qwen;
      const host = workspaceId
        ? `${workspaceId}.${region}.maas.aliyuncs.com`
        : region === 'ap-southeast-1' ? 'dashscope-intl.aliyuncs.com' : 'dashscope.aliyuncs.com';
      return (this.settings.devEndpoints?.qwen || `wss://${host}/api-ws/v1/realtime`) + '?model=qwen3.8-livetranslate-flash-realtime';
    }
    async connect() {
      if (!this.settings.keys.qwen) throw new Error(T('还没填阿里云百炼 API Key（设置页）', 'No Qwen (Alibaba Cloud Model Studio) API key yet (add it in settings)'));
      return this._open(this.buildUrl());
    }
    onOpen() {}
    onMessage(m) {
      switch (m.type) {
        case 'session.created':
          return this._send({
            type: 'session.update',
            session: {
              output_modalities: this.settings.dub ? ['text', 'audio'] : ['text'], // 语音输出另外收钱：开了「同」才要
              // 开了「同」：实时克隆说话人的音色，每段译音前重新取一次，换人（男女老少）就跟着换；不另收钱。不开克隆会一律是女声 Tina
              audio: { input: { format: { type: 'pcm', sample_rate: 16000 } }, ...(this.settings.dub ? { output: { voice: 'default' } } : {}) },
              ...(this.settings.dub ? { enable_voice_clone: true, voice_clone_options: { frequency: 'always' } } : {}),
              translation: { language: this.lang() },
            },
          });
        case 'session.updated': return this.markReady();
        case 'input_audio_buffer.speech_started':
          this.items[m.item_id] = { ...(this.items[m.item_id] || {}), startMs: m.audio_start_ms };
          return;
        case 'input_audio_buffer.speech_stopped':
          this.items[m.item_id] = { ...(this.items[m.item_id] || {}), endMs: m.audio_end_ms };
          return;
        case 'conversation.item.input_audio_transcription.delta': {
          const it = (this.items[m.item_id] = this.items[m.item_id] || {});
          it.text = (it.text || '') + (m.delta || '');
          return this.emit('seg', { kind: 'src', id: m.item_id, text: it.text, final: false, audioStartMs: it.startMs });
        }
        case 'conversation.item.input_audio_transcription.completed': {
          const it = (this.items[m.item_id] = this.items[m.item_id] || {});
          it.text = m.transcript || it.text || '';
          return this.emit('seg', { kind: 'src', id: m.item_id, text: it.text, final: true, audioStartMs: it.startMs, audioEndMs: it.endMs, lang: m.language });
        }
        case 'conversation.item.created':
          if (m.previous_item_id && m.item) this.tgtMap[m.item.id] = m.previous_item_id;
          return;
        case 'response.text.delta':
        case 'response.audio_transcript.delta': {
          this.tgtText[m.item_id] = (this.tgtText[m.item_id] || '') + (m.delta || '');
          const it = this.items[this.tgtMap[m.item_id]] || {};
          return this.emit('seg', { kind: 'tgt', id: m.item_id, pair: this.tgtMap[m.item_id], text: this.tgtText[m.item_id], final: false, audioStartMs: it.startMs });
        }
        case 'response.text.done':
        case 'response.audio_transcript.done': {
          const text = m.text || m.transcript || this.tgtText[m.item_id] || '';
          const it = this.items[this.tgtMap[m.item_id]] || {};
          return this.emit('seg', { kind: 'tgt', id: m.item_id, pair: this.tgtMap[m.item_id], text, final: true, audioStartMs: it.startMs, audioEndMs: it.endMs });
        }
        case 'response.audio.delta': if (this.settings.dub && m.delta) this.emit('audio', { b64: m.delta, rate: 24000 }); return;
        case 'session.finished': this._finished = true; return;
        case 'error': return this.reportError(errText(m.error) || T('千问返回错误', 'Qwen returned an error'));
      }
    }
    sendAudioNow(b64) { this._send({ type: 'input_audio_buffer.append', audio: b64 }); }
    async drain() {
      this._send({ type: 'session.finish' });
      await this._waitFor(() => this._finished, 8000);
    }
  }

  // ================ 第 3 档：实时听写 + 翻文字 ================
  // 听写服务只出原文；每句原文定稿后交给后台的文字翻译（第 1 档，sw.js 的 live.tl），译文带 pair = 原文编号配回这一句。
  // 只要原文（字幕设成「只转录」）时不翻，更省钱。
  class AsrProvider extends BaseProvider {
    constructor(s, id) {
      super(s, id);
      this.tlCtx = [];         // 最近几句 原文 → 译文，给翻译当上下文
      this.tlPending = 0;
      this.tlFails = 0;
      this.noTl = s.subtitleMode === 'source';
      this.langName = (XLS.LANGS.find((l) => l.id === s.targetLang) || XLS.LANGS[0]).name;
    }
    keyName() { return this.meta.keyName; }
    interim(id, text, startMs) {
      if (text) this.emit('seg', { kind: 'src', id, text, final: false, audioStartMs: startMs });
    }
    final(id, text, startMs, endMs) {
      text = String(text || '').trim();
      if (!text) return;
      this.emit('seg', { kind: 'src', id, text, final: true, audioStartMs: startMs, audioEndMs: endMs });
      if (!this.noTl) this._translate(id, text, startMs, endMs);
    }
    async _translate(id, text, startMs, endMs) {
      this.tlPending++;
      try {
        const r = await XLS.bgLocal('live.tl', { text, langName: this.langName, context: this.tlCtx.slice(-3), src: this.srcLang || '' }, (say) => this.emit('note', { say }));
        const tr = String(r?.text || '').trim();
        if (!tr) return;
        this.tlFails = 0;
        this.tlCtx.push({ t: text, tr });
        if (this.tlCtx.length > 6) this.tlCtx.shift();
        this.emit('seg', { kind: 'tgt', id: 't' + id, pair: id, text: tr, final: true, audioStartMs: startMs, audioEndMs: endMs });
        const via = globalThis.XLSRoute?.cand('text', r.cid)?.short || r.via;
        if (via !== this.tlVia) { this.tlVia = via; this.emit('note', { tl: via, why: r.why }); }
      } catch (e) {
        // 文字翻译各家都不行：原文照出，提示一次（不算听写坏了，不换听写那家）
        if (++this.tlFails === 1) this.emit('note', { tlErr: String(e.message || e) });
      } finally { this.tlPending--; }
    }
    async _drainTl() { await this._waitFor(() => this.tlPending <= 0, 6000); }
  }

  // ---------------- Gemini Transcribe Live 1 ----------------
  // 和同传是同一个 Live API 地址，只换模型。临时稿 interimInputTranscription 不断更新，说话人停顿时给定稿 inputTranscription
  // 它的定稿要等说话人停顿较久才来，一段可能有十几秒、好几句（12-16 实测最长 18 秒）。临时稿是这一段从头累积的全文，
  // 所以：临时稿里一句话说完了（句号后面又有新的字），就先把这句定下来、马上去翻；定稿来了只补还没定的那几句。
  // 临时稿开头常带着上一段的最后几个词（" brain. Thanks for"），和上一段定稿的结尾对得上就去掉
  const END = /[.!?。！？]/, CJK_END = /[。！？]/, CLOSE = /["”'’」』）)]/;
  function splitSents(text) {
    const out = [];
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      if (!END.test(text[i])) continue;
      let j = i + 1;
      while (j < text.length && (END.test(text[j]) || CLOSE.test(text[j]))) j++;
      // 英文句号后面要有空格才算句末（20.5、U.S. 不切）；中日文句号直接切
      if (j < text.length && !/\s/.test(text[j]) && !CJK_END.test(text[i])) { i = j - 1; continue; }
      const t = text.slice(start, j).trim();
      if (t) out.push(t);
      start = j; i = j - 1;
    }
    return { done: out, rest: text.slice(start).trim() };
  }
  class GeminiAsrProvider extends AsrProvider {
    constructor(s) { super(s, 'gemini-asr'); this.maxSessionSec = 9 * 60; this.n = 0; this.item = null; this.turnDone = 0; this.lastFinal = ''; }
    needsAuthHeader() { return false; }
    buildUrl() {
      const base = this.settings.devEndpoints?.['gemini-asr'] || this.settings.devEndpoints?.gemini || 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
      return base + '?key=' + encodeURIComponent(this.settings.keys.gemini);
    }
    async connect() {
      if (!this.settings.keys.gemini) throw new Error(T('还没填 Gemini API Key（设置页）', 'No Gemini API key yet (add it in settings)'));
      return this._open(this.buildUrl());
    }
    onOpen() {
      this._send({ setup: { model: 'models/gemini-transcribe-live-1', generationConfig: { responseModalities: ['TEXT'] }, inputAudioTranscription: { languageCodes: [] } } });
    }
    _cur() { return (this.item = this.item || { id: 'g' + ++this.n, startMs: Math.max(0, (this.sentMs || 0) - 1200) }); }
    _lock(text) { // 定下一句（翻译）
      const it = this._cur();
      this.item = null;
      this.final(it.id, text, it.startMs, Math.max(it.startMs + 500, (this.sentMs || 0) - 700));
    }
    _strip(text) { // 去掉开头属于上一段的那几个词：每段只判断一次（看到第一个完整的句子时），之后每次临时稿都照样去掉
      if (this.overlap === undefined) {
        const { done } = splitSents(text);
        if (!done.length) return text;
        this.overlap = this.lastFinal && this.lastFinal.replace(/\s+/g, ' ').trim().endsWith(done[0]) ? done[0] : '';
      }
      if (!this.overlap) return text;
      const i = text.indexOf(this.overlap);
      return i >= 0 && !text.slice(0, i).trim() ? text.slice(i + this.overlap.length) : text;
    }
    onMessage(m) {
      if (m.setupComplete) return this.markReady();
      if (m.goAway) return this.emit('rotate');
      const sc = m.serverContent;
      if (sc?.interimInputTranscription?.text) {
        const { done, rest } = splitSents(this._strip(sc.interimInputTranscription.text));
        // 句号后面已经有新的字：前面这几句说完了
        const ready = rest ? done.length : done.length - 1;
        while (this.turnDone < ready) this._lock(done[this.turnDone++]);
        const show = [...done.slice(this.turnDone), rest].filter(Boolean).join(' ');
        this.pending = show;
        if (show) { const it = this._cur(); this.interim(it.id, show, it.startMs); }
      }
      if (sc?.inputTranscription?.text) {
        const full = sc.inputTranscription.text;
        const { done, rest } = splitSents(full);
        const left = [...done, rest].filter(Boolean).slice(this.turnDone);
        for (const t of left) this._lock(t);
        this.turnDone = 0;
        this.lastFinal = full;
        this.overlap = undefined;
        this.pending = '';
      }
      if (m.error) this.reportError(m.error.message || JSON.stringify(m.error));
    }
    sendAudioNow(b64) { this._send({ realtimeInput: { audio: { data: b64, mimeType: 'audio/pcm;rate=16000' } } }); }
    async drain() {
      this._send({ realtimeInput: { audioStreamEnd: true } });
      await this._waitFor(() => !this.pending, 2500);
      if (this.pending) { const t = this.pending; this.pending = ''; this._lock(t); } // 定稿没等到：临时稿里剩下的就当定稿，照样翻
      await this._drainTl();
    }
  }

  // ---------------- 千问 qwen3-asr-flash-realtime ----------------
  // 协议和千问同传一样（OpenAI Realtime 风格）。text 是这一句已确认不再改的部分，stash 是还会变的尾巴
  class QwenAsrProvider extends AsrProvider {
    constructor(s) { super(s, 'qwen-asr'); this.maxSessionSec = 25 * 60; this.items = {}; }
    needsAuthHeader() { return true; }
    buildUrl() {
      const { region, workspaceId } = this.settings.qwen;
      const host = workspaceId
        ? `${workspaceId}.${region}.maas.aliyuncs.com`
        : region === 'ap-southeast-1' ? 'dashscope-intl.aliyuncs.com' : 'dashscope.aliyuncs.com';
      return (this.settings.devEndpoints?.['qwen-asr'] || this.settings.devEndpoints?.qwen || `wss://${host}/api-ws/v1/realtime`) + '?model=qwen3-asr-flash-realtime';
    }
    async connect() {
      if (!this.settings.keys.qwen) throw new Error(T('还没填阿里云百炼 API Key（设置页）', 'No Qwen (Alibaba Cloud Model Studio) API key yet (add it in settings)'));
      return this._open(this.buildUrl());
    }
    onOpen() {}
    onMessage(m) {
      const it = m.item_id ? (this.items[m.item_id] = this.items[m.item_id] || {}) : null;
      switch (m.type) {
        case 'session.created':
          // 静 0.4 秒算一句说完（默认 0.8 秒，字幕要快一点）
          return this._send({ type: 'session.update', session: { input_audio_format: 'pcm', sample_rate: 16000, input_audio_transcription: {}, turn_detection: { type: 'server_vad', threshold: 0.2, silence_duration_ms: 400 } } });
        case 'session.updated': return this.markReady();
        case 'input_audio_buffer.speech_started': it.startMs = m.audio_start_ms; return;
        case 'input_audio_buffer.speech_stopped': it.endMs = m.audio_end_ms; return;
        case 'conversation.item.input_audio_transcription.text': return this.interim(m.item_id, (m.text || '') + (m.stash || ''), it.startMs);
        case 'conversation.item.input_audio_transcription.completed': {
          this.final(m.item_id, m.transcript, it.startMs, it.endMs);
          delete this.items[m.item_id];
          return;
        }
        case 'session.finished': this._finished = true; return;
        case 'error': return this.reportError(errText(m.error) || T('千问返回错误', 'Qwen returned an error'));
      }
    }
    sendAudioNow(b64) { this._send({ type: 'input_audio_buffer.append', audio: b64 }); }
    async drain() {
      this._send({ type: 'session.finish' });
      await this._waitFor(() => this._finished, 5000);
      await this._drainTl();
    }
  }

  // ---------------- OpenAI gpt-live-transcribe ----------------
  // 这个模型不会自己判断一句话说完没有（不支持 server_vad），要我们自己听：说过话之后静了 0.5 秒，或者一口气说了 12 秒，就提交这一段
  class OpenAIAsrProvider extends AsrProvider {
    constructor(s) {
      super(s, 'openai-asr');
      this.maxSessionSec = 25 * 60;
      this.items = {};
      this.turns = [];          // 已提交、还没对上 item_id 的段落 {startMs, endMs}
      this.vad = { voiced: false, quiet: 0, len: 0, floor: 0, startMs: 0 };
      this.openTurns = 0;       // 提交了还没出定稿的段数
    }
    needsAuthHeader() { return true; }
    buildUrl() { return (this.settings.devEndpoints?.['openai-asr'] || this.settings.devEndpoints?.openai || 'wss://api.openai.com/v1/realtime') + '?intent=transcription'; }
    async connect() {
      if (!this.settings.keys.openai) throw new Error(T('还没填 OpenAI API Key（设置页）', 'No OpenAI API key yet (add it in settings)'));
      return this._open(this.buildUrl());
    }
    onOpen() {
      this._send({ type: 'session.update', session: { type: 'transcription', audio: { input: { format: { type: 'audio/pcm', rate: 24000 }, transcription: { model: 'gpt-live-transcribe' }, turn_detection: null } } } });
    }
    onMessage(m) {
      switch (m.type) {
        case 'session.updated': return this.markReady();
        case 'input_audio_buffer.committed': {
          const t = this.turns.shift() || {};
          this.items[m.item_id] = { ...(this.items[m.item_id] || {}), ...t };
          return;
        }
        case 'conversation.item.input_audio_transcription.delta': {
          const it = (this.items[m.item_id] = this.items[m.item_id] || {});
          it.text = (it.text || '') + (m.delta || '');
          return this.interim(m.item_id, it.text, it.startMs);
        }
        case 'conversation.item.input_audio_transcription.completed': {
          const it = this.items[m.item_id] || {};
          this.openTurns = Math.max(0, this.openTurns - 1);
          this.final(m.item_id, m.transcript ?? it.text, it.startMs, it.endMs);
          delete this.items[m.item_id];
          return;
        }
        case 'conversation.item.input_audio_transcription.failed': this.openTurns = Math.max(0, this.openTurns - 1); return;
        case 'error': {
          const msg = errText(m.error) || T('OpenAI 返回错误', 'OpenAI returned an error');
          if (/commit|buffer too small|no (in)?valid audio/i.test(msg)) return; // 提交了一段太短的：不要紧
          return this.reportError(msg);
        }
      }
    }
    _commit() {
      const v = this.vad;
      this.turns.push({ startMs: v.startMs, endMs: Math.max(v.startMs + 300, (this.sentMs || 0) - v.quiet * 100) });
      this._send({ type: 'input_audio_buffer.commit' });
      this.openTurns++;
      v.voiced = false; v.quiet = 0; v.len = 0;
    }
    sendAudioNow(b64) {
      this._send({ type: 'input_audio_buffer.append', audio: b64 });
      // 音量（均方根）：和背景噪声比，高出一截算在说话
      const bin = atob(b64), n = bin.length >> 1;
      let sum = 0;
      for (let i = 0; i < n; i++) { let x = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); if (x > 32767) x -= 65536; sum += x * x; }
      const rms = Math.sqrt(sum / Math.max(1, n)), v = this.vad;
      v.floor = v.floor ? (rms < v.floor ? rms : v.floor * 0.995 + rms * 0.005) : rms;
      const speech = rms > Math.max(250, v.floor * 2.5);
      if (speech) { if (!v.voiced) { v.voiced = true; v.startMs = Math.max(0, (this.sentMs || 0) - 200); } v.quiet = 0; }
      else if (v.voiced) v.quiet++;
      if (v.voiced) v.len++;
      if (v.voiced && (v.quiet >= 5 || v.len >= 120)) this._commit();
    }
    async drain() {
      if (this.vad.voiced) this._commit();
      await this._waitFor(() => this.openTurns <= 0, 5000);
      await this._drainTl();
    }
  }

  // ---------------- 本机免费：TinyASR ----------------
  // 不连外面的服务，直接连到插件自己的离屏页面（offscreen/local.js），听写进程在那边跑
  // 它按词定稿（commit），后面还没定的放在 partial 里；一句话凑齐了（句号，或停下来不说了）就定下来去翻
  const ABBR = /\b(Mr|Mrs|Ms|Dr|Prof|St|vs|No)\.$/;
  class LocalAsrProvider extends AsrProvider {
    constructor(s) { super(s, 'local-asr'); this.maxSessionSec = 60 * 60; this.n = 0; this.text = ''; this.marks = []; this.part = ''; this.at = 0; }
    needsAuthHeader() { return false; }
    async connect() {
      await XLS.bg('local.ensure');
      return new Promise((resolve) => {
        const port = chrome.runtime.connect({ name: 'xls-local-asr' });
        this._resolveReady = resolve;
        this.ws = { readyState: 1, close: () => { this.ws.readyState = 3; port.disconnect(); this.emit('closed'); } }; // 和别家的连接长得一样，收尾的代码不用分两种
        this.port = port;
        port.onMessage.addListener((m) => this.onMessage(m));
        port.onDisconnect.addListener(() => { this.ws.readyState = 3; if (!this.closing) this.emit('dropped', T('本机听写停了', 'Local speech recognition stopped')); });
        port.postMessage({ type: 'hant', on: this.settings.targetLang === 'zh-Hant' });
      });
    }
    onMessage(m) {
      if (m.type === 'ready') return this.markReady();
      if (m.type === 'say') { const say = globalThis.XLSRoute.localSay(m.st); if (say) this.emit('note', { say }); return; }
      if (m.type === 'fail') return this.reportError(globalThis.XLSRoute.localErr(m.err));
      if (m.type === 'ended') { this._finished = true; return; }
      if (m.type !== 'live') return;
      if (m.lang) this.srcLang = m.lang;
      if (m.words) {
        for (const w of m.words) {
          if (this.text && !w.join) this.text += ' ';
          this.marks.push([this.text.length, w.s * 1000, w.e * 1000]);
          this.text += w.t;
        }
        this.at = Date.now();
        this._cut();
      }
      if (m.partial !== undefined) this.part = (this.text && !m.join ? ' ' : '') + m.partial;
      if (m.eou > 0.5) this._cut(true);
      this._show();
    }
    _show() { const t = (this.text + this.part).trim(); if (t) this.interim('l' + this.n, t, this.marks[0]?.[1] ?? Math.max(0, (this.sentMs || 0) - 1000)); }
    // 把凑齐的句子一句句定下来；all：剩下的半句也定
    _cut(all) {
      for (;;) {
        const { done, rest } = splitSents(this.text);
        let end = -1;
        if (done.length && !(ABBR.test(done[0]) && done.length === 1 && !rest)) end = this.text.indexOf(done[0]) + done[0].length;
        else if (all && this.text.trim()) end = this.text.length;
        else {
          // 一口气说了十秒还没句号：在最后一个逗号处先断
          const long = this.marks.length && this.marks[this.marks.length - 1][2] - this.marks[0][1] > 10000, i = long ? Math.max(...[...',;，、；'].map((c) => this.text.lastIndexOf(c))) : -1;
          if (i > 0) end = i + 1;
        }
        if (end < 0) return;
        const t = this.text.slice(0, end).trim(), mine = this.marks.filter((x) => x[0] < end), rem = this.text.slice(end), pad = rem.length - rem.trimStart().length;
        this.text = rem.trimStart();
        this.marks = this.marks.filter((x) => x[0] >= end).map(([i, s, e]) => [i - end - pad, s, e]);
        if (t && mine.length) this.final('l' + this.n++, t, mine[0][1], mine[mine.length - 1][2]);
      }
    }
    tick() {
      super.tick();
      // 两秒半没有新的字：说话人停了，剩下的半句也定下来
      if (this.text && !this.part.trim() && Date.now() - this.at > 2500) this._cut(true);
    }
    sendAudioNow(b64) { try { this.port.postMessage({ a: b64 }); } catch (e) {} }
    async drain() {
      try { this.port.postMessage({ type: 'end' }); } catch (e) { return; }
      await this._waitFor(() => this._finished, 5000);
      this._cut(true);
      await this._drainTl();
    }
  }

  XLS.createProvider = (settings) => {
    switch (settings.provider) {
      case 'openai': return new OpenAIProvider(settings);
      case 'qwen': return new QwenProvider(settings);
      case 'gemini-asr': return new GeminiAsrProvider(settings);
      case 'qwen-asr': return new QwenAsrProvider(settings);
      case 'openai-asr': return new OpenAIAsrProvider(settings);
      case 'local-asr': return new LocalAsrProvider(settings);
      default: return new GeminiProvider(settings);
    }
  };
  XLS.Emitter = Emitter;
})();
