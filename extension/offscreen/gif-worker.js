// X 的动图 → 真的 GIF。GIF 一传到 X 上就被转成没有声音的 MP4，原来的文件拿不到，只能在这台电脑上转回来
// 步骤：拆 MP4 拿到每一帧 → 浏览器自带的解码器解出画面 → 每帧挑 255 种颜色 → 只存和前面不一样的地方 → 写成 GIF
// 画面大小、每帧停多久都和 X 上的一样，一直循环
self.onmessage = async ({ data }) => {
  try { const r = await convert(data.buf); self.postMessage({ ok: 1, ...r }, [r.gif]); } catch (e) { self.postMessage({ err: e.message || String(e) }); }
};

// ---------- 拆 MP4：只要画面那一轨 ----------
function demux(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf);
  const boxes = (a, b) => {
    const out = [];
    while (a + 8 <= b) {
      let n = v.getUint32(a), h = 8;
      if (n === 1) { n = Number(v.getBigUint64(a + 8)); h = 16; } else if (n === 0) n = b - a;
      if (n < h || a + n > b) break;
      out.push({ t: String.fromCharCode(...u8.subarray(a + 4, a + 8)), a: a + h, b: a + n });
      a += n;
    }
    return out;
  };
  const find = (p, ...path) => { for (const t of path) { p = p && boxes(p.a, p.b).find((x) => x.t === t); } return p; };
  const moov = find({ a: 0, b: buf.byteLength }, 'moov');
  if (!moov) throw new Error('no moov');
  for (const trak of boxes(moov.a, moov.b).filter((x) => x.t === 'trak')) {
    const mdia = find(trak, 'mdia'), hdlr = find(mdia, 'hdlr');
    if (!hdlr || v.getUint32(hdlr.a + 8) !== 0x76696465) continue; // vide
    const mdhd = find(mdia, 'mdhd'), scale = v.getUint32(mdhd.a + (u8[mdhd.a] === 1 ? 20 : 12)), stbl = find(mdia, 'minf', 'stbl');
    const T = (t) => { const x = find(stbl, t); return x && { n: v.getUint32(x.a + 4), at: x.a + 8 }; };
    const stsd = find(stbl, 'stsd'), avc1 = boxes(stsd.a + 8, stsd.b)[0];
    const avcC = avc1 && /^avc[13]$/.test(avc1.t) && boxes(avc1.a + 78, avc1.b).find((x) => x.t === 'avcC');
    if (!avcC) throw new Error('codec ' + avc1?.t);
    const desc = u8.slice(avcC.a, avcC.b), codec = avc1.t + '.' + [...desc.subarray(1, 4)].map((x) => x.toString(16).padStart(2, '0')).join('');
    const stsz = find(stbl, 'stsz'), one = v.getUint32(stsz.a + 4), count = v.getUint32(stsz.a + 8);
    if (!count) throw new Error('no samples');
    const s = Array.from({ length: count }, (_, i) => ({ size: one || v.getUint32(stsz.a + 12 + i * 4), dts: 0, cts: 0, key: true }));
    // 每一帧在文件的什么位置
    const co64 = T('co64'), stco = co64 || T('stco'), stsc = T('stsc');
    const off = (i) => (co64 ? Number(v.getBigUint64(co64.at + i * 8)) : v.getUint32(stco.at + i * 4));
    for (let c = 0, r = 0, i = 0; c < stco.n && i < count; c++) {
      while (r + 1 < stsc.n && v.getUint32(stsc.at + (r + 1) * 12) <= c + 1) r++;
      let p = off(c);
      for (let k = v.getUint32(stsc.at + r * 12 + 4); k > 0 && i < count; k--, i++) { s[i].off = p; p += s[i].size; }
    }
    const runs = (t, fn) => { if (t) for (let k = 0, i = 0; k < t.n; k++) for (let n = v.getUint32(t.at + k * 8); n > 0 && i < count; n--) fn(s[i++], t.at + k * 8 + 4); };
    let d = 0;
    runs(T('stts'), (x, p) => { x.dts = d; x.dur = v.getUint32(p); d += x.dur; });
    runs(T('ctts'), (x, p) => { x.cts = v.getInt32(p); });
    const stss = T('stss');
    if (stss) { s.forEach((x) => { x.key = false; }); for (let k = 0; k < stss.n; k++) { const x = s[v.getUint32(stss.at + k * 4) - 1]; if (x) x.key = true; } }
    if (s.some((x) => x.off === undefined || x.off + x.size > buf.byteLength)) throw new Error('bad sample');
    return { codec, desc, height: v.getUint16(avc1.a + 26), color: boxes(avc1.a + 78, avc1.b).some((x) => x.t === 'colr'), samples: s.map((x) => ({ key: x.key, data: u8.subarray(x.off, x.off + x.size), at: (x.dts + x.cts) / scale, dur: (x.dur || 0) / scale })) };
  }
  throw new Error('no video');
}

