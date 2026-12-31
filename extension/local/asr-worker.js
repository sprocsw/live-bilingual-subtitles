// 本机听写：在单独的进程里跑 TinyASR（vendor/tinyasr，Rust 编成的 WebAssembly），不占页面、不联网
// 两种用法：file = 回放，一段录音整段认；live = 直播，边进声音边出字
// 语言包、语种识别的数据由离屏页面（offscreen/local.js）下好给过来：这里要用时发 need，等它回
importScripts('packs.js');
const SR = 16000, LEAD = 0.3; // 开头垫 0.3 秒静音：一上来就说话时第一句才不会漏
const BEAM = 1; // 只用 1：实测 4 会整句整句地漏

// ---------- WebAssembly ----------
let modP = null;
const wasmMod = () => (modP = modP || (async () => {
  for (const n of ['tinyasr-relaxed.wasm', 'tinyasr.wasm']) { // 前一个快一点，老浏览器不认就用后一个
    const b = await (await fetch(new URL('../vendor/tinyasr/' + n, self.location.href))).arrayBuffer();
    if (WebAssembly.validate(b)) return WebAssembly.compile(b);
  }
  throw new Error('NOWASM');
})());
class Wasm {
  static async make() { const w = new Wasm(); w.x = (await WebAssembly.instantiate(await wasmMod(), { env: { now: () => performance.now() / 1000 } })).exports; w.err = w.x.tinyasr_alloc(512); return w; }
  put(b) { const p = this.x.tinyasr_alloc(b.length); new Uint8Array(this.x.memory.buffer).set(b, p); return p; }
  cstr(s) { return this.put(new TextEncoder().encode(s + '\0')); }
  str(p) { if (!p) return ''; const m = new Uint8Array(this.x.memory.buffer); let e = p; while (m[e]) e++; return new TextDecoder().decode(m.slice(p, e)); }
  // 把声音放进去调一次 f(句柄, 指针, 采样数)
  pcm(f, h, c) { const n = c.length * 4, p = this.x.tinyasr_alloc(n); new Float32Array(this.x.memory.buffer, p, c.length).set(c); const r = f(h, p, c.length); this.x.tinyasr_dealloc(p, n); return r; }
}

// ---------- 要数据 ----------
const waits = new Map(); let seq = 0;
const need = (file, lang) => new Promise((res, rej) => { const id = ++seq; waits.set(id, { res, rej }); postMessage({ type: 'need', id, file, lang }); });

// ---------- 语种识别 ----------
let lidP = null;
const lid = () => (lidP = lidP || (async () => {
  const [m, v, w] = await Promise.all([need('tinylid.bin'), need('silero_vad.onnx'), Wasm.make()]);
  const h = w.x.tinylid_load(w.put(m), m.length);
  if (!h || w.x.tinylid_set_vad(h, w.put(v), v.length) !== 0) throw new Error('BADPACK');
  return { w, h, all: w.cstr(TINY.LANGS.filter((l) => l !== 'zh-Hant').join(',')), out: w.x.tinyasr_alloc(32), p: w.x.tinyasr_alloc(4) };
})().catch((e) => { lidP = null; throw e; }));
// 返回 { lang, p } 或 null（没人说话）
async function detect(pcm) {
  const { w, h, all, out, p } = await lid(), n = pcm.length * 4, a = w.x.tinyasr_alloc(n);
  new Float32Array(w.x.memory.buffer, a, pcm.length).set(pcm);
  const rc = w.x.tinylid_detect(h, a, pcm.length, all, out, 32, p);
  w.x.tinyasr_dealloc(a, n);
  return rc === 1 ? { lang: w.str(out), p: new Float32Array(w.x.memory.buffer, p, 1)[0] } : null;
}

// ---------- 听写模型：同时只留一个语言包 ----------
let cur = null;
async function model(lang) {
  const file = TINY.fileOf(lang);
  if (cur?.file === file) return cur;
  const [b, v] = await Promise.all([need(file, lang), need('silero_vad.onnx')]);
  cur = null; // 先放掉旧的再装新的，少占内存
  const w = await Wasm.make(), a = w.put(b), M = w.x.tinyasr_load(a, b.length, w.put(v), v.length, w.err, 512);
  w.x.tinyasr_dealloc(a, b.length);
  if (!M) throw new Error('BADPACK');
  return (cur = { file, w, M });
}

