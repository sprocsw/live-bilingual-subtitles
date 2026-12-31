// 「本机免费」：不填 Key 也能用的那条路。听写用 TinyASR（local/asr-worker.js），翻文字用 Chrome 自带的翻译（Chrome 138 以上）
// 都在这台电脑上算，声音和文字不发给任何人；只有第一次用某种语言时要下一次语言包
// 出错只给代码（离屏页面不知道界面语言），给人看的话在 route-core.js 的 localErr / localSay
(() => {
  const prog = new Map(); // 正在下的：名字 → { kind, lang, p, mb }
  const L = (globalThis.LOCAL = {});

  // ---------- 语言包 ----------
  const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  async function download(url, meta, say) {
    const ac = new AbortController();
    let t; const alive = () => { clearTimeout(t); t = setTimeout(() => ac.abort(), 20000); }; // 20 秒没动静就换下一个地址
    alive();
    try {
      const r = await fetch(url, { signal: ac.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const out = new Uint8Array(meta.size), rd = r.body.getReader();
      let n = 0;
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        if (n + value.length > meta.size) throw new Error('size');
        out.set(value, n); n += value.length; alive(); say(n / meta.size);
      }
      if (n !== meta.size || hex(await crypto.subtle.digest('SHA-256', out)) !== meta.sha) throw new Error('sha');
      return out;
    } finally { clearTimeout(t); ac.abort(); }
  }
  const busy = new Map(); // 同一个文件同时只下一次
  const fetchPack = (file, lang) => {
    if (busy.has(file)) return busy.get(file);
    const job = (async () => {
      const meta = TINY.meta(file), key = TINY.key(file), store = await caches.open(TINY.CACHE);
      const hit = await store.match(key);
      if (hit) return;
      const st = { kind: 'asr', lang: lang || '', p: 0, mb: Math.round(meta.size / 1e6) };
      prog.set(file, st);
      let ok = null;
      for (const src of TINY.SOURCES) {
        try { ok = await download(src + file + '.gz', meta, (p) => { st.p = p; }); break; } catch (e) { console.warn('pack', src, e.message); }
      }
      if (!ok) throw new Error('DL');
      await store.put(key, new Response(ok, { headers: { 'content-length': String(ok.length) } }));
    })().finally(() => { busy.delete(file); prog.delete(file); });
    busy.set(file, job);
    return job;
  };
  async function pack(file, lang) {
    await fetchPack(file, lang);
    const r = await (await caches.open(TINY.CACHE)).match(TINY.key(file));
    if (!r) throw new Error('DL');
    return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }

  // ---------- 听写进程 ----------
  function spawn(on) {
    const w = new Worker('../local/asr-worker.js');
    w.onmessage = async ({ data: m }) => {
      if (m.type !== 'need') return on(m);
      try { const buf = await pack(m.file, m.lang); w.postMessage({ type: 'data', id: m.id, buf }, [buf]); } catch (e) { w.postMessage({ type: 'data', id: m.id, err: e.message }); }
    };
    w.onerror = (e) => { e.preventDefault(); on({ type: 'fail', err: 'CRASH' }); };
    return w;
  }
  const f32 = (b64, skip = 0) => {
    const s = atob(b64), n = (s.length - skip) >> 1, out = new Float32Array(n);
    for (let i = 0; i < n; i++) { const v = s.charCodeAt(skip + 2 * i) | (s.charCodeAt(skip + 2 * i + 1) << 8); out[i] = (v > 32767 ? v - 65536 : v) / 32768; }
    return out;
  };
  // 回放：几个标签页共用一个进程，排队做；五分钟没活就关掉，把内存还回去
  let fw = null, jobs = new Map(), n = 0, idle;
  const endFile = (err) => { fw?.terminate(); fw = null; for (const j of jobs.values()) j.rej(new Error(err)); jobs.clear(); };
  L.asr = ({ wav, sid, hant }) => new Promise((res, rej) => {
    clearTimeout(idle);
    fw = fw || spawn((m) => {
      if (m.type === 'fail') return endFile(m.err);
      const j = jobs.get(m.id);
      if (!j) return;
      jobs.delete(m.id);
      if (!jobs.size) idle = setTimeout(() => endFile('IDLE'), 5 * 60000);
      if (m.err) j.rej(new Error(m.err)); else j.res({ lang: m.lang, words: m.words });
    });
    const id = ++n, pcm = f32(wav, 44); // 前面 44 字节是 WAV 的头
    jobs.set(id, { res, rej });
    fw.postMessage({ type: 'file', id, pcm, sid, hant }, [pcm.buffer]);
  });
  // 直播：每条连接一个进程（网页里的 local-asr 直接连过来，见 providers.js），连接断了就关
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'xls-local-asr') return;
    let said = 0;
    const post = (m) => { try { port.postMessage(m); } catch (e) {} };
    const w = spawn(post);
    const tick = setInterval(() => { const s = L.status(); if (s || said) post({ type: 'say', st: s }); said = !!s; }, 1000);
    port.onMessage.addListener((m) => {
      if (m.a) { const pcm = f32(m.a); w.postMessage({ type: 'push', pcm }, [pcm.buffer]); } else w.postMessage(m);
    });
    port.onDisconnect.addListener(() => { clearInterval(tick); w.terminate(); });
    post({ type: 'ready' });
  });

  // ---------- Chrome 自带的翻译 ----------
  const trs = new Map(); // 'en>zh' → Translator
  const translator = (src, tgt) => {
    const k = src + '>' + tgt;
    if (!trs.has(k)) trs.set(k, (async () => {
      if (typeof Translator === 'undefined') throw new Error('NOTL');
      const o = { sourceLanguage: src, targetLanguage: tgt }, st = await Translator.availability(o).catch(() => 'unavailable');
      if (st === 'unavailable') throw new Error('TLLANG:' + src);
      if (st === 'available') return Translator.create(o);
      const s = { kind: 'tl', lang: src, p: 0 };
      prog.set(k, s);
      try { return await Translator.create({ ...o, monitor: (m) => m.addEventListener('downloadprogress', (e) => { s.p = e.loaded; }) }); } catch (e) {
        throw new Error(e.name === 'NotAllowedError' ? 'TLCLICK' : 'TLDL');
      } finally { prog.delete(k); }
    })().catch((e) => { trs.delete(k); throw e; }));
    return trs.get(k);
  };
  L.tl = async ({ texts, src, tgt }) => {
    const t = await translator(src, tgt), out = [];
    for (const x of texts) out.push(x.trim() ? (await t.translate(x)).trim() : '');
    return { out };
  };
  // 现在在下什么（没有就是 null）
  L.status = () => [...prog.values()][0] || null;
  L.get = async ({ lang }) => { await Promise.all([...Object.keys(TINY.BASE), TINY.fileOf(lang)].map((f) => fetchPack(f, lang))); return { ok: true }; };
})();
