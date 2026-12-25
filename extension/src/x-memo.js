// X 帖子的记录：翻译、分析、接着问的问答，存在这台电脑的浏览器里（单独一个库，不和字幕混在一起）
// 一条记录：{ key: 帖子编号|目标语言, at: 最后一次打开, up: 最后一次改动, asked: 有分析或问答才有, tr: [[原文, 译文]], via, an: { text, src, via, at, ctx, turns, next } }
const DAY = 864e5;
export const MEMO_DAYS = 30; // 多少天没打开就清理（设置项 xMemoDays，0 = 不保存）
export const cutoff = (days, now = Date.now()) => (days > 0 ? now - days * DAY : Infinity);

// 同一条帖子可能在两个标签页里都开着：存的时候把两边的问答合起来，免得后存的盖掉先存的
// 返回 mixed：合进来了对方没有的东西（那一页下次打开时要重新取）
export function merge(old, rec) {
  if (!old) return { rec, mixed: false };
  const out = { ...rec, tr: [...new Map([...(old.tr || []), ...(rec.tr || [])])], via: rec.via || old.via }, a = old.an, b = rec.an;
  let mixed = false;
  if (a && !b) { out.an = a; mixed = true; } else if (a && b) {
    const have = new Set(b.turns.map((t) => t.at)), extra = a.turns.filter((t) => !have.has(t.at));
    out.an = { ...b, turns: [...extra, ...b.turns].sort((x, y) => x.at - y.at) };
    if (a.text && (!b.text || (a.at || 0) > (b.at || 0))) { for (const k of ['text', 'src', 'via', 'at', 'ctx', 'hide']) out.an[k] = a[k]; mixed = true; }
    out.an.ctx ||= a.ctx;
    mixed ||= extra.length > 0;
  }
  return { rec: out, mixed };
}

let dbp = null;
function db() {
  dbp ||= new Promise((resolve, reject) => {
    const req = indexedDB.open('xls-posts', 1);
    req.onupgradeneeded = () => {
      const s = req.result.createObjectStore('posts', { keyPath: 'key' });
      s.createIndex('at', 'at');
      s.createIndex('asked', ['asked', 'at']);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbp = null; reject(req.error); };
  });
  return dbp;
}
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function tx(mode, fn) {
  const t = (await db()).transaction('posts', mode);
  const done = new Promise((res, rej) => { t.oncomplete = () => res(); t.onabort = t.onerror = () => rej(t.error); });
  const out = await fn(t.objectStore('posts'));
  await done;
  return out;
}

// 打开帖子时取；取到就把「最后一次打开」改成现在
export const get = (key, days) => tx('readwrite', async (s) => {
  const r = await reqP(s.get(key));
  if (!r || r.at < cutoff(days)) return null;
  s.put({ ...r, at: Date.now() });
  return r;
});
export const put = (key, rec, days) => tx('readwrite', async (s) => {
  const now = Date.now(), old = await reqP(s.get(key));
  const m = merge(old && old.at >= cutoff(days) ? old : null, rec);
  const out = { ...m.rec, key, at: now, up: now };
  if (out.an) out.asked = 1; else delete out.asked;
  s.put(out);
  return { up: m.mixed ? 0 : now, asked: !!out.an };
});
// 有分析或问答的帖子编号：页面上给「问」点个小点
export const askedKeys = (days) => tx('readonly', (s) => (days > 0 ? reqP(s.index('asked').getAllKeys(IDBKeyRange.bound([1, cutoff(days)], [1, Infinity]))) : []));
export const stat = (days) => tx('readonly', async (s) => {
  const all = days > 0 ? await reqP(s.index('at').getAll(IDBKeyRange.lowerBound(cutoff(days)))) : [];
  return { n: all.length, asked: all.filter((r) => r.asked).length, bytes: new Blob(all.map((r) => JSON.stringify(r))).size };
});
export const prune = (days) => tx('readwrite', async (s) => {
  const keys = await reqP(s.index('at').getAllKeys(IDBKeyRange.upperBound(cutoff(days), true)));
  for (const k of keys) s.delete(k);
  return keys.length;
});
export const clear = () => tx('readwrite', (s) => reqP(s.clear()));