// ---------- 挑颜色：把用到的颜色一分为二，再一分为二……直到 255 组，每组取平均 ----------
const HN = 65536, hc = new Uint32Array(HN), hr = new Float64Array(HN), hg = new Float64Array(HN), hb = new Float64Array(HN), near = new Int16Array(HN);
const bin = (r, g, b) => ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
function palette(used, max) {
  const n = used.length, R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n), W = new Float32Array(n);
  used.forEach((k, i) => { W[i] = hc[k]; R[i] = hr[k] / hc[k]; G[i] = hg[k] / hc[k]; B[i] = hb[k] / hc[k]; });
  const ch = [R, G, B];
  const stat = (ix) => {
    let w = 0; const m = [0, 0, 0], q = [0, 0, 0];
    for (const i of ix) { w += W[i]; for (let c = 0; c < 3; c++) { const x = ch[c][i]; m[c] += x * W[i]; q[c] += x * x * W[i]; } }
    const va = [0, 1, 2].map((c) => q[c] - m[c] * m[c] / w), c = va.indexOf(Math.max(...va));
    return { ix, m: m.map((x) => x / w), c, e: ix.length > 1 ? va[c] : 0 };
  };
  const bs = [stat(used.map((_, i) => i))];
  while (bs.length < max) {
    let at = -1, e = 0.5;
    bs.forEach((b, i) => { if (b.e > e) { e = b.e; at = i; } });
    if (at < 0) break;
    const b = bs[at], x = ch[b.c], lo = b.ix.filter((i) => x[i] <= b.m[b.c]), hi = b.ix.filter((i) => x[i] > b.m[b.c]);
    if (!lo.length || !hi.length) { b.e = 0; continue; }
    bs[at] = stat(lo); bs.push(stat(hi));
  }
  return bs.map((b) => b.m.map((x) => Math.round(x)));
}

// ---------- 写 GIF ----------
class Out {
  constructor() { this.b = new Uint8Array(1 << 20); this.n = 0; }
  need(k) { if (this.n + k > this.b.length) { const b = new Uint8Array(Math.max(this.b.length * 2, this.n + k)); b.set(this.b.subarray(0, this.n)); this.b = b; } }
  put(...a) { this.need(a.length); for (const x of a) this.b[this.n++] = x; }
  u16(x) { this.put(x & 255, (x >> 8) & 255); }
}
const HS = 1 << 14, hk = new Int32Array(HS), hv = new Uint16Array(HS);
function lzw(out, px, bits) {
  out.put(bits);
  const clear = 1 << bits;
  let size = bits + 1, next = clear + 2, acc = 0, nb = 0, len = 0;
  out.need(px.length * 2 + 1024);
  const b = out.b; let p = out.n, head = p++; // head：这一段的长度写在哪
  const emit = (c) => { acc |= c << nb; nb += size; while (nb >= 8) { b[p++] = acc & 255; acc >>>= 8; nb -= 8; if (++len === 255) { b[head] = 255; head = p++; len = 0; } } };
  hk.fill(-1); emit(clear);
  let cur = px[0];
  for (let i = 1; i < px.length; i++) {
    const c = px[i], key = (cur << 8) | c;
    let h = ((cur * 40503) ^ (c * 2654)) & (HS - 1);
    while (hk[h] !== -1 && hk[h] !== key) h = (h + 1) & (HS - 1);
    if (hk[h] === key) { cur = hv[h]; continue; }
    emit(cur);
    if (next < 4096) { hk[h] = key; hv[h] = next; if (next++ === 1 << size) size++; } else { emit(clear); hk.fill(-1); size = bits + 1; next = clear + 2; }
    cur = c;
  }
  emit(cur); emit(clear + 1);
  if (nb) { b[p++] = acc & 255; len++; }
  if (len) { b[head] = len; b[p++] = 0; } else b[head] = 0;
  out.n = p;
}

