// 下载 X 的动图：取 MP4、转成 GIF（gif-worker.js）、先放在这里，等网页那边分段取走，或者直接交给浏览器下载
const GIF = (() => {
  const PART = 3 << 20, kept = new Map(); // 编号 → { blob, url }
  let no = 0;
  const free = (id) => { const g = kept.get(id); if (g) { URL.revokeObjectURL(g.url); kept.delete(id); } };
  async function make({ url }) {
    const r = await fetch(url, { credentials: 'omit' });
    if (!r.ok) return { http: r.status };
    const buf = await r.arrayBuffer(), w = new Worker('gif-worker.js');
    let t;
    try {
      const m = await new Promise((res, rej) => {
        t = setTimeout(() => rej(new Error('timeout')), 150000);
        w.onmessage = (e) => res(e.data); w.onerror = (e) => rej(new Error(e.message || 'worker'));
        w.postMessage({ buf }, [buf]);
      });
      if (m.err) throw new Error(m.err);
      const blob = new Blob([m.gif], { type: 'image/gif' }), id = `${Date.now()}-${++no}`;
      kept.set(id, { blob, url: URL.createObjectURL(blob) });
      setTimeout(() => free(id), 10 * 60000);
      return { id, url: kept.get(id).url, size: blob.size, parts: Math.ceil(blob.size / PART) };
    } finally { clearTimeout(t); w.terminate(); }
  }
  async function part({ id, i }) {
    const g = kept.get(id);
    if (!g) throw new Error('gone');
    const s = await new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = () => rej(f.error); f.readAsDataURL(g.blob.slice(i * PART, (i + 1) * PART)); });
    if ((i + 1) * PART >= g.blob.size) free(id); // 最后一段也取走了
    return { b64: s.slice(s.indexOf(',') + 1) };
  }
  return { make, part };
})();
