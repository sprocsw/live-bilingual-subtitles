// 「同」配音（回放提前翻译、翻自带字幕、播放已保存的字幕）：按字幕一句句合成译文语音，播到那句就放
// 不复刻声音（2026-12-07 用户试听复刻版后定）：只要男女别搞错、年龄大概对得上，从千问现成的音色里挑
// - 每一句都让 Gemini 听：接下来几句各截一小段原声，一次发过去，听出每句是谁（代号）、男女、大概年龄，按男女 × 年龄段挑音色；
//   同一个人一直用同一个音色，不同的人尽量不撞。结果记下来，同一个视频再看不再问
//   （2026-12-07 用户反馈黄仁勋被配成女声：整个视频判断一次会被说得多的人占满，按音高分句在真实节目音频上也常错，所以逐句听）
// - 没有 Gemini Key 或调用失败：按这句原声的音高分男女兜底
// - 只合成接下来 18 秒内要说的句子；没点「同」不调用、不花钱
// - 译文常比原话长：合成出来比这句能占的时间长，就在本地压缩时长（音高不变，最多快 1.5 倍）
// - 直播、实时翻译时不走这里：同传服务自己出语音（session.js 的 _playDub）
(() => {
  const XLS = globalThis.XLS;
  const C = { AHEAD: 18, INFLIGHT: 2, CLIP: 6, CLIP_MIN: 2.5, BATCH: 4, LAB_PAR: 2, SPAN: 30, WIN: 45, LATE: 1.2, MAX_FIT: 1.5 };
  // 千问 qwen3-tts-flash 的音色（都能说普通话和英日韩法德俄等）；2026-12-07 实测男声 88～154Hz、女声 186～235Hz。
  // 文档里的老年音色（Eldric Sage、Arthur）说得太慢（同一句 12 秒，别的 5～6 秒），对不上口型，老人用低沉稳重的
  const POOLS = {
    male: { child: ['Pip'], young: ['Ethan', 'Moon'], middle: ['Dolce', 'Andre', 'Kai'], old: ['Neil', 'Andre', 'Kai'] },
    female: { child: ['Bella'], young: ['Cherry', 'Maia', 'Serena'], middle: ['Katerina', 'Sonrisa', 'Elias'], old: ['Elias', 'Sonrisa', 'Katerina'] },
  };
  const ageGroup = (age) => (!Number.isFinite(age) ? 'middle' : age < 14 ? 'child' : age < 30 ? 'young' : age < 55 ? 'middle' : 'old');
  const GRP_NAME = () => ({ child: T('小孩', 'child'), young: T('年轻', 'young'), middle: T('中年', 'middle-aged'), old: T('年长', 'older') });
  const byPitch = (f0) => (f0 >= 165 ? 'female' : 'male');
  const pcmBuf = (ctx, pcm, rate) => {
    const buf = ctx.createBuffer(1, Math.max(1, pcm.length), rate);
    buf.getChannelData(0).set(pcm);
    return buf;
  };
  const fromB64 = (b64) => {
    const bin = atob(b64), n = bin.length >> 1, out = new Float32Array(n);
    for (let i = 0; i < n; i++) { let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); if (v >= 0x8000) v -= 0x10000; out[i] = v / 0x8000; }
    return out;
  };

  // 说话的中位音高（Hz）；估不出返回 0。输入 16kHz
  function pitchOf(pcm16k) {
    const sr = 8000, x = new Float32Array(pcm16k.length >> 1);
    for (let i = 0; i < x.length; i++) x[i] = pcm16k[2 * i];
    const F = 256, lo = Math.floor(sr / 400), hi = Math.ceil(sr / 60), out = [];
    for (let i = 0; i + F + hi < x.length; i += 320) {
      let e = 0;
      for (let k = 0; k < F; k++) e += x[i + k] * x[i + k];
      if (e / F < 1e-4) continue;
      let best = 0, bl = 0;
      for (let l = lo; l <= hi; l++) { let c = 0; for (let k = 0; k < F; k++) c += x[i + k] * x[i + k + l]; if (c > best) { best = c; bl = l; } }
      if (best > 0.4 * e) out.push(sr / bl);
    }
    out.sort((a, b) => a - b);
    return out.length >= 5 ? out[out.length >> 1] : 0;
  }

  // 时长压到 1/f、音高不变（WSOLA：一帧帧叠起来，每帧在附近找和上一帧接得最顺的位置）
  function fitLen(x, f) {
    if (!(f > 1.02)) return x;
    const N = 960, Hs = 480, tol = 240, outN = Math.floor(x.length / f);
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
    const y = new Float32Array(outN + N), w = new Float32Array(outN + N);
    let prev = 0;
    for (let k = 0; ; k++) {
      const op = k * Hs, nom = Math.round(op * f);
      if (op >= outN || nom + N + tol >= x.length) break;
      let pos = nom;
      if (k > 0) {
        const ref = prev + Hs;
        let best = -Infinity;
        for (let d = -tol; d <= tol; d += 2) {
          const p = nom + d;
          if (p < 0) continue;
          let c = 0;
          for (let i = 0; i < Hs; i += 2) c += x[ref + i] * x[p + i];
          if (c > best) { best = c; pos = p; }
        }
      }
      for (let i = 0; i < N; i++) { y[op + i] += x[pos + i] * win[i]; w[op + i] += win[i]; }
      prev = pos;
    }
    const out = new Float32Array(outN);
    for (let i = 0; i < outN; i++) out[i] = w[i] > 1e-3 ? y[i] / w[i] : 0;
    return out;
  }

  class CueDubber {
    constructor(session) {
      this.s = session;
      this.v = session.video;
      this.ctx = null;
      this.bufs = new Map();    // 句子编号 → {st: 'wait'|'ok'|'fail', key, text, s, slot, buf}
      this.played = new Set();
      this.inflight = 0;
      this.lab = new Map();     // 句子编号 → {st: 'wait'|'ok'|'none', voice}
      this.seenP = new Set();   // 已经报过的说话人代号
      this.assigned = new Map(); // 谁用哪个音色
      this.win = null;          // 最近取到的一段原声 {t0, pcm, end}
      this.winBusy = null;
      this.srcs = new Set();
      this.busyUntil = 0;
      this.lang = XLS.langCode('qwen', session.settings.targetLang);
      this.fails = 0;
    }
    // 排查用：写在「同」按钮的 data-d* 上（页面里看得到；扩展内部的变量页面看不到）
    _d(k, v) {
      const b = this.s.ui && this.s.ui.dubBtn;
      if (b) b.dataset['d' + k] = typeof v === 'string' ? v.slice(0, 160) : String(v);
    }
    // 点「同」时调用（在点击里建 AudioContext，浏览器才让出声）
    start() {
      if (!this.ctx || this.ctx.state === 'closed') this.ctx = new AudioContext();
      this.ctx.resume().catch(() => {});
    }
    stopAudio() {
      for (const n of this.srcs) { try { n.stop(); } catch (e) {} }
      this.srcs.clear();
      this.busyUntil = 0;
    }
    // 拖动进度条：正在放的停掉，新位置的句子重新到点播放（合成好的留着，拖回来不再花钱）
    reset() { this.stopAudio(); this.played.clear(); }
    close() {
      this.reset();
      try { this.ctx && this.ctx.close(); } catch (e) {}
      this.ctx = null;
    }

    tick(t, playing) {
      const ctx = this.ctx;
      if (!ctx || this.s.stopped) return;
      if (!playing) { if (ctx.state === 'running') ctx.suspend().catch(() => {}); return; }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const tg = this.s.cache.tgt, srcBy = this.s._srcById();
      const soon = tg.filter((c) => c.s >= t - C.LATE && c.s <= t + C.AHEAD && c.t).sort((a, b) => a.s - b.s);
      // 1. 准备接下来要说的句子（先近后远）
      for (let i = 0; i < soon.length && this.inflight < C.INFLIGHT; i++) {
        const c = soon[i];
        const voice = this._voiceFor(c, soon, srcBy);
        if (!voice) continue;
        const have = this.bufs.get(c.id), key = voice + '|' + c.t;
        if (have && have.key === key) continue;
        let next = Infinity;
        for (const x of tg) if (x.s > c.s + 0.05 && x.s < next) next = x.s;
        const slot = Math.max(0.8, (isFinite(next) ? Math.min(next, c.e + 1.5) : c.e + 0.8) - c.s);
        this._synth(c, voice, key, slot);
      }
      // 2. 到点的句子开始放（迟到超过 1.2 秒就不放了，免得和后面的话错开）
      for (const c of soon) {
        if (c.s > t + 0.05 || this.played.has(c.id)) continue;
        const rec = this.bufs.get(c.id);
        if ((!rec || rec.st === 'wait') && t - c.s < C.LATE) continue;
        this.played.add(c.id);
        if (rec && rec.st === 'ok' && rec.text === c.t) this._play(rec, t - c.s);
      }
      // 3. 很久以前、很远以后的不留着占内存
      if (this.bufs.size > 120) for (const [id, r] of this.bufs) if (r.st !== 'wait' && (r.s < t - 60 || r.s > t + 300)) { this.bufs.delete(id); this.played.delete(id); this.lab.delete(id); }
    }

    // 这句用哪个音色：还没听出是谁就先不配（返回 null，下一轮再看）
    _voiceFor(c, soon, srcBy) {
      const l = this.lab.get(c.id);
      if (!l) { this._label(soon, srcBy); return null; }
      return l.st === 'ok' ? l.voice : null;
    }

    // 播放器缓冲到了哪里（X 只提前缓冲 10 秒左右，2026-12-08 实测）
    _bufEnd() {
      const v = this.v, b = v.buffered, t = v.currentTime;
      for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.5 && b.end(i) >= t) return b.end(i);
      return 0;
    }

    // 接下来还没听过的几句：原声缓冲到了就截（每句开头起 2.5～6 秒），几句一批问 Gemini，最多同时问两批
    // （2026-12-08 实测：一开始就截后面 18 秒的原声，播放器还没缓冲到，截到空的，那些句子全没配上）
    async _label(soon, srcBy) {
      if ((this.labN || 0) >= C.LAB_PAR || performance.now() < (this.labRetryAt || 0)) return;
      // 每句截的原声：这句开头起至少 2.5 秒（字幕常把一句话切成半截，「How many」这种半秒的听不出男女，往后多带一点，多半还是同一个人），最多 6 秒
      const end = (c) => c.s + Math.min(C.CLIP, Math.max(c.e - c.s, C.CLIP_MIN));
      const have = this.v.duration && this._bufEnd() >= this.v.duration - 0.2 ? Infinity : this._bufEnd();
      const todo = soon.filter((c) => !this.lab.has(c.id) && Math.min(end(c), this.v.duration || Infinity) <= have);
      if (!todo.length) return;
      this.labN = (this.labN || 0) + 1;
      const batch = [];
      for (const c of todo) {
        if (batch.length >= C.BATCH || c.s > todo[0].s + C.SPAN) break;
        batch.push(c);
      }
      for (const c of batch) this.lab.set(c.id, { st: 'wait' });
      this.nLab = (this.nLab || 0) + 1;
      this._d('lab', `#${this.nLab} ${batch.length}句 ${batch[0].s.toFixed(1)}-${batch[batch.length - 1].s.toFixed(1)}s 取音`);
      try {
        // 每句截的原声：这句开头起至少 2.5 秒（字幕常把一句话切成半截，「How many」这种半秒的听不出男女，往后多带一点，多半还是同一个人），最多 6 秒
        const end = (c) => c.s + Math.min(C.CLIP, Math.max(c.e - c.s, C.CLIP_MIN));
        const w = await this._window(batch[0].s, Math.min(end(batch[batch.length - 1]), have));
        // 原声没取到（播放器还没缓冲到）：过 3 秒再试
        if (!w) { for (const c of batch) this.lab.delete(c.id); this.labRetryAt = performance.now() + 3000; this._d('lab', `#${this.nLab} 取不到原声，3 秒后再试`); return; }
        const SR = XLS.TAP_SR;
        const pcms = batch.map((c) => {
          const a = Math.max(0, Math.round((c.s - w.t0) * SR)), b = Math.min(w.pcm.length, Math.round((end(c) - w.t0) * SR));
          return b - a > SR * 0.4 ? w.pcm.subarray(a, b) : null;
        });
        // 有的句子没截到原声（缓冲刚被清掉之类）：放回去，过一秒再截
        if (pcms.some((x) => !x)) {
          batch.forEach((c, i) => { if (!pcms[i]) this.lab.delete(c.id); });
          this.labRetryAt = performance.now() + 1000;
          const keep = batch.filter((c, i) => pcms[i]);
          if (!keep.length) return;
          for (let i = batch.length - 1; i >= 0; i--) if (!pcms[i]) { batch.splice(i, 1); pcms.splice(i, 1); }
        }
        const clips = batch.map((c, i) => ({ k: Math.round(c.s * 10), text: srcBy.get(c.id)?.t || '', wav: pcms[i] ? XLS.wavB64(pcms[i]) : '' }));
        let res = null;
        this._d('lab', `#${this.nLab} ${batch.length}句 ${batch[0].s.toFixed(1)}-${batch[batch.length - 1].s.toFixed(1)}s 问 Gemini`);
        const t0 = performance.now();
        try {
          res = await XLS.bg('dub.label', { vkey: this.s.info.key + '#3', clips });
          if (res && res.labels) { this._d('laberr', res.err); res = res.labels; } // Gemini 都没成功：带回出错原因
        } catch (e) { this._d('laberr', e.message || e); console.warn('[XLS] dub label', e); }
        let prev = null;
        const news = [];
        batch.forEach((c, i) => {
          const r = res && res[i];
          let voice = null;
          if (r && r.g) {
            const mine = r.pg && r.g === r.pg; // 和这个人平时的性别一致（一致才用他自己的音色）
            voice = mine ? this._pick('P' + r.p, r.pg, ageGroup(r.page)) : this._pick('~' + r.g, r.g, ageGroup(r.age));
            if (mine && !this.seenP.has(r.p)) {
              this.seenP.add(r.p);
              const gz = r.pg === 'male' ? '男' : '女', grp = ageGroup(r.page);
              news.push(T(`说话人 ${r.p}：${gz}声${r.page ? '、约 ' + r.page + ' 岁' : ''}，用${GRP_NAME()[grp]}${gz}声配音`, `Speaker ${r.p}: ${r.pg}${r.page ? ', about ' + r.page : ''}; using a ${GRP_NAME()[grp]} ${r.pg} voice`));
            }
          } else {
            // 兜底：按这句的音高分男女；量不出就跟上一句
            const f = pcms[i] ? pitchOf(pcms[i]) : 0;
            voice = f > 0 ? this._pick('_' + byPitch(f), byPitch(f), 'middle') : prev;
          }
          prev = voice || prev;
          this.lab.set(c.id, voice ? { st: 'ok', voice } : { st: 'none' });
        });
        if (news.length) this.s.ui.message(news.join(T('；', '; ')), 5000); // 一批里出现几个新的人，一起报
        const got = res ? res.filter((r) => r && r.g).length : 0;
        this._d('lab', `#${this.nLab} ${batch.length}句 ${batch[0].s.toFixed(1)}-${batch[batch.length - 1].s.toFixed(1)}s 好了 ${((performance.now() - t0) / 1000).toFixed(1)}秒 Gemini判了${got}句`);
      } catch (e) {
        for (const c of batch) this.lab.delete(c.id);
        this._d('laberr', 'batch ' + (e.message || e));
        console.warn('[XLS] dub label batch', e);
      } finally {
        this.labN--;
      }
    }

    // 取一段原声（从播放器缓冲里取 45 秒，后面几批接着用）
    async _window(from, to) {
      const inWin = (w) => w && from >= w.t0 && to <= w.end;
      while (this.winBusy) await this.winBusy;
      if (inWin(this.win)) return this.win;
      this.winBusy = XLS.tapAudio(this.v, from - 0.1, C.WIN);
      const r = await this.winBusy.finally(() => { this.winBusy = null; });
      if (r.err) return null;
      return (this.win = { t0: r.t0, pcm: r.pcm, end: r.t0 + r.pcm.length / XLS.TAP_SR });
    }

    // 给某个人（或某类临时用途）分一个音色：同一个视频里不同的人尽量不撞
    _pick(owner, g, grp) {
      const k = owner + '|' + g + '|' + grp;
      if (this.assigned.has(k)) return this.assigned.get(k);
      const pool = POOLS[g][grp] || POOLS[g].middle;
      const used = new Set(this.assigned.values());
      const v = pool.find((x) => !used.has(x)) || pool[this.assigned.size % pool.length];
      this.assigned.set(k, v);
      return v;
    }

    async _synth(c, voice, key, slot) {
      const rec = { st: 'wait', key, text: c.t, s: c.s, slot, voice };
      this.bufs.set(c.id, rec);
      this.inflight++;
      this._d('tts', `${c.s.toFixed(1)}s ${voice} 合成中（同时 ${this.inflight} 句）`);
      try {
        const r = await XLS.bg('dub.tts', { text: c.t, voice, lang: this.lang });
        if (!this.ctx || !r || !r.b64) { rec.st = 'fail'; return; }
        const rate = r.rate || 24000;
        let pcm = fromB64(r.b64);
        // 比这句能占的时间长：压缩时长（音高不变）
        const f = Math.min(C.MAX_FIT, pcm.length / rate / slot);
        if (f > 1.02) pcm = fitLen(pcm, f);
        rec.buf = pcmBuf(this.ctx, pcm, rate);
        rec.st = 'ok';
        this.fails = 0;
        this._d('tts', `${c.s.toFixed(1)}s ${voice} 好了`);
      } catch (e) {
        rec.st = 'fail';
        this._d('ttserr', `${c.s.toFixed(1)}s ${e.message || e}`);
        console.warn('[XLS] dub tts', e);
        if (++this.fails >= 3) { this.fails = 0; this.s.ui.message(T('⚠ 配音合成失败：', '⚠ Dubbing failed: ') + (e.message || String(e)).slice(0, 80), 6000); }
      } finally {
        this.inflight--;
      }
    }

    _play(rec, late) {
      const ctx = this.ctx, now = ctx.currentTime;
      // 放了几句、最晚晚了多少、最近几句用的音色（写在按钮上，测试和排查用）
      const b = this.s.ui.dubBtn;
      this.nPlayed = (this.nPlayed || 0) + 1;
      this.maxLate = Math.max(this.maxLate || 0, late);
      if (b) { b.dataset.played = this.nPlayed; b.dataset.late = this.maxLate.toFixed(2); b.dataset.voice = rec.voice; }
      if (this.s.dub) this.s._duck(true); // 第一句开始放：压低原声（已经压着就不变）
      // 上一句还没说完：剩得不多就接在后面，剩得多就收掉（别两句叠在一起）
      let at = now;
      const left = this.busyUntil - now;
      if (left > 0.6) this.stopAudio();
      else if (left > 0) at = now + left;
      const vr = this.v.playbackRate || 1;
      const n = ctx.createBufferSource();
      n.buffer = rec.buf;
      n.playbackRate.value = vr;
      n.connect(ctx.destination);
      n.onended = () => this.srcs.delete(n);
      n.start(at);
      this.srcs.add(n);
      this.busyUntil = at + rec.buf.duration / vr;
    }
  }

  XLS.CueDubber = CueDubber;
  XLS.DUB = C;
  XLS.DUB_POOLS = POOLS;
  XLS.pitchOf = pitchOf;
  XLS.fitLen = fitLen;
  XLS.dubAgeGroup = ageGroup;
})();