const SAME = 10; // 三种颜色加起来差不到这么多，就当这个点没变（压视频留下的杂点），不重写：文件小很多，静止的地方也不闪
async function convert(buf) {
  const m = demux(buf), out = new Out();
  const cfg = { codec: m.codec, description: m.desc, hardwareAcceleration: 'prefer-software' };
  if (!(await VideoDecoder.isConfigSupported(cfg).catch(() => ({}))).supported) delete cfg.hardwareAcceleration;
  let W = 0, H = 0, g = null, ref = null, idx = null, frames = 0, bad = null;
  const t0 = Math.min(...m.samples.map((s) => s.at)), end = Math.max(...m.samples.map((s) => s.at + s.dur)) - t0;
  const cs = (t) => Math.round(t * 100);
  let shownAt = 0, delayAt = 0; // 正显示的这帧从什么时候开始、它的时长写在哪
  const wait = (t) => { const d = Math.max(2, cs(t) - shownAt); out.b[delayAt] = d & 255; out.b[delayAt + 1] = d >> 8; };
  function frame(f) {
    const t = f.timestamp / 1e6;
    if (!g) {
      W = f.displayWidth; H = f.displayHeight;
      g = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true });
      ref = new Uint8ClampedArray(W * H * 4); idx = new Uint8Array(W * H);
      out.put(...[...'GIF89a'].map((c) => c.charCodeAt(0))); out.u16(W); out.u16(H); out.put(0x70, 0, 0);
      out.put(0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0); // 一直循环
    } else if (cs(t) - shownAt < 2) return; // GIF 最快一秒 50 帧，再快的跳过
    g.drawImage(f, 0, 0, W, H);
    const px = g.getImageData(0, 0, W, H).data, first = !frames, used = [];
    let x0 = W, x1 = -1, y0 = H, y1 = -1;
    for (let y = 0, i = 0, q = 0; y < H; y++) for (let x = 0; x < W; x++, i += 4, q++) {
      const r = px[i], gg = px[i + 1], b = px[i + 2];
      if (!first && Math.abs(r - ref[i]) + Math.abs(gg - ref[i + 1]) + Math.abs(b - ref[i + 2]) < SAME) { idx[q] = 0; continue; }
      idx[q] = 1; ref[i] = r; ref[i + 1] = gg; ref[i + 2] = b;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y;
      const k = bin(r, gg, b);
      if (!hc[k]++) used.push(k);
      hr[k] += r; hg[k] += gg; hb[k] += b;
    }
    if (x1 < 0) return; // 和前面一模一样：前一帧多停一会儿
    const pal = palette(used, 255), none = pal.length;
    for (const k of used) {
      const r = hr[k] / hc[k], gg = hg[k] / hc[k], b = hb[k] / hc[k];
      let best = 0, d0 = Infinity;
      for (let j = 0; j < pal.length; j++) { const c = pal[j], a = r - c[0], e = gg - c[1], h = b - c[2], d = a * a * 3 + e * e * 6 + h * h; if (d < d0) { d0 = d; best = j; } }
      near[k] = best; hc[k] = hr[k] = hg[k] = hb[k] = 0;
    }
    let bits = 2; while (1 << bits < none + 1) bits++;
    const w = x1 - x0 + 1, h = y1 - y0 + 1, cut = new Uint8Array(w * h);
    for (let y = 0, o = 0; y < h; y++) for (let x = 0, q = (y + y0) * W + x0; x < w; x++, q++, o++) cut[o] = idx[q] ? near[bin(ref[q * 4], ref[q * 4 + 1], ref[q * 4 + 2])] : none;
    if (frames++) wait(t);
    shownAt = first ? 0 : cs(t);
    out.put(0x21, 0xf9, 4, (1 << 2) | 1); delayAt = out.n; out.u16(0); out.put(none, 0);
    out.put(0x2c); out.u16(x0); out.u16(y0); out.u16(w); out.u16(h); out.put(0x80 | (bits - 1));
    for (let j = 0; j < 1 << bits; j++) out.put(...(pal[j] || [0, 0, 0]));
    lzw(out, cut, bits);
  }
  // X 的动图多半没标明颜色标准：网页上播的时候，Chrome 对不到 720 高的按 601 算，逐帧解码却按 709 算，颜色会偏。这里跟播放时一样；标明了的以标明的为准
  const sd = { primaries: 'smpte170m', transfer: 'smpte170m', matrix: 'smpte170m', fullRange: false };
  const dec = new VideoDecoder({ output: (f) => { try { if (!bad) frame(f); } catch (e) { bad = e; } finally { f.close(); } }, error: (e) => { bad = e; } });
  dec.configure(m.height < 720 && !m.color ? { ...cfg, colorSpace: sd } : cfg);
  for (const s of m.samples) {
    while (!bad && dec.decodeQueueSize > 8) await new Promise((r) => setTimeout(r, 1));
    if (bad) throw bad;
    dec.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: Math.round((s.at - t0) * 1e6), data: s.data }));
  }
  await dec.flush(); dec.close();
  if (bad) throw bad;
  if (!frames) throw new Error('no frames');
  wait(end);
  out.put(0x3b);
  return { gif: out.b.slice(0, out.n).buffer, w: W, h: H, frames };
}