// ---------- 回放：整段认 ----------
function decode({ w, M }, lang, pcm, from, to) {
  const lead = Math.round(LEAD * SR), c = new Float32Array(to - from + lead + SR / 2);
  c.set(pcm.subarray(from, to), lead);
  const l = w.cstr(lang), f = w.x.tinyasr_file_new(M, l, BEAM, w.err, 512), out = [];
  if (!f) throw new Error('BADPACK');
  w.pcm(w.x.tinyasr_file_push, f, c);
  w.x.tinyasr_file_finish(f);
  for (let r; (r = w.x.tinyasr_file_next(f));) out.push(...JSON.parse(w.str(r)));
  w.x.tinyasr_file_free(f);
  const off = from / SR - LEAD, end = to / SR;
  const last = out[out.length - 1];
  if (last) last.text = last.text.replace(/(\.\.\.|…)$/, ''); // 声音切在这里，不是说话人没说完
  return out.filter((x) => x.text).map((x) => ({ t: x.text, s: Math.min(end, Math.max(from / SR, x.start + off)), e: Math.min(end, Math.max(from / SR, x.end + off)), join: !!x.join }));
}
// 按音量找出有声音的几段 [采样, 采样]，静了 0.32 秒以上算断开
function voiced(pcm) {
  const F = 320, N = Math.floor(pcm.length / F), db = new Float32Array(N);
  for (let k = 0; k < N; k++) { let q = 0; for (let j = k * F; j < (k + 1) * F; j++) q += pcm[j] * pcm[j]; db[k] = 10 * Math.log10(q / F + 1e-9); }
  const so = Float32Array.from(db).sort(), fl = so[Math.floor(N * 0.1)] ?? -90, pk = so[Math.floor(N * 0.95)] ?? -90;
  const th = Math.max(-55, Math.min(fl + (pk - fl) * 0.3, pk - 18)), out = [];
  let a = -1, z = -1;
  const cut = () => { if (a >= 0) out.push([Math.max(0, a - 6) * F, Math.min(N, z + 9) * F]); a = -1; };
  for (let k = 0; k < N; k++) { if (db[k] > th) { if (a < 0) a = k; z = k; } else if (a >= 0 && k - z >= 16) cut(); }
  cut();
  return out;
}
// 日语、泰语这些词之间不空格的，它一整句才给一个时间：摊到每个字上，字幕才能按时间切
function spread(words) {
  return words.flatMap((w) => {
    const ch = [...w.t];
    if (ch.length < 7 || !/[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u4e00-\u9fff]/.test(w.t)) return [w];
    const d = (w.e - w.s) / ch.length;
    return ch.map((t, i) => ({ t, s: w.s + d * i, e: w.s + d * (i + 1), join: i > 0 || w.join }));
  });
}
const PER_SEG = /^(ja|th|lo|km|my)$/; // 一整句才给一个时间的：按停顿分开认，时间才准
async function transcribe(pcm, lang) {
  const m = await model(lang), segs = voiced(pcm);
  if (PER_SEG.test(lang)) return spread(segs.filter(([a, b]) => b - a > SR * 0.35).flatMap(([a, b]) => decode(m, lang, pcm, a, b)));
  const words = decode(m, lang, pcm, 0, pcm.length);
  // 它偶尔会漏掉夹在两个人中间的短句：有声音却一个字都没出的地方，单独再认一次
  // 空档不到 0.9 秒的不管，补出来和前后的词一样的不要：多半是同一个词的头尾
  const add = [], bare = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  for (const [a, b] of segs) {
    let p = a / SR;
    const gaps = [];
    for (const w of words) { if (w.e <= p) continue; if (w.s >= b / SR) break; if (w.s - p > 0.9) gaps.push([p, w.s]); p = Math.max(p, w.e); }
    if (b / SR - p > 0.9) gaps.push([p, b / SR]);
    for (const [x, y] of gaps) {
      const near = new Set(words.filter((w) => w.e > x - 1.5 && w.s < y + 1.5).map((w) => bare(w.t)));
      // 刚好切在下一个词的开头时，它会整段不出字：先往前缩一点，不行再换两个切点
      let got = [];
      for (const z of [y - 0.25, y, y + 0.3]) if (!got.length) got = decode(m, lang, pcm, Math.round(x * SR), Math.min(pcm.length, Math.round(z * SR))).filter((w) => w.s < y - 0.1);
      if (got.filter((w) => !near.has(bare(w.t))).length > got.length / 2) add.push(...got);
    }
  }
  return spread(add.length ? [...words, ...add].sort((x, y) => x.s - y.s) : words);
}
const lastLang = new Map(); // 视频 → 上一段是什么语言
async function file({ pcm, sid, hant }) {
  const r = await detect(pcm);
  if (!r) return { lang: lastLang.get(sid) || '', words: [] };
  const was = lastLang.get(sid);
  // 中途换语言要很有把握才换：一段里夹几句外语、放段音乐，不值得换（换了可能还要再下一个语言包）
  let lang = was && r.lang !== was && r.p < 0.85 ? was : r.lang;
  lastLang.set(sid, lang);
  if (lastLang.size > 50) lastLang.delete(lastLang.keys().next().value);
  if (lang === 'zh-Hans' && hant) lang = 'zh-Hant';
  return { lang, p: r.p, words: await transcribe(pcm, lang) };
}

// ---------- 直播：边进边出 ----------
const live = { buf: new Float32Array(0), base: 0, lang: '', s: 0, tried: 0, chk: 0, hits: 0, hant: false };
const cat = (a, b) => { const c = new Float32Array(a.length + b.length); c.set(a); c.set(b, a.length); return c; };
function emit(json) {
  const at = live.t0, text = (ws) => (ws || []).map((w, i) => (i && !w.join ? ' ' : '') + w.text).join('');
  for (const e of JSON.parse(json || '[]')) {
    if (e.type === 'commit') postMessage({ type: 'live', lang: live.lang, words: spread(e.words.map((w) => ({ t: w.text, s: w.start + at, e: w.end + at, join: !!w.join }))) });
    else if (e.type === 'partial') { const o = [...(e.open || []), ...(e.tail || [])]; postMessage({ type: 'live', partial: text(o).replace(/(\.\.\.|…)$/, ''), join: !!o[0]?.join }); }
    else if (e.type === 'eou') postMessage({ type: 'live', eou: e.p });
  }
}
function endSession() {
  if (!live.s) return;
  const { w } = live.m;
  emit(w.str(w.x.tinyasr_session_finish(live.s)));
  w.x.tinyasr_session_free(live.s);
  live.s = 0;
}
async function startSession(lang, t0) {
  live.lang = lang === 'zh-Hans' && live.hant ? 'zh-Hant' : lang;
  const m = await model(live.lang), { w, M } = m;
  live.m = m; live.t0 = t0;
  live.s = w.x.tinyasr_session_new(M, w.cstr(live.lang), w.x.tinyasr_clock(), BEAM, 0, w.err, 512);
  if (!live.s) throw new Error('BADPACK');
}
const feed = (pcm) => { const { w } = live.m; emit(w.str(w.pcm(w.x.tinyasr_session_push, live.s, pcm))); };
async function livePush(pcm) {
  live.buf = cat(live.buf, pcm);
  if (!live.s) {
    // 先听两秒半再认是哪种语言；没把握就多听一会儿，最多六秒
    const sec = live.buf.length / SR;
    if (sec < 2.5 || sec - live.tried < 1) return;
    live.tried = sec;
    const r = await detect(live.buf);
    if (r && (r.p >= 0.6 || sec >= 6)) {
      const all = live.buf;
      await startSession(r.lang, live.base / SR - LEAD);
      feed(new Float32Array(LEAD * SR)); feed(all);
      live.chk = 6; live.tried = 0;
    } else if (!r && sec > 12) { const cut = live.buf.length - 2 * SR; live.buf = live.buf.slice(cut); live.base += cut; live.tried = 0; } // 一直没人说话
    return;
  }
  feed(pcm);
  // 留最近 12 秒，隔一阵再听一次是哪种语言：连着两次都很有把握是别的语言才换
  if (live.buf.length > 12 * SR) { const cut = live.buf.length - 12 * SR; live.buf = live.buf.slice(cut); live.base += cut; }
  live.tried += pcm.length / SR;
  if (live.tried < live.chk) return;
  live.tried = 0; live.chk = 10;
  const r = await detect(live.buf), same = !r || r.lang.split('-')[0] === live.lang.split('-')[0];
  live.hits = same || r.p < 0.85 ? 0 : live.hits + 1;
  if (live.hits) live.chk = 3;
  if (live.hits < 2) return;
  live.hits = 0;
  endSession();
  await startSession(r.lang, (live.base + live.buf.length) / SR);
}

// ---------- 消息：一件做完再做下一件 ----------
let chain = Promise.resolve(), backlog = [];
onmessage = ({ data: m }) => {
  if (m.type === 'data') { const w = waits.get(m.id); waits.delete(m.id); return m.err ? w?.rej(new Error(m.err)) : w?.res(new Uint8Array(m.buf)); }
  if (m.type === 'push') { // 攒着的一起送（下语言包那会儿会攒下很多）；太久的扔掉前面的，免得一直追不上
    backlog.push(m.pcm);
    if (backlog.length > 1) return;
    chain = chain.then(async () => {
      let all = backlog.length === 1 ? backlog[0] : backlog.reduce(cat); backlog = [];
      const max = 40 * SR;
      if (all.length > max) { const cut = all.length - max; if (live.s) live.t0 += cut / SR; live.base += cut; all = all.slice(cut); }
      await livePush(all);
    }).catch((e) => postMessage({ type: 'fail', err: e.message || String(e) }));
    return;
  }
  chain = chain.then(async () => {
    if (m.type === 'file') return postMessage({ type: 'done', id: m.id, ...(await file(m)) });
    if (m.type === 'hant') live.hant = m.on;
    if (m.type === 'end') { endSession(); postMessage({ type: 'ended' }); }
  }).catch((e) => postMessage(m.id ? { type: 'done', id: m.id, err: e.message || String(e) } : { type: 'fail', err: e.message || String(e) }));
};
