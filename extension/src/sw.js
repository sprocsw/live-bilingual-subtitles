import './i18n.js'; // 设置 globalThis.T、globalThis.XLSI18N（界面语言）
import './route-core.js'; // 设置 globalThis.XLSRoute
import { toSentences, secOf } from './la-core.js';
import { copyText, askedText } from './x-copy.js';
import { mediaPlan, mediaUrlOk, isGif } from './x-media.js';
import { plan, newer, seriesOf, priceTable } from './model-up.js';
import { canWeb, fillWeb, toResponses, toGemini, collector } from './x-web.js';
import * as memo from './x-memo.js';
import { whyPrompt, whyFacts, whyEnd } from './x-why.js';
import { askRules, askChat, guessChat, cleanGuess } from './next-ask.js';
import { editPrompt, askEditPrompt, shortenPrompt, cleanEdit, editDiff, xLen, X_MAX, EDIT_LANGS } from './x-edit.js';
// 后台：字幕缓存（IndexedDB）、用量统计、给 WebSocket 握手加鉴权头（declarativeNetRequest）

// ---------------- IndexedDB ----------------
let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open('xls', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('tracks', { keyPath: 'key' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbp = null; reject(req.error); };
    });
  }
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('tracks', mode);
    const store = t.objectStore('tracks');
    let result;
    Promise.resolve(fn(store, (r) => { result = r; })).catch(reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error(T('IndexedDB 事务中止', 'IndexedDB transaction aborted')));
  });
}
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

async function getTrack(key) { return tx('readonly', async (s, set) => set(await reqP(s.get(key)))); }

// 同一条记录的写入排队执行，避免并发覆盖
const locks = new Map();
function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(key, next.catch(() => {}));
  return next;
}

function upsert(key, info, mutate) {
  return withLock(key, () => tx('readwrite', async (s) => {
    const now = Date.now();
    let rec = await reqP(s.get(key));
    if (!rec) rec = { key, createdAt: now, src: [], tgt: [], covered: [] };
    Object.assign(rec, info || {}, { updatedAt: now });
    mutate(rec);
    s.put(rec);
  }));
}

function mergeRanges(ranges) {
  const rs = ranges.filter((r) => r[1] > r[0]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const r of rs) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 0.5) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

// ---------------- 鉴权头 ----------------
// 每次握手单独一条规则：只匹配这一个地址、这一个标签页的 websocket 请求；握手结束立即删除。
// （插件自己页面发出的 WebSocket 不会被 declarativeNetRequest 改写，所以握手只能在内容脚本里做）
const ALLOWED_HOSTS = {
  openai: (h) => h === 'api.openai.com',
  qwen: (h) => h === 'dashscope.aliyuncs.com' || h === 'dashscope-intl.aliyuncs.com' || /^[\w-]+\.(cn-beijing|ap-southeast-1)\.maas\.aliyuncs\.com$/.test(h),
};
let ruleSeq = Math.floor(Math.random() * 1e8) + 1;
const ruleTabs = new Map(); // ruleId → tabId

// 要用 Key 的地方都从这里读设置：开了「关闭所有 Key」就当一把都没填
const useSettings = async () => XLSRoute.live((await chrome.storage.local.get('settings')).settings);
async function arm(tabId, provider, url, dev) {
  const settings = await useSettings();
  provider = { 'qwen-asr': 'qwen', 'openai-asr': 'openai' }[provider] || provider; // 实时听写和同传用同一家的同一把 Key
  const key = settings?.keys?.[provider];
  if (!key) throw new Error(T('没有填 ', 'No API key for ') + provider + T(' 的 API Key', ''));
  const u = new URL(url);
  const devOk = !!settings?.devEndpoints?.[provider] && u.hostname === 'localhost';
  if (!devOk && (u.protocol !== 'wss:' || !ALLOWED_HOSTS[provider]?.(u.hostname))) throw new Error(T('不允许的服务地址：', 'Address not allowed: ') + u.host);
  const id = ruleSeq++;
  await chrome.declarativeNetRequest.updateSessionRules({
    addRules: [{
      id, priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'Authorization', operation: 'set', value: 'Bearer ' + key }] },
      condition: { urlFilter: '|' + url.replace(/[*^|]/g, ''), resourceTypes: ['websocket'], tabIds: [tabId] },
    }],
  });
  ruleTabs.set(id, tabId);
  setTimeout(() => disarm(id).catch(() => {}), 20000); // 保险：最多留 20 秒
  return { id };
}
async function disarm(id) {
  ruleTabs.delete(id);
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] });
}
chrome.tabs.onRemoved.addListener((tabId) => {
  for (const [id, t] of ruleTabs) if (t === tabId) disarm(id).catch(() => {});
});
// 设置升级（插件重载/更新时跑一次）：v2 = 文字翻译改成接力；实时同传恢复"省钱自动换"（12-07 测千问时临时关过）
async function migrateSettings() {
  const { settings, settingsRev = 0 } = await chrome.storage.local.get(['settings', 'settingsRev']);
  if (!settings || settingsRev >= 6) return;
  // rev 6（12-28）：帖子的记录默认从 30 天改成 90 天；设置是整份存的，分不出 30 是默认还是自己选的，一起改
  if (settings.xMemoDays === 30) settings.xMemoDays = 90;
  if (settingsRev === 5) return void await chrome.storage.local.set({ settings, settingsRev: 6 });
  if (settingsRev < 3) toTiers(settings, settingsRev);
  // rev 5（12-24）：没存过「翻译成」的老用户，之前一直是简体中文，写死成简体中文；新装的才跟着浏览器语言
  if (!settings.targetLang) settings.targetLang = 'zh-Hans';
  if (settingsRev === 4) return void await chrome.storage.local.set({ settings, settingsRev: 6 });
  // rev 4（12-23）：去掉 22codex，把它的 Key、模型、固定选择都清掉
  if (settings.keys) delete settings.keys.relay22;
  delete settings.tlRelayModel;
  const tx4 = settings.tiers?.text;
  if (tx4) { tx4.off = (tx4.off || []).filter((x) => x !== 'relay22'); if (tx4.pick === 'relay22') Object.assign(tx4, { mode: 'auto', pick: '' }); }
  await chrome.storage.local.set({ settings, settingsRev: 6 });
}
function toTiers(settings, settingsRev) {
  if (settingsRev < 2) {
    if (settings.tlChannel !== 'compat') settings.tlChannel = 'auto';
    settings.routeMode = 'auto';
  }
  // rev 3（12-15）：模型分成四档，各档自己选"省钱自动换"还是"固定用哪个"
  const R = self.XLSRoute, t = R.DEFAULT_TIERS();
  const free = settings.geminiFreeTier !== false;
  if (settings.routeMode === 'fixed') {
    // 以前固定用哪家同传：同传那档固定用它；直播只看字幕那档也固定用同一家的实时听写（OpenAI、千问、Gemini 都有）
    const gid = free && settings.keys?.gemini ? 'gemini-free' : 'gemini-paid';
    const pick = { gemini: gid, qwen: 'qwen', openai: 'openai' }[settings.provider] || '';
    if (pick) { t.voice = { mode: 'fixed', pick, off: [] }; t.live = { mode: 'fixed', pick, off: [] }; }
  }
  if (settings.tlChannel === 'compat') t.text = { mode: 'fixed', pick: 'compat', off: [] };
  else if (settings.tlChannel === 'gemini') t.text = { mode: 'fixed', pick: free && settings.keys?.gemini && !settings.tlGeminiKey ? 'gemini-free' : 'gemini-credit', off: [] };
  settings.tiers = t;
  settings.tlChannel = 'auto';
  settings.routeMode = 'auto';
}
self.migrateSettings = migrateSettings; // 测试用
self.xlsXRun = (...a) => xRun(...a); // 测试用：直接问 X 那几家模型
// 本机 Key 文件（extension/keys.local.json，已忽略，网页读不到）：卸载重装后存储被清空，装上或重新加载插件时自动填回。
// 只填设置里还空着的 Key，设置页手动填过的不覆盖。格式见 README「Key 丢了怎么办」。
const KEY_NAMES = ['gemini', 'geminiPaid', 'openai', 'qwen', 'claude', 'cpa'];
async function importLocalKeys() {
  let file, n = 0;
  try {
    const r = await fetch(chrome.runtime.getURL('keys.local.json'), { cache: 'no-store' });
    if (!r.ok) return;
    file = await r.json();
  } catch { return; } // 没有这个文件就什么都不做
  const { settings: old } = await chrome.storage.local.get('settings');
  const settings = old ? structuredClone(old) : {};
  const keys = { ...(settings.keys || {}) };
  let changed = false;
  for (const [name, val] of Object.entries(file.keys || {})) {
    if (KEY_NAMES.includes(name) && typeof val === 'string' && val.trim() && !keys[name]) { keys[name] = val.trim(); changed = true; n++; }
  }
  if (typeof file.tlGeminiKey === 'string' && file.tlGeminiKey.trim() && !settings.tlGeminiKey) { settings.tlGeminiKey = file.tlGeminiKey.trim(); changed = true; }
  if (file.tlCompat?.key && !settings.tlCompat?.key) { settings.tlCompat = { base: '', model: '', ...file.tlCompat }; changed = true; n++; }
  if (!changed) return;
  if (typeof file.geminiFreeTier === 'boolean' && !settings.keys?.gemini && keys.gemini) settings.geminiFreeTier = file.geminiFreeTier;
  if (file.qwen?.region && !settings.keys?.qwen && keys.qwen) settings.qwen = { region: file.qwen.region, workspaceId: file.qwen.workspaceId || '' };
  settings.keys = keys;
  await chrome.storage.local.set(old ? { settings } : { settings, settingsRev: 6 });
  return n;
}
self.importLocalKeys = importLocalKeys; // 测试用
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === 'update') { chrome.storage.local.remove(['dubVoices', 'dubWho']).catch(() => {}); await migrateSettings().catch(() => {}); } // 旧版「同」复刻音色、整人判断的记录，不再用
  if (reason === 'update' || reason === 'install') reinjectX();
  // 第一次装、又没有 Key 文件：直接打开填 Key 的页面，不用自己找
  if (reason === 'install' && !(await fetch(chrome.runtime.getURL('keys.local.json')).then((r) => r.ok, () => false))) chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html#keys') }).catch(() => {});
  importLocalKeys().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => { importLocalKeys().catch(() => {}); });
// 插件装好或重载后，已经打开的 X 页面里旧脚本失效了：把「翻」「问」「改」的脚本补进去，不用刷新页面
// （视频字幕那部分不补：要刷新页面才接手，见 e2e-reload）
async function reinjectX() {
  const tabs = await chrome.tabs.query({ url: ['https://x.com/*', 'https://*.x.com/*', 'https://twitter.com/*', 'https://*.twitter.com/*', 'http://localhost/xmock*'] }).catch(() => []);
  for (const t of tabs) {
    const target = { tabId: t.id };
    try {
      await chrome.scripting.executeScript({ target, func: () => { globalThis.XLS = globalThis.XLSI18N = undefined; } }); // 用新的命名空间，不沿用旧脚本的
      await chrome.scripting.executeScript({ target, files: ['src/i18n.js', 'src/route-core.js', 'src/cs/common.js', 'src/cs/xhistory.js', 'src/cs/xposts.js', 'src/cs/xarticle-parse.js', 'src/cs/xarticle.js'] });
    } catch (e) {}
  }
}
self.xlsReinjectX = reinjectX; // 测试用（真插件重载在测试浏览器里回不来）
// 后台重启后，清掉上次可能遗留的规则
chrome.declarativeNetRequest.getSessionRules().then((rs) => {
  if (rs.length) chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: rs.map((r) => r.id) });
}).catch(() => {});

// ---------------- 用量 ----------------
function addUsage(provider, sec) {
  return withLock('__usage', async () => {
    const month = new Date().toISOString().slice(0, 7);
    const { usage = {} } = await chrome.storage.local.get('usage');
    usage[month] = usage[month] || {};
    usage[month][provider] = (usage[month][provider] || 0) + sec;
    await chrome.storage.local.set({ usage });
  });
}

// ---------------- 预读：普通（非实时）接口转写 + 翻译 ----------------
// 回放视频：内容脚本把播放位置前面一段音频（WAV）送过来，这里转写（带每个词的时间和说话人）、按句切开、再翻译
const GAPI = 'https://generativelanguage.googleapis.com/v1beta/';
// use = 'tl'：文字翻译，可以单独填一把 Key（比如带赠金的项目），没填就用上面的 Gemini Key
// 上面的 Key 是免费层、又填了付费 Key 时：先用免费层，额度用完（429）自动换付费 Key，并记下来 30 分钟内先用付费的
const QUOTA_RE = /quota|RESOURCE_EXHAUSTED|rate.?limit|too many requests|\b429\b|exceeded/i;
// ---------------- 四档模型的"哪家坏了"记录（route-core.js 定规则）----------------
const RT = self.XLSRoute;
async function healthGet() { return (await chrome.storage.local.get('routeHealth')).routeHealth || {}; }
// 记一笔：tier 档里的 cid 候选出错了。Key 本身的问题（不对、欠费）记在 Key 上，各档一起避开
async function markBad(tier, cid, msg, status, settings) {
  const c = RT.cand(tier, cid);
  if (!c) return null;
  if (!settings) ({ settings } = await chrome.storage.local.get('settings'));
  const { slot, entry } = RT.badEntry(tier, c, msg, status, settings);
  return withLock('__health', async () => {
    const h = await healthGet();
    h[slot] = entry;
    await chrome.storage.local.set({ routeHealth: h });
    return entry;
  });
}
// 用成功了：这一档这个候选、以及它那把 Key 上的旧记录都清掉
async function markGood(tier, cid) {
  const c = RT.cand(tier, cid);
  if (!c) return;
  const h = await healthGet();
  if (!h[tier + ':' + cid] && !h['cred:' + c.cred]) return;
  await withLock('__health', async () => {
    const h2 = await healthGet();
    delete h2[tier + ':' + cid]; delete h2['cred:' + c.cred];
    await chrome.storage.local.set({ routeHealth: h2 });
  });
}

async function geminiKey(use) {
  const settings = await useSettings();
  const free = settings?.geminiFreeTier !== false;
  let keys, ids = [];
  if (use === 'tl' && settings?.tlGeminiKey) keys = [settings.tlGeminiKey];
  else {
    // 按「回放」那一档的顺序（免费层坏了排后面；固定用哪个就只用哪个）
    const list = RT.list('replay', settings, await healthGet()).filter((r) => r.cred !== 'local');
    keys = list.map((r) => r.key); ids = list.map((r) => r.id);
  }
  if (!keys.length) throw new Error(use === 'tl' ? T('文字翻译要用 Gemini API Key（设置页）', 'Text translation needs a Gemini API key (add it in settings)') : T('回放提前听写要用 Gemini Key（设置页）', 'Transcribing recorded videos ahead needs a Gemini API key (add it in settings)'));
  // 测试用的仿真地址只允许本机（不然 Key 可能被发到别的地方）
  const dev = settings?.devEndpoints?.gapi;
  const devOk = dev && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(dev);
  return { key: keys[0], alt: keys[1], id: ids[0], altId: ids[1], freeKey: free ? settings?.keys?.gemini : null, base: devOk ? dev : GAPI, settings };
}
async function gpost(path, body, g) {
  try { return await gpostOnce(path, body, g); } catch (e) {
    // 额度用完（429），或者免费层不让用这个模型（403 / 提示要开结算）：换另一把 Key 再试
    if (!g.alt || !(e.status === 429 || e.status === 403 || QUOTA_RE.test(e.message) || /billing|free tier|paid tier|not available/i.test(e.message))) throw e;
    if (g.id) await markBad('replay', g.id, e.message, e.status, g.settings).catch(() => {});
    const { key, alt, id } = g;
    g.key = alt; g.alt = null; g.id = g.altId; g.altId = null; // 这次请求之后的调用也直接用另一把
    try { return await gpostOnce(path, body, g); } catch (e2) { g.key = key; g.id = id; throw e2; }
  }
}
async function coolDown(id, ms = 30 * 60 * 1000) {
  return withLock('__cool', async () => {
    const { routeCool = {} } = await chrome.storage.local.get('routeCool');
    routeCool[id] = Date.now() + ms;
    await chrome.storage.local.set({ routeCool });
  });
}
async function gpostOnce(path, body, { key, base, timeout = 90000 }) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeout);
  let r, txt;
  try {
    r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key }, body: JSON.stringify(body), signal: ac.signal });
    txt = await r.text();
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? T(`请求超时（${Math.round(timeout / 1000)} 秒）`, `Request timed out (${Math.round(timeout / 1000)} s)`) : T('网络错误：', 'Network error: ') + e.message);
  } finally { clearTimeout(timer); }
  let d = null;
  try { d = JSON.parse(txt); } catch (e) {}
  if (!r.ok || (d && d.error)) {
    const msg = (d && d.error && (d.error.message || d.error.status)) || txt.slice(0, 200) || ('HTTP ' + r.status);
    const err = new Error(msg);
    err.status = r.status;
    throw err;
  }
  return d;
}
const laOld = new Set(); // 用不了 Transcribe 1 的 Key（本次后台运行期间）
// ---------------- 本机免费（offscreen/local.js）：不要 Key ----------------
let localBusy = 0; // 有几件本机的活在做：页面隔一秒来问一次进度，没有就不去打扰离屏页面
async function local(msg) {
  localBusy++;
  try { await ensureOffscreen(); return await offscreen(msg); } catch (e) { throw new Error(RT.localErr(e.message)); } finally { localBusy--; }
}
// 用 Chrome 自带的翻译。src：原文是什么语言，不知道就按文字猜
async function localTl(texts, langName, src) {
  const tgt = RT.LANG_CODE[langName] || 'zh';
  let from = RT.trCode(src);
  if (!from || from === 'und') {
    const d = await chrome.i18n.detectLanguage(texts.join('\n')).catch(() => null);
    from = RT.trCode(d?.languages?.[0]?.language || 'en');
  }
  if (from === tgt) return texts; // 本来就是这种语言
  return (await local({ type: 'local.tl', texts, src: from, tgt })).out;
}
async function laLocal({ wav, langName, context, keepFrom, sid }, settings) {
  let r;
  try { r = await local({ type: 'local.asr', wav, sid: String(sid || ''), hant: RT.LANG_CODE[langName] === 'zh-Hant' }); } catch (e) {
    await markBad('replay', 'local', e.message, 0, settings).catch(() => {});
    throw e;
  }
  markGood('replay', 'local').catch(() => {});
  let text = '';
  const ann = r.words.map((w) => { text += (text && !w.join ? ' ' : '') + w.t; return { text: w.t, start_offset: w.s, end_offset: w.e }; });
  const sents = toSentences(text, ann, keepFrom - 0.05), out = { sents, ovl: [], usage: {}, asr: 'local' };
  if (!sents.length) return out;
  const { tr, tok, via, cid, switched, why } = await translateSents(sents, langName, context, settings, r.lang);
  sents.forEach((x, i) => { x.tr = tr[i]; });
  return { ...out, usage: { textTok: tok }, via, cid, switched, why };
}
// 回放提前听写：按「回放」那一档的顺序。排在前面的 Key 没额度、不能用，就接着用本机的，不等下一次
async function laProcess(msg) {
  const m = { context: [], keepFrom: 0, ...msg };
  const settings = (await useSettings()) || {};
  const list = RT.list('replay', settings, await healthGet()), lo = list.find((r) => r.id === 'local' && r.key);
  if (lo && list[0] === lo) return laLocal(m, settings);
  try { return await laGemini(m); } catch (e) {
    if (!lo || !['auth', 'billing', 'rate', 'model'].includes(RT.classify(e.message, e.status))) throw e;
    return laLocal(m, settings);
  }
}
async function laGemini({ wav, langName, context, keepFrom }) {
  const g = await geminiKey();
  // Gemini Transcribe 1（12-10 出的，比 3.5 便宜一半、多人说话分得更准）；这把 Key 用不了它就退回 3.5，记住不再试
  const want = g.settings?.laTranscribeModel || (laOld.has(g.key) ? 'gemini-3.5-transcribe' : 'gemini-transcribe-1');
  const req = (model) => gpost('interactions', {
    model, store: false, stream: false,
    generation_config: { transcription_config: { mode: { type: 'verbatim', diarization_mode: 'speaker', timestamp_granularities: ['word'] } } },
    input: [{ type: 'user_input', content: [{ type: 'audio', mime_type: 'audio/wav', data: wav }] }],
  }, g);
  let d;
  try { d = await req(want); } catch (e) {
    if (want !== 'gemini-transcribe-1' || !(e.status === 404 || /not found|not supported|unknown model|invalid.*model/i.test(e.message))) {
      if (g.id) markBad('replay', g.id, e.message, e.status, g.settings).catch(() => {});
      throw e;
    }
    laOld.add(g.key);
    d = await req('gemini-3.5-transcribe');
  }
  if (g.id) markGood('replay', g.id).catch(() => {});
  if (d.status && d.status !== 'completed') throw new Error(T('转写没有完成：', 'Transcription did not finish: ') + d.status);
  const parts = (d.steps || []).flatMap((x) => x.content || []).filter((c) => c.type === 'text');
  // 有好几块文字时拼起来（注解的位置是按各自的文字算的，按文字找，不依赖位置）
  const text = parts.map((c) => c.text || '').join(' ');
  const ann = parts.flatMap((c) => c.annotations || []).filter((a) => !a.type || a.type === 'word_info');
  if (text.trim() && !ann.length) throw new Error(T('转写结果没有时间戳', 'The transcript has no timestamps'));
  // 和上一段重叠部分（keepFrom 之前）的词只用来对齐说话人，不再出字幕
  const ovl = ann.filter((a) => secOf(a.start_offset) < keepFrom - 0.05).map((a) => ({ s: secOf(a.start_offset), e: secOf(a.end_offset), spk: a.speaker || '' }));
  const sents = toSentences(text, ann, keepFrom - 0.05);
  const audioTok = d.usage?.total_input_tokens || 0;
  if (!sents.length) return { sents, ovl, usage: { audioTok } };
  const { tr, tok, via, cid, switched, why } = await translateSents(sents, langName, context, g.settings);
  sents.forEach((x, i) => { x.tr = tr[i]; });
  return { sents, ovl, usage: { audioTok, textTok: tok }, via, cid, switched, why };
}

// ---------------- 文字翻译（预读和自带字幕共用）：按设置走 Gemini 或任意 OpenAI 兼容接口 ----------------
function tlPrompt(sents, langName, context) {
  return `你是字幕组翻译。把下面按时间顺序排列的视频台词逐句翻译成${langName}字幕：口语、简洁、自然，符合${langName}的说话习惯，专有名词按通行译法。` +
    `每句单独翻译，不合并、不拆分，输出数量必须和输入一致（${sents.length} 句）。已经是${langName}的句子原样输出。` +
    `有的句子只是半句话（话没说完就断开了），也只翻这半句的意思，不要把后一句的内容挪到前一句里（字幕要和说话同步）。` +
    (context.length ? `\n前文（只供参考，不用翻译）：\n${context.map((c) => c.t + ' → ' + c.tr).join('\n')}` : '') +
    `\n要翻译的台词（JSON 数组）：\n${JSON.stringify(sents.map((x) => x.t))}`;
}
// 「其他模型」：OpenAI 兼容接口（DeepSeek、Kimi、智谱、豆包……）：地址只允许 https（本机测试可以 http://127.0.0.1 / localhost）
function compatCfg(settings) {
  const c = settings?.tlCompat || {};
  const base = String(c.base || '').trim().replace(/\/+$/, '');
  if (!base || !c.key || !c.model) throw new Error(T('「其他模型」的地址、Key、模型没填全（设置页「API Key」）', 'The address, key or model of “Other model” is missing (settings, “API keys”)'));
  if (!/^https:\/\//.test(base) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(base)) throw new Error(T('「其他模型」的地址要用 https://', 'The address of “Other model” must start with https://'));
  return { base, key: c.key, model: c.model, extra: RT.compatExtra(base), loose: true }; // loose：参数不认（400）就只留模型和正文再试
}
async function compatPost(cfg, body) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 90000);
  let r, txt;
  try {
    r = await fetch(cfg.base + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key }, body: JSON.stringify(body), signal: ac.signal });
    txt = await r.text();
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? T('翻译接口超时（90 秒）', 'Translation API timed out (90 s)') : T('翻译接口网络错误：', 'Translation API network error: ') + e.message);
  } finally { clearTimeout(timer); }
  let d = null;
  try { d = JSON.parse(txt); } catch (e) {}
  if (!r.ok || (d && d.error)) {
    const msg = (d && d.error && [d.error.code, d.error.message].filter((x) => x && typeof x === 'string').join(T('：', ': '))) || txt.slice(0, 200) || ('HTTP ' + r.status); // 带上代码：千问欠费只有 code 是 Arrearage
    const err = new Error(T('翻译接口：', 'Translation API: ') + msg);
    err.status = r.status;
    throw err;
  }
  return d;
}
// 从模型回复里取出译文数组（有的接口会包一层 {"t": [...]} 或加 ```json）
function pickArray(text) {
  const s = noThink(String(text || '')).replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '');
  let j = null;
  try { j = JSON.parse(s); } catch (e) {
    const m = s.match(/\[[\s\S]*\]/);
    if (m) { try { j = JSON.parse(m[0]); } catch (e2) {} }
  }
  if (Array.isArray(j)) return j;
  if (j && typeof j === 'object') { const a = Object.values(j).find(Array.isArray); if (a) return a; }
  return [];
}
// ---------------- 文字翻译接力：免费 → 赠金 → 便宜的 → 常规付费 ----------------
// tlChannel = auto 时按这个顺序，额度用完 / 欠费 / 出错就换下一家；额度类错误记 30 分钟，期间排到最后
// Gemini 的赠金 Key 赠金扣完会自动扣预付款（没有开关、查不到赠金余额），所以按本月估算花费封顶：超过就挪到最后
// 千问文字模型（OpenAI 兼容接口）：北京 / 新加坡
const qwenTextBase = (settings) => devUrl(settings, 'qwenText') || (settings.qwen?.region === 'ap-southeast-1' ? 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1' : 'https://dashscope.aliyuncs.com/compatible-mode/v1');
const CLAUDE_API = 'https://api.anthropic.com/v1/messages';
const OPENAI_API = 'https://api.openai.com/v1';
let TL_NAMES = {};
const tlNames = () => { TL_NAMES = { local: T('Chrome 自带翻译', 'Chrome’s built-in translation'), 'gemini-free': T('Gemini 免费层', 'Gemini free tier'), openai: T('OpenAI（gpt-6-luna）', 'OpenAI (gpt-6-luna)'), 'openai-paid': 'OpenAI', 'gemini-credit': T('Gemini 付费 Key', 'Gemini paid key'), claude: T('Claude（Sonnet）', 'Claude (Sonnet)'), qwen: T('千问（qwen3.8-flash）', 'Qwen (qwen3.8-flash)'), compat: T('其他模型', 'Other model'), 'gemini-over': T('Gemini 付费 Key', 'Gemini paid key') }; };
tlNames(); XLSI18N.onChange(tlNames);
const TL_COOL_RE = /quota|RESOURCE_EXHAUSTED|rate.?limit|too many requests|exceeded|insufficient|credit balance|billing|余额|额度|欠费|Arrearage/i;
const devUrl = (settings, name) => { const d = settings?.devEndpoints?.[name]; return d && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(d) ? d.replace(/\/+$/, '') : null; };
// 本月 Gemini 付费 Key 估计花了多少美元：实时同传按每分钟 $0.037，文字翻译按每百万 token $0.5（偏高估，宁可早点换）
function geminiPaidSpent(u = {}) {
  return (u.gemini || 0) / 60 * 0.037 + (u['gemini-asr'] || 0) / 60 * 0.0064 + ((u['tl:gemini-credit'] || 0) + (u['tl:gemini-over'] || 0)) * 0.5e-6;
}
async function tlRoutes(settings) {
  settings = settings || {}; // 刚装好、什么都没设过
  const cfg = RT.tierCfg(settings, 'text');
  // 旧设置（没升级过的）：只用自定义接口 / 只用 Gemini
  const ch = cfg.mode === 'fixed' ? 'auto' : settings?.tlChannel || 'auto';
  if (ch === 'compat') return [{ id: 'compat', kind: 'compat', cfg: compatCfg(settings) }];
  if (ch !== 'auto') return [{ id: 'gemini', kind: 'gemini', g: await geminiKey('tl') }];
  const { usage = {} } = await chrome.storage.local.get(['usage']);
  const health = await healthGet();
  const k = settings.keys || {}, free = settings.geminiFreeTier !== false;
  const gbase = devUrl(settings, 'gapi') ? settings.devEndpoints.gapi : GAPI;
  const gem = (key) => ({ key, alt: null, freeKey: null, base: gbase, settings });
  const creditKey = settings.tlGeminiKey || (free ? k.geminiPaid : k.gemini);
  const over = geminiPaidSpent(usage[new Date().toISOString().slice(0, 7)]) >= (settings.geminiCreditUsd ?? 8);
  const list = [];
  if (free && k.gemini && k.gemini !== creditKey) list.push({ id: 'gemini-free', kind: 'gemini', g: gem(k.gemini) });
  // OpenAI：账户余额（赠送或预充的额度，没开自动充值时用完就停、不多扣钱）排在赠金一档；勾掉"OpenAI 是余额"就当常规付费排到后面
  const oa = k.openai && { kind: 'compat', cfg: { base: devUrl(settings, 'openaiText') || OPENAI_API, key: k.openai, model: settings.tlOpenaiModel || 'gpt-6-luna', extra: { reasoning_effort: 'none' } } };
  const oaCredit = settings.openaiCredit !== false;
  if (oa && oaCredit) list.push({ id: 'openai', ...oa });
  // Claude 的促销额度用完就停（没开自动充值），排在 Gemini 赠金前面；Gemini 赠金扣完会悄悄扣预付款，所以赠金里最后用
  if (k.claude) list.push({ id: 'claude', kind: 'claude', key: k.claude, url: devUrl(settings, 'claude') || CLAUDE_API, model: settings.tlClaudeModel || 'claude-sonnet-5-5' });
  if (creditKey && !over) list.push({ id: 'gemini-credit', kind: 'gemini', g: gem(creditKey) });
  // 千问文字模型：先吃免费额度，之后也很便宜，整批 10 句约 3.8 秒；不思考
  if (k.qwen) list.push({ id: 'qwen', kind: 'compat', cfg: { base: qwenTextBase(settings), key: k.qwen, model: settings.tlQwenModel || 'qwen3.8-flash', extra: { enable_thinking: false } } });
  const c = settings.tlCompat || {};
  if (c.base && c.key && c.model) { try { list.push({ id: 'compat', kind: 'compat', cfg: compatCfg(settings) }); } catch (e) {} }
  if (oa && !oaCredit) list.push({ id: 'openai-paid', ...oa });
  if (creditKey && over) list.push({ id: 'gemini-over', kind: 'gemini', g: gem(creditKey) });
  if (RT.keyOf('local', settings)) list.push({ id: 'local', kind: 'local' }); // 不要 Key 的垫底
  const now = Date.now();
  // 候选编号：「OpenAI 常规付费」「Gemini 赠金用完后」是同一个候选排到了后面
  list.forEach((r) => { r.cid = { 'openai-paid': 'openai', 'gemini-over': 'gemini-credit' }[r.id] || r.id; });
  let out = list;
  if (cfg.mode === 'fixed' && cfg.pick) {
    out = list.filter((r) => r.cid === cfg.pick);
    if (!out.length) throw new Error(T(`文字翻译固定用「${RT.cand('text', cfg.pick)?.name || cfg.pick}」，但它的 Key 没填（设置页）`, `Text translation is set to always use “${RT.cand('text', cfg.pick)?.name || cfg.pick}”, but its key is missing (add it in settings)`));
  } else out = list.filter((r) => !(cfg.off || []).includes(r.cid));
  if (!out.length) throw new Error(T('文字翻译还没有能用的 Key（设置页「API Key」里随便填一家就行）', 'No key for text translation yet (add any one provider under “API keys” in settings)'));
  out.forEach((r) => {
    r.name = TL_NAMES[r.id];
    const c = RT.cand('text', r.cid);
    r.bad = c && out.length > 1 ? RT.badOf('text', c, settings, health, now) : null;
    r.coolUntil = r.bad ? r.bad.until : 0;
  });
  return [...out.filter((r) => !r.coolUntil), ...out.filter((r) => r.coolUntil)];
}
// 设置页显示"现在按什么顺序"（用页面上还没保存的设置算）
async function tlOrder({ settings }) {
  settings = RT.live(settings);
  const { usage = {} } = await chrome.storage.local.get('usage');
  const spent = geminiPaidSpent(usage[new Date().toISOString().slice(0, 7)]);
  try { return { spent, list: (await tlRoutes(settings)).map((r) => ({ id: r.id, cid: r.cid, name: r.name, coolUntil: r.coolUntil || 0, why: r.bad ? RT.badText(r.bad) : '' })) }; } catch (e) { return { spent, list: [], err: e.message }; }
}
async function claudePost(r, prompt, n) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 60000);
  let res, txt;
  try {
    res = await fetch(r.url, {
      method: 'POST', signal: ac.signal,
      headers: { 'Content-Type': 'application/json', 'x-api-key': r.key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({
        model: r.model, max_tokens: 8000,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: { type: 'object', properties: { t: { type: 'array', items: { type: 'string' } } }, required: ['t'], additionalProperties: false } } },
        messages: [{ role: 'user', content: prompt + `\n输出 JSON 对象：{"t": [${n} 句译文]}` }],
      }),
    });
    txt = await res.text();
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? T('Claude 超时（60 秒）', 'Claude timed out (60 s)') : T('Claude 网络错误：', 'Claude network error: ') + e.message);
  } finally { clearTimeout(timer); }
  let d = null;
  try { d = JSON.parse(txt); } catch (e) {}
  if (!res.ok || d?.type === 'error') {
    const err = new Error(T('Claude：', 'Claude: ') + ((d?.error && (d.error.message || d.error.type)) || txt.slice(0, 200) || 'HTTP ' + res.status));
    err.status = res.status;
    throw err;
  }
  if (d?.stop_reason === 'refusal') throw new Error(T('Claude 拒绝翻译这段', 'Claude declined to translate this part'));
  const text = (d?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { arr: pickArray(text), tok: (d?.usage?.input_tokens || 0) + (d?.usage?.output_tokens || 0) };
}
async function translateOnce(prompt, n, r, retry) {
  if (r.kind === 'claude') return claudePost(r, prompt, n);
  if (r.kind === 'compat') {
    const cfg = r.cfg;
    const msgs = [{ role: 'user', content: prompt + `\n只输出 JSON 对象：{"t": [${n} 句译文]}` }];
    let d;
    try { d = await compatPost(cfg, { ...cfg.extra, model: cfg.model, messages: msgs, temperature: retry ? 0.5 : 0.2, response_format: { type: 'json_object' } }); } catch (e) {
      if (e.status !== 400 && e.status !== 422 || TL_COOL_RE.test(e.message)) throw e; // 欠费、额度用完不是格式问题，别再试一遍
      d = await compatPost(cfg, cfg.loose ? { model: cfg.model, messages: msgs } : { ...cfg.extra, model: cfg.model, messages: msgs, temperature: retry ? 0.5 : 0.2 }); // 不支持 response_format 的接口
    }
    return { arr: pickArray(d?.choices?.[0]?.message?.content), tok: d?.usage?.total_tokens || 0 };
  }
  const g = r.g;
  const tm = g.settings?.laTranslateModel || 'gemini-3.5-flash-lite';
  const body = (think) => ({
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'ARRAY', items: { type: 'STRING' } }, ...(think ? { thinkingConfig: { thinkingLevel: think } } : {}) },
  });
  let res;
  if (retry) res = await gpost(`models/${tm}:generateContent`, body(null), g);
  else {
    try { res = await gpost(`models/${tm}:generateContent`, body('minimal'), g); } catch (e) {
      if (!/thinking/i.test(e.message)) throw e;
      res = await gpost(`models/${tm}:generateContent`, body(null), g); // 这个模型不支持"最少思考"
    }
  }
  let arr = [];
  try { arr = pickArray(res.candidates[0].content.parts.map((p) => p.text || '').join('')); } catch (e) {}
  return { arr, tok: res.usageMetadata?.totalTokenCount || 0 };
}
// 用一家翻一批：句数对不上或有重复就在同一家重做一次
async function translateWith(r, sents, prompt, langName, src) {
  if (r.kind === 'local') return { tr: await localTl(sents.map((x) => x.t), langName, src), tok: 0 };
  let { arr: tr, tok } = await translateOnce(prompt, sents.length, r, false);
  const ok = (a) => a.length === sents.length && a.every((x) => typeof x === 'string' && x.trim());
  // 相邻两句原文不同、译文却一模一样：模型把两句的意思并成一句又重复了一遍，字幕会对不上说话
  const dup = (a) => a.some((x, i) => i > 0 && String(x).trim() === String(a[i - 1]).trim() && sents[i].t.trim() !== sents[i - 1].t.trim());
  if (!ok(tr) || dup(tr)) {
    const r2 = await translateOnce(prompt, sents.length, r, true).catch(() => null);
    const tr2 = r2 ? r2.arr : [];
    if (r2) tok += r2.tok;
    if (ok(tr2) && (!dup(tr2) || !ok(tr))) tr = tr2;
    else if (tr.length !== sents.length) throw new Error(T('翻译结果句数对不上', 'The translation has the wrong number of sentences'));
  }
  return { tr: tr.map((x) => (typeof x === 'string' ? x : '')), tok };
}
async function translateSents(sents, langName, context, settings, src = '') {
  const prompt = tlPrompt(sents, langName, context);
  const routes = await tlRoutes(settings);
  const fails = [];
  for (const r of routes) {
    try {
      const out = await translateWith(r, sents, prompt, langName, src);
      if (r.cid) { if (out.tok) addUsage('tl:' + r.id, out.tok).catch(() => {}); if (r.coolUntil) markGood('text', r.cid).catch(() => {}); }
      return { ...out, via: TL_NAMES[r.id] || '', cid: r.cid || '', switched: fails.length > 0, why: fails.map((f) => f.name).join(T('、', ', ')) };
    } catch (e) {
      if (routes.length === 1) throw e;
      console.warn('tl route failed', r.id, e.message);
      // 句数对不上这类偶发问题不记；Key、欠费、限流、网络都记下，下次先用别家
      if (r.cid && (e.status || RT.classify(e.message, e.status) !== 'other')) await markBad('text', r.cid, e.message, e.status, settings).catch(() => {});
      fails.push({ name: TL_NAMES[r.id], msg: e.message });
    }
  }
  throw new Error(T('文字翻译各家都失败了：', 'Text translation failed with every provider: ') + fails.map((f) => T(`${f.name}（${f.msg.slice(0, 60)}）`, `${f.name} (${f.msg.slice(0, 60)})`)).join(T('；', '; ')));
}

// ---------------- 四档模型：设置页、视频上的小菜单用的状态 ----------------
// 每档：怎么选（auto/fixed）、按顺序会用哪几个、每个候选有没有 Key、最近坏没坏（原因）
async function tierStatus({ settings, dub = false } = {}) {
  if (!settings) ({ settings } = await chrome.storage.local.get('settings'));
  const raw = settings; settings = RT.live(raw);
  const health = await healthGet(), now = Date.now();
  const out = {};
  for (const tier of Object.keys(RT.TIERS)) {
    const cfg = RT.tierCfg(settings, tier);
    let order;
    if (tier === 'text') {
      let tl = [];
      try { tl = await tlRoutes({ ...settings, tlChannel: 'auto' }); } catch {}
      order = [...new Set(tl.map((r) => r.cid))];
    } else order = RT.list(tier, settings, health, now, { dub: tier === 'voice' && dub }).map((r) => r.id);
    const cands = RT.CANDS[tier].map((c) => {
      const key = RT.keyOf(c.cred, settings);
      const bad = key ? RT.badOf(tier, c, settings, health, now) : null;
      return { id: c.id, name: c.name, short: c.short, price: c.price, hasKey: !!key, shut: !key && !!RT.keyOf(c.cred, raw), off: (cfg.off || []).includes(c.id), bad: bad ? RT.badText(bad, now) : '', badKind: bad?.kind || '', badMsg: bad?.why || '', at: order.indexOf(c.id) };
    });
    out[tier] = { mode: cfg.mode, pick: cfg.pick, order, cands };
  }
  const { probeAt = 0 } = await chrome.storage.local.get('probeAt');
  return { tiers: out, probeAt };
}

// 提前试一下每把 Key：用最小的请求（不到 0.01 美分），Key 不对、欠费就记下来，开始翻译时直接跳过、不再先报一大堆错
// force = 设置页点「重新检查」；否则 12 小时内、Key 没变就不重复试
const PROBE_EVERY = 12 * 36e5;
async function probeOne(cred, key, settings) {
  const post = async (url, headers, body) => {
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 20000);
    try {
      const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined, signal: ac.signal });
      const txt = await r.text();
      if (r.ok) return null;
      let m = txt; try { const j = JSON.parse(txt); const e = Array.isArray(j) ? j[0]?.error : j.error; m = (e && [e.code, e.status, e.message].filter((x) => x && typeof x === 'string').join(T('：', ': '))) || j.message || txt; } catch {}
      return { status: r.status, msg: String(m).slice(0, 200) };
    } catch (e) { return { status: 0, msg: T('网络错误：', 'Network error: ') + (e.name === 'AbortError' ? T('超时', 'timed out') : e.message) }; } finally { clearTimeout(t); }
  };
  if (cred.startsWith('gemini')) {
    const base = devUrl(settings, 'gapi') ? settings.devEndpoints.gapi : GAPI;
    return post(base + 'models/gemini-3.5-flash-lite:generateContent', { 'X-Goog-Api-Key': key }, { contents: [{ role: 'user', parts: [{ text: '1' }] }], generationConfig: { maxOutputTokens: 1 } });
  }
  if (cred === 'openai') return post((devUrl(settings, 'openaiText') || OPENAI_API) + '/chat/completions', { Authorization: 'Bearer ' + key }, { model: settings.tlOpenaiModel || 'gpt-6-luna', reasoning_effort: 'none', max_completion_tokens: 16, messages: [{ role: 'user', content: '1' }] });
  if (cred === 'qwen') return post(qwenTextBase(settings) + '/chat/completions', { Authorization: 'Bearer ' + key }, { model: settings.tlQwenModel || 'qwen3.8-flash', enable_thinking: false, max_tokens: 1, messages: [{ role: 'user', content: '1' }] });
  if (cred === 'claude') return post(devUrl(settings, 'claude') || CLAUDE_API, { 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' }, { model: settings.tlClaudeModel || 'claude-sonnet-5-5', max_tokens: 1, messages: [{ role: 'user', content: '1' }] });
  if (cred === 'compat') {
    // 「其他模型」：拿模型列表看 Key 对不对，不花钱
    try { const e = await post(compatCfg(settings).base + '/models', { Authorization: 'Bearer ' + key }); return e && ![401, 402, 403].includes(e.status) ? undefined : e; } catch { return undefined; }
  }
  return undefined;
}
async function tierCheck({ force = false, settings } = {}) {
  if (!settings) ({ settings } = await chrome.storage.local.get('settings'));
  if (!settings || settings.keysOff) return { skipped: true }; // Key 都关着：一把也不试
  // 关了自动检查，或在跑测试（用仿真服务器）：只在设置页点「重新检查」时才试
  if (!force && (settings.healthProbe === false || (settings.devEndpoints && Object.keys(settings.devEndpoints).length))) return { skipped: true };
  const creds = [...new Set(Object.values(RT.CANDS).flat().map((c) => c.cred))].filter((c) => c !== 'local'); // 本机的不用试
  const keys = Object.fromEntries(creds.map((c) => [c, RT.keyOf(c, settings)]).filter(([, k]) => k));
  const sig = Object.entries(keys).map(([c, k]) => c + RT.sig(k)).sort().join(',');
  const { probeAt = 0, probeSig = '' } = await chrome.storage.local.get(['probeAt', 'probeSig']);
  if (!force && sig === probeSig && Date.now() - probeAt < PROBE_EVERY) return { skipped: true };
  await chrome.storage.local.set({ probeAt: Date.now(), probeSig: sig });
  // 同一把 Key 只试一次（比如 Gemini 赠金 Key 和付费 Key 是同一把）
  const byKey = new Map();
  for (const [c, k] of Object.entries(keys)) { if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(c); }
  const results = {};
  await Promise.all([...byKey.entries()].map(async ([k, cs]) => {
    const err = await probeOne(cs[0], k, settings);
    for (const c of cs) results[c] = err === undefined ? null : err ? { ok: false, kind: RT.classify(err.msg, err.status), msg: err.msg } : { ok: true };
  }));
  await withLock('__health', async () => {
    const h = await healthGet();
    for (const [c, r] of Object.entries(results)) {
      if (!r) continue;
      if (r.ok) {
        // 能用了（充过值、换过 Key）：这把 Key 上的记录、各档里"Key 不对 / 欠费"的记录都清掉
        delete h['cred:' + c];
        for (const [slot, e] of Object.entries(h)) if (/^(text|replay|live|voice):/.test(slot) && ['auth', 'billing'].includes(e.kind) && RT.cand(slot.split(':')[0], slot.split(':')[1])?.cred === c) delete h[slot];
        if (force) for (const slot of Object.keys(h)) if (/^(text|replay|live|voice):/.test(slot) && RT.cand(slot.split(':')[0], slot.split(':')[1])?.cred === c) delete h[slot];
      } else if (r.kind === 'auth' || r.kind === 'billing') {
        h['cred:' + c] = { until: RT.coolUntil(r.kind), kind: r.kind, why: r.msg, sig: RT.sig(keys[c]), at: Date.now(), probe: true };
      }
    }
    await chrome.storage.local.set({ routeHealth: h });
  });
  return { results };
}
// Key 改了：过一会儿在后台试一次新的
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !ch.settings) return;
  const a = ch.settings.oldValue, b = ch.settings.newValue;
  if (!b || JSON.stringify(a?.keys) === JSON.stringify(b.keys) && a?.tlGeminiKey === b.tlGeminiKey && JSON.stringify(a?.tlCompat) === JSON.stringify(b.tlCompat) && a?.geminiFreeTier === b.geminiFreeTier && !a?.keysOff === !b.keysOff) return;
  if (b.healthProbe === false || (b.devEndpoints && Object.keys(b.devEndpoints).length)) return;
  clearTimeout(self._probeT);
  self._probeT = setTimeout(() => tierCheck({}).catch(() => {}), 3000);
});

// ---------------- 自带字幕：内容脚本把字幕里的词（带时间）送过来，这里按句切开、翻译 ----------------
// words: [{t, s, e}]（按时间排好）；cjk：原文是中日文（词之间不加空格）；auto：自动字幕（多半没标点，按停顿断句）
async function ccTranslate({ words, langName, context = [], cjk = false, auto = false, noTl = false, src = '' }) {
  const settings = await useSettings();
  let text = '';
  const ann = [];
  for (const w of words) {
    const t = String(w.t || '').trim();
    if (!t) continue;
    if (text && !cjk) text += ' ';
    ann.push({ text: t, start_offset: w.s, end_offset: w.e });
    text += t;
  }
  // 自动字幕多半没有标点：说了 4 秒以上遇到小停顿就断，最长 9 秒；人工字幕有标点，只在长句里遇到明显停顿才断
  const hasPunct = /[.!?。！？]/.test(text);
  const sents = toSentences(text, ann, -Infinity, { soft: auto && !hasPunct ? { after: 4, gap: 0.25, max: 9 } : auto ? { after: 5, gap: 0.3, max: 11 } : { after: 7, gap: 0.6 } });
  if (!sents.length || noTl) return { sents, usage: { textTok: 0 } }; // 只要原文：不翻译
  const { tr, tok, via, cid, switched, why } = await translateSents(sents, langName, context, settings, src);
  sents.forEach((x, i) => { x.tr = tr[i]; });
  return { sents, usage: { textTok: tok }, via, cid, switched, why };
}

// 画面里是不是已经烧进了目标语言的字幕（硬字幕）：看几帧截图
async function hardSubs({ images, langName }) {
  const g = await geminiKey();
  const tm = g.settings?.laTranslateModel || 'gemini-3.5-flash-lite';
  const body = {
    contents: [{ role: 'user', parts: [
      ...images.map((b64) => ({ inlineData: { mimeType: 'image/jpeg', data: b64 } })),
      { text: `这几张是同一个视频不同时刻的截图。判断画面里有没有"烧进画面的对白字幕"（硬字幕：画面下方或上方随说话变化的台词文字；台标、标题、片头字、新闻滚动条、PPT 上的字都不算）。如果有，字幕是什么语言，其中有没有${langName}。` },
    ] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: { type: 'OBJECT', properties: { hasSubtitles: { type: 'BOOLEAN' }, languages: { type: 'ARRAY', items: { type: 'STRING' } }, hasTarget: { type: 'BOOLEAN' } }, required: ['hasSubtitles', 'hasTarget'] },
      thinkingConfig: { thinkingLevel: 'minimal' },
    },
  };
  const r = await gpost(`models/${tm}:generateContent`, body, g);
  try { return JSON.parse(r.candidates[0].content.parts.map((p) => p.text || '').join('')); } catch (e) { return null; }
}

// ---------------- 消息 ----------------
// ---------------- X 帖子：「翻」即时翻译、「问」帖子分析和提问 ----------------
// 用哪家、哪个模型、多强的推理在设置页选（route-core.js X_LINES / X_FEATS）；选的那家没 Key 或出错就换别家
let X_NAMES = {};
const xNames = () => { X_NAMES = Object.fromEntries(XLSRoute.X_LINES.map((l) => [l.id, l.name])); };
xNames(); XLSI18N.onChange(xNames);
const X_SETS = { tl: 'xTranslate', an: 'xAnalyze', ed: 'xEdit' }; // 翻、问、改 → 设置项的前缀
// 设置里选的那家排第一，别的有 Key 的当备用；额度用完的（记 30 分钟）排到最后
async function xRoutes(settings, which) {
  const { routeCool = {} } = await chrome.storage.local.get('routeCool');
  const sel = XLSRoute.xPick(settings, X_SETS[which]);
  const mk = (id) => xRoute(settings, id, sel[id]);
  const list = XLSRoute.xOrder(settings, X_SETS[which]).flatMap((id) => { try { return [mk(id)]; } catch (e) { return []; } });
  if (!list.length) throw new Error(settings.keysOff ? T('Key 都关着，用不了这个：到设置页「API Key」关掉「关闭所有 Key」就能用', 'This needs a key, and all keys are off. Turn off “Turn off all keys” under “API keys” in settings') : T('还没填 Key：点浏览器右上角的插件图标，在「API Key」里填一家就能用', 'No key yet: click the extension icon at the top right of the browser and add one provider under “API keys”'));
  const now = Date.now();
  const cooled = (r) => routeCool['tl-' + r.id] > now;
  return [...list.filter((r) => !cooled(r)), ...list.filter(cooled)];
}
// 一家的接口地址、Key、模型
function xRoute(settings, id, { model, effort }) {
    const key = XLSRoute.xKey(settings, id);
    if (id === 'claude') return { id, key, url: devUrl(settings, 'claude') || CLAUDE_API, model, effort };
    // 别的都是 OpenAI 兼容接口。inline：对方服务器取不到 X 的图（国内的、或只收内嵌图的），先在这边下好再发
    const c = {
      openai: () => ({ base: devUrl(settings, 'openaiText') || OPENAI_API }),
      gemini: () => ({ base: devUrl(settings, 'geminiText') || GAPI + 'openai', inline: true }),
      qwen: () => ({ base: qwenTextBase(settings), extra: { enable_thinking: false }, inline: true }),
      compat: () => ({ ...compatCfg(settings), inline: true }),
      cpa: () => ({ base: devUrl(settings, 'cpa') || String(settings.cpaBase || '').trim().replace(/\/+$/, '') || XLSRoute.CPA_BASE }),
    }[id]();
    return { id, cfg: { ...c, key, model, effort } };
}
// OpenAI 兼容接口的请求体：支持推理强度的带上
const compatBody = (cfg, prompt, imgs, plain, more = []) => ({ model: cfg.model, messages: [{ role: 'user', content: xContent('compat', prompt, imgs) }, ...more], ...(plain ? {} : { ...cfg.extra, ...(cfg.effort ? { reasoning_effort: cfg.effort } : {}) }) });
async function inlineImage(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(T('图片 ', 'Image ') + r.status);
  const u8 = new Uint8Array(await r.arrayBuffer());
  let b = '';
  for (let i = 0; i < u8.length; i += 0x8000) b += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return `data:${(r.headers.get('content-type') || 'image/jpeg').split(';')[0]};base64,${btoa(b)}`;
}
// 问一家：不收图或不认参数（400）时，去掉图和额外参数再问一次。欠费、限流不重试，直接换下一家
async function compatAsk(cfg, prompt, images, send, more) {
  // 有一张图下不来就整批不带：少了中间一张，提示词里写的「第几张」会对不上
  const imgs = cfg.inline ? await Promise.all(images.slice(0, X_IMGS).map(inlineImage)).catch(() => []) : images;
  try { return await send(compatBody(cfg, prompt, imgs, false, more)); } catch (e) {
    if (e.status !== 400 && e.status !== 422 || TL_COOL_RE.test(e.message) || (!imgs.length && !cfg.loose)) throw e;
    return send(compatBody(cfg, prompt, [], cfg.loose, more));
  }
}
// Claude 的推理强度：设置里选的优先；空 = 这个模型不支持，不传
const claudeEffort = (r, effort) => { const e = r.effort ?? effort; return e ? { output_config: { effort: e } } : {}; };
const CUT = () => T('太长，没写完就断了', 'too long, the reply was cut off');
async function claudeText(r, content, { maxTokens = 4000, effort = 'low', whole = false } = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 120000);
  let res, txt;
  try {
    res = await fetch(r.url, {
      method: 'POST', signal: ac.signal,
      headers: { 'Content-Type': 'application/json', 'x-api-key': r.key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model: r.model, max_tokens: maxTokens, ...claudeEffort(r, effort), messages: [{ role: 'user', content }] }),
    });
    txt = await res.text();
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? T('Claude 超时', 'Claude timed out') : T('Claude 网络错误：', 'Claude network error: ') + e.message);
  } finally { clearTimeout(timer); }
  let d = null;
  try { d = JSON.parse(txt); } catch (e) {}
  if (!res.ok || d?.type === 'error') {
    const err = new Error(T('Claude：', 'Claude: ') + ((d?.error && (d.error.message || d.error.type)) || txt.slice(0, 200) || 'HTTP ' + res.status));
    err.status = res.status;
    throw err;
  }
  if (whole && d?.stop_reason === 'max_tokens') throw new Error(CUT()); // 「改」：只回了半截，不能换进框里
  if (d?.stop_reason === 'refusal') throw new Error(T('Claude 拒绝处理这条', 'Claude declined to handle this post'));
  return { text: (d?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim(), tok: (d?.usage?.input_tokens || 0) + (d?.usage?.output_tokens || 0) };
}
// 帖子内容 → 各家的消息格式（文字 + 图片链接）
const X_IMGS = 6; // 一次最多带几张图
function xContent(kind, prompt, images = []) {
  const imgs = images.slice(0, X_IMGS);
  if (kind === 'claude') return [...imgs.map((url) => ({ type: 'image', source: { type: 'url', url } })), { type: 'text', text: prompt }];
  return imgs.length ? [...imgs.map((url) => ({ type: 'image_url', image_url: { url } })), { type: 'text', text: prompt }] : prompt;
}
async function xRun(which, prompt, images, opts) {
  const settings = await useSettings();
  const routes = await xRoutes(settings || {}, which);
  const fails = [];
  for (const r of routes) {
    try {
      let out;
      if (r.id === 'claude') out = await claudeText(r, xContent('claude', prompt, images), opts);
      else {
        const d = await compatAsk(r.cfg, prompt, images, (b) => compatPost(r.cfg, b));
        if (opts?.whole && d?.choices?.[0]?.finish_reason === 'length') throw new Error(CUT());
        out = { text: noThink(d?.choices?.[0]?.message?.content || '').trim(), tok: d?.usage?.total_tokens || 0 };
      }
      if (!out.text) throw new Error(T('返回是空的', 'the reply came back empty'));
      await addUsage('tl:x-' + r.id, out.tok);
      modelCheck().catch(() => {}); // 每天顺便看一次有没有新版模型
      return { text: out.text, via: xVia(r), switched: fails.length > 0 };
    } catch (e) {
      if (TL_COOL_RE.test(e.message) || [401, 402, 403, 429].includes(e.status)) await coolDown('tl-' + r.id);
      fails.push(T(`${X_NAMES[r.id]}（${String(e.message).slice(0, 80)}）`, `${X_NAMES[r.id]} (${String(e.message).slice(0, 80)})`));
    }
  }
  throw new Error(T('都没成功：', 'Nothing worked: ') + fails.join(T('；', '; ')));
}
const xWho = (p) => `${p.author || ''}${p.handle ? ' ' + p.handle : ''}`;
const xQuoteText = (q) => q.text || q.other || (q.images?.length ? '（没有文字，内容都在图里）' : '（没取到内容）');
// 它回复的那条（页面上认出来的上一楼，或 FxTwitter 查到的）：放在最前面，模型先看懂对方说了什么
const xParentText = (pa) => !pa ? '' : [
  `${pa.rel === 'thread' ? '这条帖子是下面这条帖子底下的评论' : '这条帖子是一条回复，它回复的是'}（${xWho(pa)}${pa.time ? '，发于 ' + pa.time : ''}）：\n${pa.text || '（无文字）'}`,
  pa.quote ? `  那条帖子引用的帖子（${xWho(pa.quote)}）：\n${xQuoteText(pa.quote)}` : '',
  pa.card ? `  那条帖子附带的链接卡片：${pa.card}` : '',
].filter(Boolean).join('\n');
const xPostText = (p) => [
  xParentText(p.parent),
  `${p.parent ? '这条帖子（要分析的就是它）的作者' : '作者'}：${xWho(p)}${p.time ? '，发于 ' + p.time : ''}`,
  `正文：\n${p.text || '（无文字）'}`,
  p.quote ? `引用的帖子（${xWho(p.quote)}）：\n${xQuoteText(p.quote)}` : '',
  p.card ? `附带链接卡片：${p.card}` : '',
  p.pics || '',
].filter(Boolean).join('\n\n');
// 把几处的图排成一串，并写清楚第几张是谁的：帖子自己的、引用帖的、它回复的那条的、那条引用的。
// 先每处轮流保底 2 张（按这个顺序），还有空位再按顺序补满（自己的最多 4 张），一共最多 X_IMGS 张
function xPics(post) {
  const norm = (a) => (a || []).map((x) => (typeof x === 'string' ? { url: x } : x));
  const groups = [
    { who: '帖子自己的', arr: norm(post.images), cap: 4 },
    { who: '引用的帖子里的', arr: norm(post.quote?.images), cap: X_IMGS },
    { who: '它回复的那条帖子里的', arr: norm(post.parent?.images), cap: 4 },
    { who: '它回复的那条帖子引用的帖子里的', arr: norm(post.parent?.quote?.images), cap: 2 },
  ];
  const seen = new Set();
  for (const g of groups) g.arr = g.arr.filter((x) => x.url && !seen.has(x.url) && seen.add(x.url));
  const take = groups.map(() => 0);
  let left = X_IMGS;
  for (const lim of [2, Infinity]) groups.forEach((g, k) => {
    const n = Math.max(0, Math.min(g.arr.length, g.cap, lim) - take[k], 0);
    const add = Math.min(n, left);
    take[k] += add; left -= add;
  });
  const urls = [], lines = [];
  groups.forEach((g, k) => {
    const arr = g.arr.slice(0, take[k]);
    if (arr.length) lines.push(`${g.who}：${arr.map((x, i) => `第 ${urls.length + i + 1} 张${x.video ? '（视频的封面，视频本身看不到）' : ''}`).join('、')}`);
    urls.push(...arr.map((x) => x.url));
  });
  return { urls, note: urls.length ? ['附图（按顺序在上面）', ...lines].join('\n') : '' };
}
async function xTranslate({ texts, langName, id, truncIdx = -1 }) {
  if (truncIdx >= 0 && /^\d+$/.test(id || '')) {
    const f = await xFull(id);
    if (f && f.text.length > texts[truncIdx].length) { texts = [...texts]; texts[truncIdx] = f.text; }
  }
  const prompt = `把下面${texts.length > 1 ? '几段' : '这段'} X（推特）帖子文字翻译成${langName}。要求：自然口语、像母语者写的帖子；保留原有的换行、@用户名、#话题、链接、表情和数字；专有名词按通行译法；不要解释，不要加引号。` +
    (texts.length > 1 ? `\n输出格式：每段译文前单独一行写 ===段号===（从 1 开始），共 ${texts.length} 段。\n\n` + texts.map((t, i) => `===${i + 1}===\n${t}`).join('\n') : `只输出译文。\n\n${texts[0]}`);
  const r = await xRun('tl', prompt, [], { maxTokens: 4000, effort: 'low' });
  let parts = [r.text];
  if (texts.length > 1) {
    parts = r.text.split(/^\s*===\s*\d+\s*===\s*$/m).map((x) => x.trim()).filter((x, i, a) => x || i > 0);
    if (parts[0] === '' ) parts.shift();
    if (parts.length !== texts.length) throw new Error(T('译文段数对不上', 'The translation has the wrong number of paragraphs'));
  }
  return { parts, via: r.via, switched: r.switched };
}
// 「改」：把回复框里的草稿改顺，用草稿自己的语言；去 AI 味规则按设置带不带
// to：改完写成哪种语言（「英」按钮），空就是原来的语言
// tight：X 现在不让发（没开会员又超过 280，页面看「回复」按钮判断）。平时不压短，跟原文差不多长（用户 2026-12-28）
const editRun = (draft) => (prompt, imgs = []) => xRun('ed', prompt, imgs, { maxTokens: Math.max(8000, draft.length * 3), effort: 'low', whole: true });
async function xEdit({ text, context, to = '', tight = false }) {
  const draft = String(text || '').trim();
  if (!draft) throw new Error(T('回复框是空的', 'The reply box is empty'));
  if (to && !EDIT_LANGS[to]) to = '';
  const settings = await useSettings();
  const skill = settings?.xEditSkill !== false, max = settings?.xEditShort || (tight && xLen(draft) > X_MAX) ? X_MAX : 0;
  const run = editRun(draft);
  const ctx = typeof context === 'string' ? { text: context ? `我正在回复的帖子：\n${context.slice(0, 1500)}` : '', images: [] } : await xEditContext(context, settings);
  const r = await run(editPrompt({ draft, context: ctx.text, skill, max, to }), ctx.images);
  let out = cleanEdit(r.text, draft, !!to);
  if (max) out = await squeeze(run, out, skill);
  return { text: out, via: r.via, switched: r.switched, len: xLen(out), max, diff: editDiff(draft, out) };
}
// 模型数不准长度：这边按 X 的算法数，超了就让它再压，目标一次比一次低。压不动、出错就用目前最短的，由页面提示还超多少
async function squeeze(run, text, skill, must = false) {
  let out = text;
  for (let i = 0; xLen(out) > X_MAX && i < 3; i++) {
    try {
      const t = cleanEdit((await run(shortenPrompt({ text: out, skill, aim: Math.round(X_MAX * (0.86 - i * 0.1)) }))).text, out);
      if (xLen(t) < xLen(out)) out = t;
    } catch (e) { if (must && out === text) throw e; break; }
  }
  return out;
}
// 「短」：把框里的字压到 280 以内。base：用户最早写的那版，数加减字数用
async function xShort({ text, base = '' }) {
  const draft = String(text || '').trim();
  if (!draft) throw new Error(T('回复框是空的', 'The reply box is empty'));
  const settings = await useSettings();
  const out = await squeeze(editRun(draft), draft, settings?.xEditSkill !== false, true);
  return { text: out, len: xLen(out), max: X_MAX, diff: editDiff(base || draft, out) };
}
// 「问」下面接着问时的「改」：参考是原帖和最近一段回答，用「改」选的那家模型
async function xAskEdit({ text, post = '', last = '', to = '' }) {
  const draft = String(text || '').trim();
  if (!draft) throw new Error(T('输入框是空的', 'The box is empty'));
  if (to && !EDIT_LANGS[to]) to = '';
  const context = [post && `帖子：\n${post.slice(0, 1800)}`, last && `我刚看完的回答：\n${last.slice(0, 1800)}`].filter(Boolean).join('\n\n');
  const r = await xRun('ed', askEditPrompt({ draft, context, to }), [], { maxTokens: 4000, effort: 'low' });
  return { text: cleanEdit(r.text, draft, !!to), via: r.via, switched: r.switched };
}
// 「改」的参考：回复主帖只带主帖；回复评论带这条评论和主帖。中间的楼层、视频都不带
// 页面认不出主帖（时间线上的弹窗）时，用 FxTwitter 顺着"回复的是哪条"往上找，最多 8 层
// FxTwitter 第一次查一条帖子要 3～4 秒（12-21 实测，之后有缓存就几十毫秒）：点回复按钮时页面就让这边先找（x.ctxWarm），
// 等说完话点「改」时多半已经找好；没找好最多再等 5 秒，还没有就只带正在回复的那条
// 图：帖子字很少（内容多半在图里）才带它的第一张照片，主帖和评论各最多一张
async function fxTweet(settings, id) {
  try {
    const r = await fetch((settings?.devEndpoints?.fx || 'https://api.fxtwitter.com/i/status/') + encodeURIComponent(id), { signal: AbortSignal.timeout(6000) });
    return r.ok ? (await r.json()).tweet || null : null;
  } catch (e) { return null; }
}
const walkCache = new Map(); // 帖子编号 → { at, p: Promise<{ t, top }> }
function walkUp(settings, id) {
  const now = Date.now(), hit = walkCache.get(id);
  if (hit && now - hit.at < 15 * 60e3) return hit.p;
  const p = (async () => {
    const until = Date.now() + 15000;
    const t = await fxTweet(settings, id);
    let cur = t, top = null;
    for (let i = 0; cur?.replying_to_status && i < 8 && Date.now() < until; i++) {
      const up = await fxTweet(settings, cur.replying_to_status);
      if (!up) break;
      top = up; cur = up;
    }
    return { t, top };
  })();
  walkCache.set(id, { at: now, p });
  for (const [k, v] of walkCache) if (now - v.at > 15 * 60e3) walkCache.delete(k);
  p.then((r) => { if (!r.t) walkCache.delete(id); }); // 没查到不记，下次再查
  return p;
}
async function xCtxWarm({ id }) {
  if (!/^\d+$/.test(id || '')) return false;
  const settings = await useSettings();
  walkUp(settings, id);
  return true;
}
const fxPost = (t) => {
  const pics = (x) => (x?.media?.all || []).map((m) => (m.type === 'photo' ? { url: String(m.url || '').replace(/name=\w+/, 'name=medium') } : { url: m.thumbnail_url, video: true })).filter((m) => m.url);
  return { id: t.id, author: t.author?.name || '', handle: '@' + (t.author?.screen_name || ''), text: t.raw_text?.text || t.text || '', images: pics(t),
    quote: t.quote ? { author: t.quote.author?.name || '', handle: '@' + (t.quote.author?.screen_name || ''), text: t.quote.raw_text?.text || t.quote.text || '', images: pics(t.quote) } : null };
};
async function xEditContext(c, settings) {
  if (!c?.target) return { text: '', images: [] };
  let target = c.target, root = c.root || null, known = !!c.onStatus || !!root;
  const okId = (id) => /^\d+$/.test(id || '');
  if (!known && okId(target.id)) {
    const w = await Promise.race([walkUp(settings, target.id), new Promise((res) => setTimeout(() => res(null), 5000))]);
    const t = w?.t, top = w?.top;
    known = !!t && !t.replying_to_status;
    if (t && target.truncated && (t.raw_text?.text || t.text || '').length > (target.text || '').length) target = { ...target, text: t.raw_text?.text || t.text };
    if (top) { root = fxPost(top); known = !top.replying_to_status; }
  }
  const plain = (x) => String(x || '').replace(/https?:\/\/\S+/g, '').trim();
  const images = [];
  const block = (who, p, max) => {
    if (!p) return '';
    const name = [p.author, p.handle].filter(Boolean).join(' ');
    const out = [`${who}${name ? `（${name}）` : ''}：\n${(p.text || '（没有文字）').slice(0, max)}`];
    if (p.quote && (p.quote.text || p.quote.images?.length)) out.push(`  它引用的帖子（${[p.quote.author, p.quote.handle].filter(Boolean).join(' ')}）：${(p.quote.text || '（只有图）').slice(0, 400)}`);
    if (p.card) out.push(`  附带链接卡片：${String(p.card).slice(0, 200)}`);
    const own = (p.images || []).map((x) => (typeof x === 'string' ? { url: x } : x));
    const photo = own.find((x) => !x.video) || (plain(p.quote?.text).length < 60 && (p.quote?.images || []).map((x) => (typeof x === 'string' ? { url: x } : x)).find((x) => !x.video));
    if (own.some((x) => x.video)) out.push('  （附了视频，看不到）');
    if (photo && plain(p.text).length < 60 && images.length < 2) { images.push(photo.url); out.push(`  （配图：上面第 ${images.length} 张）`); }
    return out.join('\n');
  };
  const parts = root ? [block(known ? '主帖' : '上面的帖子', root, 1500), block('我正在回复的评论', target, 1000)] : [block(known ? '主帖（我正在回复的就是它）' : '我正在回复的帖子', target, 1500)];
  return { text: parts.filter(Boolean).join('\n\n'), images };
}
// 帖子在时间线上被折叠（"显示更多"）：用 FxTwitter 的公开接口取全文、引用和图片（只传帖子编号）
async function xFull(id) {
  try {
    const r = await fetch(`https://api.fxtwitter.com/i/status/${encodeURIComponent(id)}`);
    if (!r.ok) return null;
    const t = (await r.json()).tweet;
    if (!t) return null;
    const pics = (x) => (x.media?.all || []).map((m) => (m.type === 'photo' ? { url: String(m.url || '').replace(/name=\w+/, 'name=medium') } : { url: m.thumbnail_url, video: true })).filter((m) => m.url);
    return { text: t.raw_text?.text || t.text || '', quote: t.quote ? { author: t.quote.author?.name, handle: '@' + (t.quote.author?.screen_name || ''), text: t.quote.raw_text?.text || t.quote.text || '', images: pics(t.quote) } : null,
      images: pics(t) };
  } catch (e) { return null; }
}
// 「复制」：整条帖子整理成纯文本。4 秒取不到全文就用页面上读到的
async function xCopy({ post, id, url }) {
  let full = null;
  if (/^\d+$/.test(id || '')) {
    try {
      const settings = await useSettings();
      const r = await fetch((settings?.devEndpoints?.fx || 'https://api.fxtwitter.com/i/status/') + id, { signal: AbortSignal.timeout(4000) });
      if (r.ok) full = (await r.json()).tweet || null;
    } catch (e) {}
  }
  return { text: copyText({ post, full, url }), full: !!full };
}
// 「下」：列出这条帖子能下的图片和视频（视频最高清、图片原图）。只能查公开帖子：私密账号的查不到
// quick：只用页面上读到的，不联网，马上返回（弹保存窗口要先有文件名）
const mediaSeen = new Map(); // 帖子编号 → 正在查或查到的结果：鼠标移到按钮上就开始查，点的时候不用再等
async function xMedia({ post, id, quick }) {
  if (quick) return mediaPlan({ post, id });
  const settings = await useSettings();
  let full = null;
  if (/^\d+$/.test(id || '')) {
    if (!mediaSeen.has(id)) {
      const p = fxTweet(settings, id);
      mediaSeen.set(id, p);
      if (mediaSeen.size > 100) mediaSeen.delete(mediaSeen.keys().next().value);
      p.then((t) => { if (!t && mediaSeen.get(id) === p) mediaSeen.delete(id); }); // 没查到的不记，下次再查
    }
    full = await mediaSeen.get(id);
  }
  return { ...mediaPlan({ post, full, id }), full: !!full };
}
// 下载过的：帖子编号（整条下完）或 m:图片视频编号（看大图时单独下的）→ 时间，按钮显示绿色对号。只记最近 5000 条
let dlQueue = Promise.resolve(); // 读出来再写回去的操作排队做，免得两个同时写丢一个
const dlTurn = (fn) => { const p = dlQueue.then(fn); dlQueue = p.catch(() => {}); return p; };
async function markDone(marks) {
  const add = [].concat(marks || []).filter((k) => /^(\d+|m:[\w-]+)$/.test(k));
  if (!add.length) return;
  const { xDone = {} } = await chrome.storage.local.get('xDone');
  for (const k of add) xDone[k] = Date.now();
  const ids = Object.keys(xDone);
  if (ids.length > 5000) for (const k of ids.sort((x, y) => xDone[x] - xDone[y]).slice(0, ids.length - 5000)) delete xDone[k];
  await chrome.storage.local.set({ xDone });
}
// 动图转 GIF：在离屏页面里转。取不到文件（服务器不给）和转不了分开说：转不了的，外面会改存 MP4
async function xGif({ url }) {
  if (!isGif(url)) throw new Error('bad url');
  const dev = devUrl(await useSettings(), 'gif'); // 自动测试用的假服务器
  await ensureOffscreen();
  const r = await offscreen({ type: 'gif.make', url: dev ? dev + '/' + url.split('/').pop() : url });
  if (r.http) throw Object.assign(new Error(T('服务器返回 ', 'the server returned ') + r.http), { http: true });
  return r;
}
const toMp4 = (name) => name.replace(/\.gif$/i, '.mp4');
// 不问位置：交给浏览器存进「下载」文件夹，重名自动加编号。marks 是要打对号的编号：这批全部存完才打
async function xSave({ files, marks = [] }) {
  const list = (files || []).filter((f) => mediaUrlOk(f.url) && f.name);
  if (!list.length) throw new Error(T('没有能下的文件', 'Nothing to download'));
  let asMp4 = 0;
  for (const f of list) {
    if (!f.gif) continue;
    try { f.from = (await xGif(f)).url; } catch (e) { console.warn('gif', e.message); f.name = toMp4(f.name); asMp4++; }
  }
  return dlTurn(async () => {
    const ids = await Promise.all(list.map((f) => chrome.downloads.download({ url: f.from || f.url, filename: f.name, saveAs: false, conflictAction: 'uniquify' })));
    if (marks.length) {
      const { xDl = [] } = await chrome.storage.session.get('xDl');
      await chrome.storage.session.set({ xDl: [...xDl, { marks, left: ids }] });
      for (const d of await Promise.all(ids.map((n) => chrome.downloads.search({ id: n })))) if (d[0]) await dlSettle(d[0].id, d[0].state); // 小文件可能已经下完了
    }
    return { n: ids.length, asMp4 };
  });
}
async function dlSettle(dlId, state) {
  if (state !== 'complete' && state !== 'interrupted') return;
  const { xDl = [] } = await chrome.storage.session.get('xDl');
  const job = xDl.find((j) => j.left.includes(dlId));
  if (!job) return;
  job.left = job.left.filter((n) => n !== dlId);
  const over = state === 'interrupted' || !job.left.length;
  await chrome.storage.session.set({ xDl: over ? xDl.filter((j) => j !== job) : xDl });
  if (over && state === 'complete') await markDone(job.marks);
}
chrome.downloads.onChanged.addListener((d) => { if (d.state) dlTurn(() => dlSettle(d.id, d.state.current)).catch(() => {}); });
// 「问」带上它回复的那条：页面上认出来了就用页面的（上一楼被折叠就取全文）；
// 没认出来、而帖子自己几乎没内容（比如只回了个表情）时，用 FxTwitter 查它回复的是哪条，最多等 8 秒
async function xParentFill(post, id) {
  const pa = post.parent;
  if (pa) {
    if (pa.truncated && /^\d+$/.test(pa.id || '')) {
      const f = await xFull(pa.id);
      if (f && f.text.length > (pa.text || '').length) return { ...post, parent: { ...pa, text: f.text } };
    }
    return post;
  }
  const plain = String(post.text || '').replace(/https?:\/\/\S+/g, '').trim();
  if (!/^\d+$/.test(id || '') || plain.length >= 80 || post.images?.length || post.quote || post.card) return post;
  const settings = await useSettings();
  const up = await Promise.race([
    (async () => { const t = await fxTweet(settings, id); return t?.replying_to_status ? fxTweet(settings, t.replying_to_status) : null; })(),
    new Promise((res) => setTimeout(() => res(null), 8000)),
  ]);
  if (!up) return post;
  const t = up.created_timestamp ? new Date(up.created_timestamp * 1000).toISOString() : '';
  return { ...post, parent: { ...fxPost(up), rel: 'reply', time: t } };
}
// 「分」要的材料：最多等 6 秒，取不到就只看帖子本身。引用了别人的，再取那条底下作者自己补的话，最多再等 2.5 秒
async function xFacts(id) {
  if (!/^\d+$/.test(id || '')) return whyFacts(null);
  try {
    const settings = await useSettings();
    const talk = async (n, ms) => { const r = await fetch((settings?.devEndpoints?.fxTalk || 'https://api.fxtwitter.com/2/conversation/') + n, { signal: AbortSignal.timeout(ms) }); return r.ok ? r.json() : null; };
    const d = await talk(id, 6000), q = d?.status?.quote;
    const more = /^\d+$/.test(q?.id || '') && q.author?.screen_name !== d.status.author?.screen_name;
    return whyFacts(d, more ? await talk(q.id, 2500).catch(() => null) : null);
  } catch (e) { return whyFacts(null); }
}
// 「问」的提示词：折叠的帖子先取全文。点一下是整条分析；按住提问（direct）只给帖子内容，问题接在后面
// why：「分」，看发帖人图什么，多带账号资料、数据和评论
async function xAnalyzePrompt({ post, id, langName, why }, direct) {
  const facts = why ? xFacts(id) : null; // 和取全文同时进行，不多等
  const q = post.quote;
  const qEmpty = q && !q.text && !q.images?.length;
  if ((post.truncated || q?.truncated || qEmpty) && /^\d+$/.test(id || '')) {
    const f = await xFull(id);
    if (f) {
      if (post.truncated && f.text.length > (post.text || '').length) post = { ...post, text: f.text };
      if (!post.images?.length) post = { ...post, images: f.images };
      if (!q) post = { ...post, quote: f.quote };
      else if (f.quote) post = { ...post, quote: { ...q, text: (q.truncated || qEmpty || post.truncated) && f.quote.text.length > (q.text || '').length ? f.quote.text : q.text, images: q.images?.length ? q.images : f.quote.images } };
    }
  }
  post = await xParentFill(post, id);
  const pics = xPics(post);
  if (why && !direct) {
    const d = new Date(), text = xPostText({ ...post, pics: pics.note });
    const video = [...(post.images || []), ...(q?.images || [])].some((x) => x.video) ? '\n\n（视频只给了封面图，你听不到、看不到内容。）' : '';
    return { prompt: `${whyPrompt(langName, `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`)}\n\n${askRules(langName)}\n\n=== 材料 ===\n${text}${video}\n\n${await facts}\n\n${whyEnd(langName)}`, images: pics.urls, text: xPostText({ ...post, pics: '' }), at: Date.now() };
  }
  const d = new Date(), lead = `今天是 ${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日（读者当地）。你是一位熟悉科技、政治、商业和网络文化的资深分析员。下面是一条 X（推特）帖子${[pics.urls.length ? '附图已附上' : '', post.parent ? '它是一条回复，先附上了它回复的那条' : ''].filter(Boolean).join('；').replace(/^(.+)$/, '（$1）')}。`;
  const prompt = direct ? `${lead}读者看了它，有问题要问你。${askRules(langName, true)}\n\n` + xPostText({ ...post, pics: pics.note }) : `${lead}请用${langName}帮读者看懂它：\n` +
    `1. 一句话概括：这条帖子在说什么。\n2. 背景：涉及的人物、机构、事件和来龙去脉（你确定知道的、或者查到的才写；不确定的明确说"不确定"，不要编）。\n` +
    `3. 要点与立场：作者的核心观点、态度、潜台词；如果是回复或引用，说清楚对方说了什么（内容在图里就先把图里的话讲明白）、在回应谁、分歧在哪。\n4. 值得注意：可能的夸大、误导、遗漏或需要核实的说法；对读者有什么影响。\n` +
    `简洁、有信息量，总共不超过 400 字；用小标题和短列表，不要客套话。\n\n${askRules(langName)}\n\n` + xPostText({ ...post, pics: pics.note });
  return { prompt, images: pics.urls, text: xPostText({ ...post, pics: '' }), at: Date.now() };
}
// 流式回复（SSE）：一段一段读出 {event, data}
async function* sseEvents(res, signal) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        let event = '', data = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data += (data ? '\n' : '') + line.slice(5).replace(/^ /, '');
        }
        if (data) yield { event, data };
      }
    }
  } finally { reader.cancel().catch(() => {}); } // 半路停下时它会回一个「已取消」的失败，不接住就会记到扩展程序页的「错误」里
}
async function streamFail(res, who) {
  const txt = await res.text().catch(() => '');
  let d = null;
  try { d = JSON.parse(txt); } catch (e) {}
  const e = d?.error;
  const err = new Error(who + T('：', ': ') + ((e && ([e.code, e.message].filter((x) => x && typeof x === 'string').join(T('：', ': ')) || e.type)) || txt.slice(0, 200) || 'HTTP ' + res.status));
  err.status = res.status;
  return err;
}
// Claude 边生成边回传：onText(这次新出的字)
// cacheHere：缓存的截止点已经标在 more 里了
// web：collector，给了就开联网搜索（一次最多查 3 回，每回 1 美分，查到的内容另算 token）
async function claudeStream(r, content, { maxTokens = 4000, effort = 'low', more = [], cacheHere } = {}, onText, signal, web) {
  const res = await fetch(r.url, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-api-key': r.key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model: r.model, max_tokens: maxTokens, stream: true, ...(web ? { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }] } : {}), ...(cacheHere ? {} : { cache_control: { type: 'ephemeral' } }), ...claudeEffort(r, effort), messages: [{ role: 'user', content }, ...more] }), // cache_control：Claude 不写明就不缓存。写了以后，5 分钟内接着问，前面那些只收一成以下的钱
  });
  if (!res.ok) throw await streamFail(res, 'Claude');
  let text = '', tok = 0, query = null;
  for await (const { data } of sseEvents(res, signal)) {
    let d; try { d = JSON.parse(data); } catch (e) { continue; }
    if (web && d.type === 'content_block_start' && d.content_block?.type === 'server_tool_use') query = '';
    else if (query !== null && d.delta?.type === 'input_json_delta') query += d.delta.partial_json || '';
    else if (query !== null && d.type === 'content_block_stop') { let q = ''; try { q = JSON.parse(query).query; } catch (e) {} web.look(q); query = null; }
    else if (web && d.content_block?.type === 'web_search_tool_result') web.seen(d.content_block.content);
    else if (web && d.delta?.type === 'citations_delta') web.cite(d.delta.citation?.url, d.delta.citation?.title);
    else if (d.type === 'message_start') { const u = d.message?.usage || {}; tok += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0); }
    else if (d.type === 'content_block_delta' && d.delta?.type === 'text_delta' && d.delta.text) { text += d.delta.text; onText(d.delta.text); }
    else if (d.type === 'message_delta') { tok += d.usage?.output_tokens || 0; if (d.delta?.stop_reason === 'refusal') throw new Error(T('Claude 拒绝处理这条', 'Claude declined to handle this post')); }
    else if (d.type === 'error') throw new Error(T('Claude：', 'Claude: ') + (d.error?.message || d.error?.type || T('出错', 'error')));
  }
  return { text: text.trim(), tok };
}
// 有的模型（MiniMax 等）把思考过程用 <think> 包着放在正文最前面：去掉
const noThink = (t) => (/^\s*<(t(h(i(nk?)?)?)?)?$/.test(t) ? '' : String(t || '').replace(/^\s*<think>[\s\S]*?(<\/think>\s*|$)/, ''));
// OpenAI 兼容接口边生成边回传
async function compatStream(cfg, body, onText, signal) {
  const res = await fetch(cfg.base + '/chat/completions', { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key }, body: JSON.stringify({ ...body, stream: true }) });
  if (!res.ok) throw await streamFail(res, T('接口', 'API'));
  let raw = '', text = '', tok = 0;
  for await (const { data } of sseEvents(res, signal)) {
    if (data.trim() === '[DONE]') break;
    let d; try { d = JSON.parse(data); } catch (e) { continue; }
    if (d.error) throw new Error(T('接口：', 'API: ') + ([d.error.code, d.error.message].filter((x) => x && typeof x === 'string').join(T('：', ': ')) || T('出错', 'error')));
    const t = d.choices?.[0]?.delta?.content;
    if (t) { raw += t; const v = noThink(raw); if (v.length > text.length) onText(v.slice(text.length)); text = v; }
    if (d.usage?.total_tokens) tok = d.usage.total_tokens;
  }
  return { text: text.trim(), tok };
}
// OpenAI 和本机 CPA 联网查：走 Responses 接口，搜索是它们自带的。look：false 就只带着搜索功能（和回答时的开头一样，缓存才接得上），不许真去查
async function respStream(cfg, msgs, look, web, signal) {
  const res = await fetch(cfg.base + '/responses', { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key }, body: JSON.stringify({ model: cfg.model, stream: true, store: false, ...(cfg.effort ? { reasoning: { effort: cfg.effort } } : {}), tools: [{ type: 'web_search' }], ...(look ? {} : { tool_choice: 'none' }), input: toResponses(msgs) }) });
  if (!res.ok) throw await streamFail(res, T('接口', 'API'));
  let tok = 0;
  for await (const { data } of sseEvents(res, signal)) {
    let d; try { d = JSON.parse(data); } catch (e) { continue; }
    if (d.type === 'response.output_text.delta') web.add(d.delta || '');
    else if (d.type === 'response.output_item.added' && d.item?.type === 'web_search_call') web.look();
    else if (d.type === 'response.output_item.done' && d.item?.type === 'web_search_call') { const a = d.item.action || {}; const q = a.query || a.queries?.[0]; if (q) web.look(q); }
    else if (d.type === 'response.output_text.annotation.added') web.cite(d.annotation?.url, d.annotation?.title);
    else if (d.type === 'response.completed' || d.type === 'response.incomplete') tok = d.response?.usage?.total_tokens || 0;
    else if (d.type === 'response.failed' || d.type === 'error') throw new Error(T('接口：', 'API: ') + (d.response?.error?.message || d.error?.message || d.message || T('出错', 'error')));
  }
  return { tok };
}
// Gemini 联网查：OpenAI 兼容接口不支持，走它自己的接口
async function gemStream(cfg, msgs, web, signal) {
  const level = ['low', 'medium', 'high'].includes(cfg.effort) ? { generationConfig: { thinkingConfig: { thinkingLevel: cfg.effort } } } : {};
  const res = await fetch(`${cfg.base.replace(/\/openai$/, '')}/models/${cfg.model}:streamGenerateContent?alt=sse`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key }, body: JSON.stringify({ contents: toGemini(msgs), tools: [{ google_search: {} }], ...level }) });
  if (!res.ok) throw await streamFail(res, 'Gemini');
  let tok = 0, g = null;
  for await (const { data } of sseEvents(res, signal)) {
    let d; try { d = JSON.parse(data); } catch (e) { continue; }
    if (d.error) throw new Error('Gemini' + T('：', ': ') + (d.error.message || T('出错', 'error')));
    const c = d.candidates?.[0];
    for (const p of c?.content?.parts || []) if (p.text && !p.thought) web.add(p.text);
    if (c?.groundingMetadata) g = c.groundingMetadata;
    if (d.usageMetadata?.totalTokenCount) tok = d.usageMetadata.totalTokenCount;
  }
  for (const x of g?.groundingChunks || []) if (x.web?.uri) web.citeAs(x.web.uri, x.web.title || '');
  return { tok, queries: g?.webSearchQueries || [] };
}
// 问一家（「问」和猜下一问都走这里）：能联网的先带上搜索，它不支持（老模型、没开通、CPA 转不了）就不带搜索再问一次
// look：false = 猜下一问，不用查
async function xAskOne(r, prompt, images, { more = [], effort = 'medium', maxTokens = 3000, look = true, web = true, cacheHere } = {}, emit, signal) {
  const fill = (id) => [fillWeb(prompt, id), more.map((m) => (typeof m.content === 'string' ? { ...m, content: fillWeb(m.content, id) } : m))];
  if (web && canWeb(r)) {
    const c = collector(emit), [p, mo] = fill(r.id);
    try {
      let out;
      if (r.id === 'claude') out = await claudeStream(r, xContent('claude', p, images), { maxTokens: maxTokens + 2000, effort, more: mo, cacheHere }, c.add, signal, c);
      else if (r.id === 'qwen') out = await compatAsk({ ...r.cfg, extra: { ...r.cfg.extra, enable_search: look } }, p, images, (b) => compatStream(r.cfg, b, c.add, signal), mo);
      else {
        const imgs = r.cfg.inline ? await Promise.all(images.slice(0, X_IMGS).map(inlineImage)).catch(() => []) : images;
        const msgs = [{ role: 'user', content: xContent('compat', p, imgs) }, ...mo];
        out = r.id === 'gemini' ? await gemStream(r.cfg, msgs, c, signal) : await respStream(r.cfg, msgs, look, c, signal);
      }
      const done = c.end();
      // 谷歌要求：用了它的搜索，要给出能点开的搜索词
      for (const q of (out.queries || []).slice(0, 2)) done.src.push({ url: 'https://www.google.com/search?q=' + encodeURIComponent(q), host: T(`Google 搜「${q}」`, `Google: ${q}`), title: '' });
      return { ...done, tok: out.tok };
    } catch (e) {
      // 欠费、Key 不对这些不重试，直接换家；Gemini 免费层的搜索次数单独算，用完了不带搜索还能答
      if (signal.aborted || ![400, 403, 404, 405, 422, 429, 501].includes(e.status) || (r.id !== 'gemini' && (e.status === 429 || TL_COOL_RE.test(e.message)))) throw e;
    }
  }
  const [p, mo] = fill(''), onText = (t) => emit({ type: 'delta', text: t });
  if (r.id === 'claude') return claudeStream(r, xContent('claude', p, images), { maxTokens, effort, more: mo, cacheHere }, onText, signal);
  return compatAsk(r.cfg, p, images, (b) => compatStream(r.cfg, b, onText, signal), mo);
}
const xVia = (r) => `${X_NAMES[r.id]} ${r.id === 'claude' ? r.model.replace(/^claude-/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/^\w/, (c) => c.toUpperCase()) : r.cfg.model}`;
// 和 xRun 一样按顺序换家，但每家都边生成边回传：
//   emit({type:'start', via})  开始用这一家（换家时前面出的字作废，页面清空重来）
//   emit({type:'delta', text}) 新出的字
// opts.more：第一条（带图）后面接着的对话，「问」下面接着问时用
async function xRunStream(which, prompt, images, opts, emit, signal) {
  const settings = await useSettings();
  const routes = await xRoutes(settings || {}, which);
  const fails = [];
  for (const r of routes) {
    const via = xVia(r);
    emit({ type: 'start', via, after: fails.length ? fails[fails.length - 1] : '' });
    const ac = new AbortController();
    const stopIt = () => ac.abort();
    signal.addEventListener('abort', stopIt);
    const timer = setTimeout(stopIt, 120000);
    try {
      const out = await xAskOne(r, prompt, images, { ...opts, web: settings?.xAskWeb !== false }, emit, ac.signal);
      if (!out.text) throw new Error(T('返回是空的', 'the reply came back empty'));
      await addUsage('tl:x-' + r.id, out.tok);
      modelCheck().catch(() => {});
      return { text: out.text, src: out.src || [], route: r.id, via, switched: fails.length > 0 };
    } catch (e) {
      if (signal.aborted) throw new Error(T('已取消', 'Cancelled'));
      const msg = e.name === 'AbortError' ? T('超时（120 秒）', 'timed out (120 s)') : String(e.message);
      if (TL_COOL_RE.test(msg) || [401, 402, 403, 429].includes(e.status)) await coolDown('tl-' + r.id);
      fails.push(T(`${X_NAMES[r.id]}（${msg.slice(0, 80)}）`, `${X_NAMES[r.id]} (${msg.slice(0, 80)})`));
    } finally { clearTimeout(timer); signal.removeEventListener('abort', stopIt); }
  }
  throw new Error(T('都没成功：', 'Nothing worked: ') + fails.join(T('；', '; ')));
}

// ---------------- 「同」配音（回放提前翻译、自带字幕、已保存的字幕）----------------
// 不复刻声音（2026-12-07 用户试听后定）：逐句听原声判断男女和大概年龄，从千问现成的音色里挑对应的，按字幕一句句合成
// 实测（2026-12-07）：qwen3-tts-flash 一句 28 字 1.2～1.8 秒出第一块，男声音色 88～154Hz、女声 186～235Hz；每万字 0.8 元
const DUB_TTS = 'qwen3-tts-flash';
const DUB_LANG = { zh: 'Chinese', en: 'English', ja: 'Japanese', ko: 'Korean', es: 'Spanish', fr: 'French', de: 'German', ru: 'Russian', it: 'Italian', pt: 'Portuguese' };
async function qwenTtsUrl() {
  const settings = await useSettings();
  const key = settings?.keys?.qwen;
  if (!key) throw new Error(T('「同」配音要千问 Key（设置页「API Key」里填）', '“Dub” needs a Qwen key (add it under “API keys” in settings)'));
  const q = settings.qwen || {};
  const host = devUrl(settings, 'qwenAudio') ||
    (q.workspaceId ? `https://${q.workspaceId}.${q.region || 'cn-beijing'}.maas.aliyuncs.com`
      : q.region === 'ap-southeast-1' ? 'https://dashscope-intl.aliyuncs.com' : 'https://dashscope.aliyuncs.com');
  return { url: host + '/api/v1/services/aigc/multimodal-generation/generation', key };
}
// 合成一句：流式取回 24kHz 16 位 PCM，拼好交给页面
async function dubTts({ text, voice, lang }) {
  text = String(text || '').trim().slice(0, 600);
  if (!text || !voice) throw new Error('bad');
  const { url, key } = await qwenTtsUrl();
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'X-DashScope-SSE': 'enable' },
    body: JSON.stringify({ model: DUB_TTS, input: { text, voice, language_type: DUB_LANG[lang] || 'Auto' } }),
  });
  if (!res.ok) {
    let m = await res.text().catch(() => '');
    try { const j = JSON.parse(m); m = j.message || j.code || m; } catch (e) {}
    throw new Error(T(`千问 ${res.status} ${String(m).slice(0, 160)}`, `Qwen ${res.status} ${String(m).slice(0, 160)}`));
  }
  const parts = [];
  let usage = null, size = 0;
  for await (const { data } of sseEvents(res)) {
    let j;
    try { j = JSON.parse(data); } catch (e) { continue; }
    if (j.code && !j.output) throw new Error(T(`千问 ${j.code} ${String(j.message || '').slice(0, 160)}`, `Qwen ${j.code} ${String(j.message || '').slice(0, 160)}`));
    const a = j.output?.audio?.data;
    if (a) { const b = Uint8Array.from(atob(a), (c) => c.charCodeAt(0)); parts.push(b); size += b.length; }
    if (j.usage) usage = j.usage;
  }
  const all = new Uint8Array(size);
  let o = 0;
  for (const b of parts) { all.set(b, o); o += b.length; }
  let bin = '';
  for (let i = 0; i < all.length; i += 0x8000) bin += String.fromCharCode.apply(null, all.subarray(i, i + 0x8000));
  const sec = size / 48000;
  addUsage('qwen-dub', +sec.toFixed(2)).catch(() => {});
  addUsage('qwen-dub-chars', usage?.characters || text.length * 2).catch(() => {});
  return { b64: btoa(bin), rate: 24000, sec };
}
// 每一句是谁说的、男是女、大概多大：一批几句（每句截一小段原声）一起让 Gemini 听，记下来，同一个视频再看不再问
// 2026-12-07 用户反馈：整个视频只判断一次（或按音高分句）会把黄仁勋配成女声——参议员沃伦说得多、样本被她占满，
// 播出来的音频按音高也常落在 200Hz 以上。所以改成逐句听，音高只在没有 Gemini Key 或调用失败时兜底（在页面那边）
// 同一个视频里出现过的人记在 dubPeople，下次问的时候告诉 Gemini，让它沿用代号，同一个人才能一直用同一个音色
const DUB_LABEL_MAX = 4000;
async function dubLabel({ vkey, clips }) {
  if (!vkey || typeof vkey !== 'string' || !Array.isArray(clips) || !clips.length || clips.length > 12) throw new Error('bad');
  const { dubLab: memo = {}, dubPeople: ppl = {} } = await chrome.storage.local.get(['dubLab', 'dubPeople']);
  const people = ppl[vkey] || [];
  const byId = (id) => people.find((x) => x.id === id);
  const out = clips.map((c) => { const m = memo[vkey + '|' + c.k]; return m ? { ...m, ...pinfo(byId(m.p)) } : null; });
  const need = clips.map((c, i) => (out[i] || !c.wav ? -1 : i)).filter((i) => i >= 0);
  if (!need.length) return out;
  let k;
  try { k = await geminiKey(); } catch (e) { return out; }
  const known = people.length
    ? '已经出现过的人：\n' + people.map((x) => `${x.id}：${x.g === 'male' ? '男' : '女'}，约 ${x.age} 岁`).join('\n') + '\n是这些人就沿用他们的代号；新出现的人用没用过的字母。'
    : '还没有已知的人，代号从 A 开始。';
  const parts = [{ text: `下面是同一个视频里按顺序截出的 ${need.length} 段原声，每段基本只有一个人在说话。只凭嗓音判断每段说话人的性别和大概年龄（别按说的内容猜），再给说话人一个代号：同一个人用同一个字母。\n${known}` }];
  need.forEach((i, n) => {
    // 不给字幕：实测带上字幕时，沃伦转述老黄的话（「We performed an internal…」「You said you'd quote…」）被判成男的
    parts.push({ text: `第 ${n + 1} 段：` });
    parts.push({ inlineData: { mimeType: 'audio/wav', data: clips[i].wav } });
  });
  let arr, err = '';
  // 先用 3.8 Flash（低思考）；忙（503）、超过 15 秒没回，换 3.5 Flash-Lite（2026-12-08 实测 Google 很挤时 3.8 Flash 连着 503，
  // Flash-Lite 一批 7 句 6～11 秒）。都不行就交回页面按音高兜底，别让配音卡住等 90 秒
  for (const [model, level] of [['gemini-3.8-flash', 'low'], ['gemini-3.5-flash-lite', 'minimal']]) {
    try {
      const r = await gpost(`models/${model}:generateContent`, {
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: { type: 'ARRAY', items: { type: 'OBJECT', properties: { n: { type: 'INTEGER' }, speaker: { type: 'STRING' }, gender: { type: 'STRING', enum: ['male', 'female'] }, age: { type: 'INTEGER' } }, required: ['n', 'speaker', 'gender', 'age'] } },
          thinkingConfig: { thinkingLevel: level },
        },
      }, { ...k, timeout: 15000 });
      arr = JSON.parse(r.candidates[0].content.parts.map((x) => x.text || '').join(''));
      addUsage('dub-who', 1).catch(() => {});
      break;
    } catch (e) { err += T(`${model}: ${String(e.message).slice(0, 60)}；`, `${model}: ${String(e.message).slice(0, 60)}; `); console.warn('dub.label', model, e.message); }
  }
  if (!arr) return { labels: out, err };
  if (!Array.isArray(arr)) return out;
  await withLock('__dublab', async () => {
    const st = await chrome.storage.local.get(['dubLab', 'dubPeople']);
    const m = st.dubLab || {}, pp = st.dubPeople || {};
    const list = pp[vkey] || (pp[vkey] = []);
    const nextId = () => { for (let i = 0; ; i++) { const id = i < 26 ? String.fromCharCode(65 + i) : 'P' + i; if (!list.some((x) => x.id === id)) return id; } };
    const rename = {};
    need.forEach((i, n) => {
      const a = arr.find((x) => x && x.n === n + 1) || arr[n];
      if (!a || (a.gender !== 'male' && a.gender !== 'female')) return;
      const age = Number.isFinite(a.age) ? Math.max(3, Math.min(95, a.age)) : null;
      let id = String(a.speaker || '').trim().slice(0, 4) || '?';
      let p = list.find((x) => x.id === id);
      // 说是老代号、性别却对不上：当成新的人（代号别搞混了）
      if (p && p.g !== a.gender) { const kk = id + a.gender; id = rename[kk] || (rename[kk] = nextId()); p = list.find((x) => x.id === id); }
      // 新代号、但已经有同性别年龄相近（差 15 岁以内）的人：算同一个人（实测 Gemini 会把同一个人拆成两个代号，配音就像换了人）
      if (!p) p = list.find((x) => x.g === a.gender && Math.abs(x.age - (age ?? x.age)) <= 15);
      if (!p) { p = { id: id === '?' ? nextId() : id, g: a.gender, age: age ?? 40, q: String(clips[i].text || '').slice(0, 40), new: 1 }; list.push(p); }
      m[vkey + '|' + clips[i].k] = { g: a.gender, age, p: p.id };
      out[i] = { g: a.gender, age, p: p.id, ...pinfo(p) };
    });
    for (const x of list) delete x.new;
    const keys = Object.keys(m);
    if (keys.length > DUB_LABEL_MAX) for (const kk of keys.slice(0, keys.length - DUB_LABEL_MAX)) delete m[kk];
    const vk = Object.keys(pp);
    if (vk.length > 300) for (const kk of vk.slice(0, vk.length - 300)) delete pp[kk];
    await chrome.storage.local.set({ dubLab: m, dubPeople: pp });
  });
  return out;
}
const pinfo = (p) => (p ? { pg: p.g, page: p.age } : {});

// 灰字：回答写完后，用刚才答的那家再问一次「读者下一句会问什么」（要求在 next-ask.js）。前面的内容都在缓存里，只多花一点；没猜成就算了，不换家、不报错
async function xAskNext({ route, ctx, ...msg }) {
  const settings = await useSettings();
  if (settings?.xAskNext === false || !ctx) return { text: '' };
  const r = (await xRoutes(settings || {}, 'an')).find((x) => x.id === route);
  if (!r) return { text: '' };
  const { prompt, more } = guessChat(msg, ctx), signal = AbortSignal.timeout(30000);
  const low = { ...r, ...(r.cfg ? { cfg: { ...r.cfg, effort: r.cfg.effort ? 'low' : r.cfg.effort } } : { effort: r.effort ? 'low' : r.effort }) };
  let cacheHere = false;
  if (route === 'claude') {
    // 缓存存到最后一段回答为止，不把「猜」的要求存进去：读者接着问时，正好从这里往下接
    const k = more.length - 2;
    if (k >= 0) { more[k] = { ...more[k], content: [{ type: 'text', text: more[k].content, cache_control: { type: 'ephemeral' } }] }; cacheHere = true; }
  }
  const out = await xAskOne(low, prompt, ctx.images, { more, effort: 'low', maxTokens: 2000, look: false, web: settings?.xAskWeb !== false, cacheHere }, () => {}, signal);
  await addUsage('tl:x-' + route, out.tok);
  return { text: cleanGuess(out.text) };
}
// 「问」走长连接，边生成边发给页面；页面关掉分析框（断开连接）就停止生成
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'xls-xanalyze') return;
  const ac = new AbortController();
  let closed = false;
  port.onDisconnect.addListener(() => { closed = true; ac.abort(); });
  const send = (m) => { if (!closed) try { port.postMessage(m); } catch (e) {} };
  port.onMessage.addListener(async (msg) => {
    await XLSI18N.ready;
    try {
      // 接着问：页面把上次用的那份帖子内容带回来，不用重新去读帖子（后台随时会被浏览器收掉，记在这边靠不住）
      const ctx = msg.ask && msg.ctx ? msg.ctx : await xAnalyzePrompt(msg, !!msg.ask);
      const { prompt, more } = msg.ask ? askChat(msg, ctx) : { prompt: ctx.prompt, more: [] };
      const r = await xRunStream('an', prompt, ctx.images, { maxTokens: 3000, effort: 'medium', more }, send, ac.signal);
      send({ type: 'done', ...r, ...(msg.ctx ? {} : { ctx }) });
    } catch (e) { send({ type: 'error', error: e.message || String(e) }); }
  });
});

// ---------------- 模型出新版：同系列、不涨价的自动换，涨价的提示（规则在 model-up.js）----------------
// 只管 X 帖子的「翻」「问」「改」（「接着问」跟着「问」）。字幕、配音的模型不动：接口常跟着版本变，换错了字幕会断
// 每天最多查一次，用到 X 功能或打开设置页时顺便查。换之前先用新模型问一句，答得出来才换
// 记在 modelUp：at 上次查的时间；log 换过的；ask 要问用户的；no 用户说不换的版本；hold 用户固定住、不自动换的系列（家|系列）
const DAY = 864e5;
const upLine = (id) => XLSRoute.X_LINES.find((l) => l.id === id);
const upHold = (line, model) => line + '|' + (seriesOf(model)?.series || model);
async function listModels(settings, line) {
  const key = XLSRoute.xKey(settings, line), dev = devUrl(settings, 'models');
  const bearer = { Authorization: 'Bearer ' + key };
  const [url, headers] = dev ? [dev + '/' + line, {}] : line === 'claude' ? ['https://api.anthropic.com/v1/models?limit=100', { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }]
    : line === 'gemini' ? [GAPI + 'models?pageSize=200', { 'X-Goog-Api-Key': key }]
    : [xRoute(settings, line, {}).cfg.base + '/models', bearer];
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(line + ' ' + r.status);
  const j = await r.json();
  const ids = (j.data || j.models || []).map((m) => String(m.id || m.name || '').replace(/^models\//, ''));
  return line === 'claude' ? ids : ids.filter((id) => (line === 'cpa' ? XLSRoute.cpaTextModel(id) : XLSRoute.textModel(line, id)));
}
async function modelPrices(settings) {
  const r = await fetch(devUrl(settings, 'prices') || 'https://openrouter.ai/api/v1/models', { credentials: 'omit', signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('OpenRouter ' + r.status);
  return priceTable(await r.json());
}
// 用新模型问一句：列表里有的不一定调得通
async function tryModel(settings, line, model, effort) {
  const r = xRoute(settings, line, { model, effort }), q = '只回复两个字：你好';
  if (line === 'claude') await claudeText(r, xContent('claude', q), { maxTokens: 300 });
  else await compatPost(r.cfg, compatBody(r.cfg, q, []));
}
// 三个功能里，这一家现在用 from 的，都换成 to
const upUses = (settings, line, model) => Object.keys(XLSRoute.X_FEATS).filter((f) => XLSRoute.xPick(settings, f)[line].model === model);
async function upSwap(line, from, to) {
  const { settings = {} } = await chrome.storage.local.get('settings'); // 重新读：查的这会儿用户可能改过
  const hit = upUses(settings, line, from);
  if (!hit.length) return [];
  const { modelLists = {} } = await chrome.storage.local.get('modelLists');
  if (modelLists[line]) modelLists[line].at = 0; // 设置页下次重新取列表，新模型才在里面
  await chrome.storage.local.set({ modelLists, settings: { ...settings, ...Object.fromEntries(hit.map((f) => [f + upLine(line).suf + 'Model', to])) } });
  return hit;
}
async function upSave(up) {
  await chrome.storage.local.set({ modelUp: up });
  const n = (up.ask || []).length;
  try { await chrome.action.setBadgeBackgroundColor({ color: '#1d9bf0' }); await chrome.action.setBadgeText({ text: n ? String(n) : '' }); } catch (e) {}
}
const upLoad = async () => ({ at: 0, log: [], ask: [], no: {}, hold: {}, ...(await chrome.storage.local.get('modelUp')).modelUp });
const upTurn = (fn) => withLock('__models', fn);
let upTried = 0; // 查失败了：这次后台运行期间一小时内不再试
async function modelCheck(force = false) {
  const now = Date.now();
  if (!force && now - upTried < 3600e3) return null;
  upTried = now;
  return upTurn(async () => {
    const up = await upLoad();
    if (!force && now - up.at < DAY) return up;
    const { settings = {} } = await chrome.storage.local.get('settings');
    if (settings.keysOff) return up; // Key 都关着：不去查
    if (settings.devEndpoints && !devUrl(settings, 'models')) return up; // 自动测试里没给假的列表：不去碰真接口
    const lines = XLSRoute.X_LINES.map((l) => l.id).filter((id) => id !== 'compat' && XLSRoute.xKey(settings, id));
    const picks = Object.keys(XLSRoute.X_FEATS).map((f) => [f, XLSRoute.xPick(settings, f)]);
    const got = {};
    await Promise.all(lines.map(async (l) => { try { got[l] = await listModels(settings, l); } catch (e) { console.warn('[XLS] 模型列表', e.message); } }));
    const todo = []; // 有新版的：每家每个在用的模型一项
    for (const l of Object.keys(got)) for (const m of new Set(picks.map(([, p]) => p[l].model))) if (newer(m, got[l]).length) todo.push({ line: l, from: m });
    let prices = {};
    if (todo.length) try { prices = await modelPrices(settings); } catch (e) { console.warn('[XLS] 价目表', e.message); return { ...up, err: e.message }; } // 没有价格就没法判断：这次不动，过会儿再查
    const ask = (up.ask || []).filter((a) => lines.includes(a.line) && !got[a.line]); // 这次没取到列表的，原来的提示留着
    for (const { line, from } of todo) {
      const p = plan(from, got[line], prices);
      const free = settings.xModelAuto !== false && !up.hold[upHold(line, from)];
      let cur = from;
      if (p.auto && free) {
        const effs = [...new Set(upUses(settings, line, from).map((f) => XLSRoute.xPick(settings, f)[line].effort))];
        try {
          await Promise.all(effs.map((e) => tryModel(settings, line, p.auto, e)));
          if ((await upSwap(line, from, p.auto)).length) { up.log.unshift({ line, from, to: p.auto, at: Date.now(), old: p.old, price: p.autoPrice }); cur = p.auto; }
        } catch (e) { console.warn('[XLS] 新模型没试通', p.auto, e.message); }
      }
      // 只提示正在用的那几家；用户说过不换的版本不再提
      const inUse = picks.some(([, s]) => s.via === line && s[line].model === from);
      const to = p.ask || (free ? '' : p.auto);
      if (to && inUse && !up.no[line + '|' + to]) ask.push({ line, from: cur, to, old: p.old, price: p.ask ? p.askPrice : p.autoPrice });
    }
    up.ask = ask;
    up.log = up.log.slice(0, 10);
    if (Object.keys(got).length || !lines.length) up.at = now;
    await upSave(up);
    return up;
  });
}
// 用户在设置页点的：take 换上（涨价的）、skip 不换这个版本、back 换回原来的、pin 在下拉框里自己选了模型
const upAct = ({ act, line, from, to }) => upTurn(async () => {
  const up = await upLoad(), k = line + '|' + to;
  const { settings = {} } = await chrome.storage.local.get('settings');
  if (!upLine(line)) throw new Error('bad');
  if (act === 'take') {
    const effs = [...new Set(upUses(settings, line, from).map((f) => XLSRoute.xPick(settings, f)[line].effort))];
    if (!settings.keysOff) await Promise.all(effs.map((e) => tryModel(settings, line, to, e)));
    await upSwap(line, from, to);
    const a = up.ask.find((x) => x.line === line && x.to === to);
    up.log.unshift({ line, from, to, at: Date.now(), old: a?.old || null, price: a?.price || null });
    delete up.hold[upHold(line, to)];
  } else if (act === 'skip') up.no[k] = 1;
  else if (act === 'back') { await upSwap(line, to, from); up.no[k] = 1; up.hold[upHold(line, from)] = 1; up.log = up.log.filter((x) => !(x.line === line && x.from === from && x.to === to)); }
  else if (act === 'pin') { // 明明有新版却选了旧的：当成想固定用它，不自动换；选了最新的就取消固定
    const { modelLists = {} } = await chrome.storage.local.get('modelLists');
    if (newer(from, (modelLists[line]?.list || []).map((m) => m.id)).length) up.hold[upHold(line, from)] = 1; else delete up.hold[upHold(line, from)];
  }
  if (act !== 'pin') up.ask = up.ask.filter((x) => !(x.line === line && (x.to === to || x.from === from)));
  await upSave(up);
  return up;
});

// ---------------- X 帖子的记录（x-memo.js）：多少天没打开就自动清理，默认 90 天 ----------------
const memoDays = async () => (await chrome.storage.local.get('settings')).settings?.xMemoDays ?? memo.MEMO_DAYS;
// 后台每次醒来最多清一次。「不保存」由设置页当场清空，这里不管（免得选错了一下全没了）
memoDays().then((d) => (d > 0 ? memo.prune(d) : 0)).catch(() => {});
const memoOn = async (sender) => { const d = sender?.tab?.incognito ? 0 : await memoDays(); return d > 0 ? d : 0; }; // 无痕窗口里不存也不取

// 导入文章（cs/xarticle.js）：文章里的网络图片由后台取，网页自己取会被别的网站拦。不带登录信息，只收图片
async function artImage({ url }) {
  if (!/^https?:\/\//i.test(url)) throw new Error(T('不是图片地址', 'Not an image address'));
  let r;
  try { r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30000) }); } catch { throw new Error(T('连不上', 'Couldn’t connect')); }
  if (!r.ok) throw new Error(T(`取不到（${r.status}）`, `Couldn’t load it (${r.status})`));
  let type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (+r.headers.get('content-length') > 30e6) { r.body?.cancel().catch(() => {}); throw new Error(T('图太大', 'Too big')); }
  const a = new Uint8Array(await r.arrayBuffer());
  if (a.length > 30e6) throw new Error(T('图太大', 'Too big'));
  if (!type.startsWith('image/')) { // 有的图床不写类型：看开头几个字节
    const h = String.fromCharCode(...a.subarray(0, 12));
    type = h.startsWith('\x89PNG') ? 'image/png' : h.startsWith('\xff\xd8') ? 'image/jpeg' : h.startsWith('GIF8') ? 'image/gif' : /^RIFF.{4}WEBP/s.test(h) ? 'image/webp' : '';
    if (!type) throw new Error(T('取回来的不是图片', 'That’s not an image'));
  }
  let s = '';
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
  return { type, b64: btoa(s) };
}

const handlers = {
  'x.memoGet': async ({ key }, sender) => { const d = await memoOn(sender); return d ? memo.get(key, d) : null; },
  'x.memoPut': async ({ key, rec }, sender) => { const d = await memoOn(sender); return d ? memo.put(key, rec, d) : null; },
  'x.memoKeys': async (_, sender) => { const d = await memoOn(sender); return d ? memo.askedKeys(d) : []; },
  'x.askedList': async (_, sender) => { const d = await memoOn(sender); return { on: d > 0, list: d ? await memo.list(d) : [] }; },
  'x.askedCopy': async ({ keys, rec }, sender) => { if (rec) return askedText([rec]); const d = await memoOn(sender); return askedText(d ? await memo.pick(keys, d) : []); },
  'x.memoDel': ({ key }) => memo.del(key),
  'x.memoBack': async ({ rec }, sender) => { if (await memoOn(sender)) await memo.back(rec); },
  'x.memoStat': async () => memo.stat(await memoDays()),
  'x.memoClear': async () => { await memo.clear(); await chrome.storage.local.set({ xMemoCleared: Date.now() }); }, // 已经打开的 X 页面看到这个，把手里的也丢掉
  'models.check': ({ force }) => modelCheck(!!force),
  'models.act': (msg) => upAct(msg),
  'x.translate': (msg) => xTranslate(msg),
  'x.edit': (msg) => xEdit(msg),
  'x.short': (msg) => xShort(msg),
  'x.askEdit': (msg) => xAskEdit(msg),
  'x.askNext': (msg) => xAskNext(msg),
  'x.ctxWarm': (msg) => xCtxWarm(msg),
  'x.copy': (msg) => xCopy(msg),
  'x.media': (msg) => xMedia(msg),
  'x.save': (msg) => xSave(msg),
  'x.gif': (msg) => xGif(msg).then(null, (e) => ({ err: e.message, http: !!e.http })),
  'x.gifPart': ({ id, i }) => offscreen({ type: 'gif.part', id, i }),
  'x.artImage': (msg) => artImage(msg),
  'x.done': (msg) => dlTurn(() => markDone(msg.marks)),
  'cache.get': ({ key }) => getTrack(key),
  'cache.putCue': ({ key, info, kind, cue }) => upsert(key, info, (rec) => {
    const arr = rec[kind] || (rec[kind] = []);
    const i = arr.findIndex((c) => c.id === cue.id);
    if (i >= 0) arr[i] = cue; else arr.push(cue);
    arr.sort((a, b) => a.s - b.s);
  }),
  'cache.setCovered': ({ key, info, covered }) => upsert(key, info, (rec) => { rec.covered = mergeRanges([...(rec.covered || []), ...covered]); }),
  'cache.list': () => tx('readonly', async (s, set) => {
    const all = await reqP(s.getAll());
    set(all.map((r) => ({
      key: r.key, title: r.title, url: r.url, lang: r.lang, provider: r.provider, live: r.live,
      updatedAt: r.updatedAt, nSrc: (r.src || []).length, nTgt: (r.tgt || []).length,
      coveredSec: Math.round((r.covered || []).reduce((a, [x, y]) => a + (y - x), 0)),
    })).sort((a, b) => b.updatedAt - a.updatedAt));
  }),
  'cache.all': () => tx('readonly', async (s, set) => set(await reqP(s.getAll()))), // 全部导出成一个文件（设置页）
  'cache.delete': ({ key }) => tx('readwrite', (s) => { s.delete(key); }),
  'cache.clear': () => tx('readwrite', (s) => { s.clear(); }),
  'usage.add': ({ provider, sec }) => addUsage(provider, sec),
  'la.process': (msg) => laProcess(msg),
  'vision.hardsub': (msg) => hardSubs(msg),
  'dub.label': (msg) => dubLabel(msg),
  'dub.tts': (msg) => dubTts(msg),
  'cc.translate': (msg) => ccTranslate(msg),
  'tl.order': (msg) => tlOrder(msg),
  // 「本机免费」：离屏页面开好没有、正在下什么、提前下一种语言
  'local.ensure': async () => { await ensureOffscreen(); return { ok: true }; },
  'local.status': async () => (localBusy ? offscreen({ type: 'local.status' }) : { st: null }),
  'local.get': ({ lang }) => local({ type: 'local.get', lang }),
  'live.tl': async ({ text, langName, context = [], src = '' }) => {
    const settings = await useSettings();
    const r = await translateSents([{ t: text }], langName, context, settings, src);
    return { text: r.tr[0] || '', via: r.via, cid: r.cid, switched: r.switched, why: r.why };
  },
  'page.state': (msg) => pageState(msg),
  'page.toggle': (msg) => pageToggle(msg),
  'page.tabAudio': async ({ tabId }) => (await tabToggle({ id: tabId })) || {},
  // 设置页测「其他模型」：真的问一句，地址、Key、模型三样都对才算通
  'compat.test': async ({ settings }) => {
    const cfg = compatCfg(settings), body = { model: cfg.model, messages: [{ role: 'user', content: '回复一个字：好' }] };
    try { await compatPost(cfg, { ...cfg.extra, ...body }); } catch (e) { if (e.status !== 400 && e.status !== 422) throw e; await compatPost(cfg, body); }
    return { ok: true };
  },
  'keys.import': async () => ({ n: (await importLocalKeys()) || 0 }), // 打开小窗时：备份文件里新加的 Key 马上生效
  'tier.status': (msg) => tierStatus(msg),
  'tier.check': (msg) => tierCheck(msg),
  'tier.mark': ({ tier, cid, msg, status }) => markBad(tier, cid, msg, status),
  'tier.good': ({ tier, cid }) => markGood(tier, cid),
  'cache.putCues': ({ key, info, cues, covered }) => upsert(key, info, (rec) => {
    for (const { kind, cue } of cues) {
      const arr = rec[kind] || (rec[kind] = []);
      const i = arr.findIndex((c) => c.id === cue.id);
      if (i >= 0) arr[i] = cue; else arr.push(cue);
    }
    rec.src.sort((a, b) => a.s - b.s); rec.tgt.sort((a, b) => a.s - b.s);
    if (covered) rec.covered = mergeRanges([...(rec.covered || []), ...covered]);
  }),
  'dnr.arm': ({ provider, url }, sender) => arm(sender.tab.id, provider, url),
  'dnr.disarm': ({ id }) => disarm(id),
  // 离屏页面转来的 PCM 块：交给订阅它的那个页面（页面已经没了就退订）
  'tabaudio.fwd': ({ msg }) => {
    const port = tabPorts.get(msg.subId);
    if (port) port.postMessage(msg);
    else hasOffscreen().then((h) => h && offscreen({ type: 'cap.unsub', subId: msg.subId })).catch(() => {});
  },
  // YouTube：这个视频自带哪些字幕（播放器的数据只在网页自己的环境里读得到）
  'page.captions': async (_, sender) => {
    if (!sender.tab) return null;
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] },
      world: 'MAIN',
      func: () => {
        try {
          // B 站：页面数据里的 CC 字幕列表（ai-zh 这种是 AI 自动生成的）；分 P 时只认当前这一 P
          if (/(^|\.)bilibili\.com$/.test(location.hostname)) {
            const st = window.__INITIAL_STATE__, vd = st?.videoData;
            const bv = (location.pathname.match(/\/video\/(BV\w+)/) || [])[1];
            const p = Number(new URLSearchParams(location.search).get('p') || 1);
            if (!vd || !bv || vd.bvid !== bv || Number(st.p || 1) !== p) return null;
            return { id: bv + ':' + p, langs: (vd.subtitle?.list || []).map((x) => (/^ai-/.test(x.lan) ? x.lan.slice(3) + ':auto' : x.lan)) };
          }
          const r = document.querySelector('#movie_player')?.getPlayerResponse?.();
          const t = r?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
          const at = r?.captions?.playerCaptionsTracklistRenderer?.audioTracks?.[0];
          return { id: r?.videoDetails?.videoId || '', live: !!r?.videoDetails?.isLive, langs: t.map((x) => x.languageCode + (x.kind === 'asr' ? ':auto' : '')),
            def: at && at.defaultCaptionTrackIndex != null && t[at.defaultCaptionTrackIndex] ? t[at.defaultCaptionTrackIndex].languageCode + (t[at.defaultCaptionTrackIndex].kind === 'asr' ? ':auto' : '') : null };
        } catch (e) { return null; }
      },
    });
    return (r && r.result) || null;
  },
  // 取视频自带字幕的内容（YouTube / B 站）：在网页自己的环境里用网页的登录状态去取
  // YouTube 取字幕要带播放器的令牌（pot）：用播放器自己取过的字幕地址（没取过就临时打开一下字幕，让它去取），换成要的语言再取一次
  // 返回 {cues: [{s, e, t, ws: [[词, 开始秒]] | null}]} 或 {error}
  'page.ccData': async ({ lang }, sender) => {
    if (!sender.tab) return null;
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] },
      world: 'MAIN',
      args: [lang],
      func: async (lang) => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        try {
          const auto = /:auto$/.test(lang), lc = lang.replace(/:auto$/, '');
          if (/(^|\.)bilibili\.com$/.test(location.hostname)) {
            const st = window.__INITIAL_STATE__, vd = st?.videoData;
            const p = Number(st?.p || 1);
            const cid = vd?.pages?.[p - 1]?.cid || vd?.cid;
            if (!vd || !cid) return { error: '读不到 B 站视频信息' };
            const j = await (await fetch(`https://api.bilibili.com/x/player/wbi/v2?bvid=${vd.bvid}&cid=${cid}`, { credentials: 'include' })).json();
            const subs = j?.data?.subtitle?.subtitles || [];
            const sub = subs.find((x) => x.lan === (auto ? 'ai-' + lc : lc)) || subs.find((x) => x.lan.replace(/^ai-/, '') === lc);
            let url = sub?.subtitle_url;
            if (!url) return { error: 'B 站没给字幕地址（AI 字幕可能要登录）' };
            if (url.startsWith('//')) url = 'https:' + url;
            const b = await (await fetch(url)).json();
            return { cues: (b.body || []).map((x) => ({ s: x.from, e: x.to, t: x.content, ws: null })) };
          }
          const pl = document.querySelector('#movie_player');
          const pr = pl?.getPlayerResponse?.();
          const vid = pr?.videoDetails?.videoId;
          if (!vid) return { error: '读不到 YouTube 播放器' };
          const tracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
          const tr = tracks.find((x) => x.languageCode === lc && (x.kind === 'asr') === auto);
          if (!tr) return { error: '没有这条字幕：' + lang };
          const pick = () => [...(window.__xlsTT || []), ...performance.getEntriesByType('resource').map((e) => e.name)].reverse()
            .find((n) => n.includes('/api/timedtext') && n.includes('pot=') && new URL(n, location.href).searchParams.get('v') === vid);
          let u = pick();
          if (!u) {
            // 播放器还没取过字幕：临时打开这条字幕让它去取，取到后恢复原样
            const was = pl.getOption?.('captions', 'track');
            const wasOn = !!(was && was.languageCode);
            try { pl.loadModule('captions'); pl.setOption('captions', 'track', { languageCode: lc, ...(auto ? { kind: 'asr' } : {}) }); } catch (e) {}
            for (let i = 0; i < 24 && !(u = pick()); i++) await sleep(250);
            try { if (wasOn) pl.setOption('captions', 'track', was); else pl.unloadModule('captions'); } catch (e) {}
          }
          if (!u) return { error: 'YouTube 没让取字幕' };
          const url = new URL(u, location.href), own = new URL(tr.baseUrl, location.href);
          for (const k of ['lang', 'kind', 'name', 'tlang']) url.searchParams.delete(k);
          for (const k of ['lang', 'kind', 'name']) if (own.searchParams.has(k)) url.searchParams.set(k, own.searchParams.get(k));
          url.searchParams.set('fmt', 'json3');
          const txt = await (await fetch(url, { credentials: 'include' })).text();
          if (!txt) return { error: 'YouTube 返回了空字幕' };
          const j = JSON.parse(txt);
          const cues = [];
          for (const ev of j.events || []) {
            if (!ev.segs) continue;
            const s = (ev.tStartMs || 0) / 1000, e = s + (ev.dDurationMs || 0) / 1000;
            const t = ev.segs.map((x) => x.utf8 || '').join('');
            if (!t.trim()) continue;
            const ws = auto ? ev.segs.filter((x) => (x.utf8 || '').trim()).map((x) => [x.utf8.trim(), s + (x.tOffsetMs || 0) / 1000]) : null;
            cues.push({ s, e, t, ws });
          }
          return { cues };
        } catch (e) { return { error: String(e && e.message || e) }; }
      },
    });
    return (r && r.result) || { error: '取字幕失败' };
  },
  // 一个标签页同时只翻一个视频：通知这个标签页里的所有 frame，除了发起的那个都停下
  'session.claim': ({ frame }, sender) => {
    if (sender.tab) chrome.tabs.sendMessage(sender.tab.id, { type: 'session.yield', keep: frame }).catch(() => {});
  },
};

// 整页取声音的订阅走长连接：页面刷新、iframe 被移走时连接自动断开，这边跟着退订
const tabPorts = new Map(); // subId → port
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'xls-tabaudio' || !port.sender.tab) return;
  const tabId = port.sender.tab.id, frameId = port.sender.frameId;
  let subId = null;
  port.onMessage.addListener(async (m) => {
    try {
      if (m.type === 'sub') {
        subId = m.subId;
        tabPorts.set(subId, port);
        const r = (await hasOffscreen()) ? await offscreen({ type: 'cap.sub', tabId, frameId, subId, rate: m.rate }) : { ok: false };
        port.postMessage({ type: r && r.ok ? 'ok' : 'fail' });
      } else if (m.type === 'active' && subId) {
        if (await hasOffscreen()) await offscreen({ type: 'cap.active', subId, on: !!m.on });
      } else if (m.type === 'dub' && subId) {
        offscreen({ type: 'cap.dub', tabId, b64: m.b64, rate: m.rate }).catch(() => {});
      } else if (m.type === 'duck' && subId) {
        if (await hasOffscreen()) await offscreen({ type: 'cap.duck', tabId, on: !!m.on });
      }
    } catch (e) { try { port.postMessage({ type: 'fail', error: e.message }); } catch {} }
  });
  port.onDisconnect.addListener(() => {
    if (!subId) return;
    tabPorts.delete(subId);
    hasOffscreen().then((h) => h && offscreen({ type: 'cap.unsub', subId })).catch(() => {});
  });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const h = handlers[msg && msg.type];
  if (!h) return false;
  XLSI18N.ready // 先知道界面语言，返回的提示、报错才是对的语言
    .then(() => h(msg, sender))
    .then((r) => sendResponse(r === undefined ? { ok: true } : r))
    .catch((e) => sendResponse({ error: e.message || String(e) }));
  return true;
});

// ---------------- 整页取声音（tabCapture） ----------------
// 只有用户点了工具栏图标（或按快捷键）以后，Chrome 才允许取这个标签页的声音。
// 取到的声音在离屏页面里处理：照常放给用户听，同时转成 PCM 块给页面里的字幕。
const OFFSCREEN = 'offscreen/offscreen.html';
async function hasOffscreen() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL(OFFSCREEN)] });
  return ctx.length > 0;
}
let creating = null;
async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  creating = creating || chrome.offscreen.createDocument({ url: OFFSCREEN, reasons: ['USER_MEDIA', 'WORKERS'], justification: '取标签页的声音做实时字幕；不填 Key 时在本机听写、翻译' }).finally(() => { creating = null; });
  await creating;
}
async function offscreen(msg) {
  const r = await chrome.runtime.sendMessage({ target: 'offscreen', ...msg });
  if (r && r.error) throw new Error(r.error);
  return r;
}
const inFrames = (tabId, func, frameIds, args = []) => chrome.scripting.executeScript({ target: frameIds ? { tabId, frameIds } : { tabId, allFrames: true }, func, args })
  .catch(() => []);

async function tabToggle(tab) {
  if (!tab || tab.id == null) return;
  const tabId = tab.id;
  // 各 frame 的情况：有没有在翻译、最大的视频多大
  const probes = (await inFrames(tabId, () => globalThis.XLS?.tabAudio?.probe() || null)).filter((r) => r.result);
  if (probes.some((r) => r.result.active)) {
    // 正在翻译：停下，并放掉整页取声音
    await inFrames(tabId, () => globalThis.XLS?.tabAudio?.end());
    if (await hasOffscreen()) await offscreen({ type: 'cap.stop', tabId }).catch(() => {});
    return;
  }
  const best = probes.sort((a, b) => b.result.score - a.result.score)[0];
  if (!best || !best.result.score) {
    await chrome.action.openPopup?.().catch(() => {}); // 用快捷键时：弹出小窗，里面写着没找到视频
    return { noVideo: true };
  }
  try {
    await ensureOffscreen();
    const has = (await offscreen({ type: 'cap.has', tabId })).has;
    if (!has) {
      const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
      await offscreen({ type: 'cap.start', tabId, streamId });
    }
  } catch (e) {
    const text = T('整页取声音失败：', 'Couldn’t capture the tab’s audio: ') + (e.message || e);
    await inFrames(tabId, (t) => globalThis.XLS?.tabAudio?.notice(t), [best.frameId], [text]);
    return;
  }
  const [r] = await inFrames(tabId, () => globalThis.XLS?.tabAudio?.begin(), [best.frameId]);
  // 交给页面失败（播放器刚好被换掉之类）：马上放掉整页取声音
  if (!r || !r.result) await offscreen({ type: 'cap.stop', tabId }).catch(() => {});
}

// ---- 点工具栏图标弹出的小窗（popup/）----
// 这个标签页能不能翻：ready = 页面里有插件脚本（没有就是浏览器自带页面，或装插件前就开着、要刷新）
async function pageState({ tabId }) {
  const fr = (await inFrames(tabId, () => globalThis.XLS?.tabAudio?.probe() || null)).filter((r) => r.result);
  return { ready: fr.length > 0, video: fr.some((r) => r.result.score > 0), active: fr.some((r) => r.result.active) };
}
// 和点视频上的「译」一样：开始或停止
async function pageToggle({ tabId }) {
  const fr = (await inFrames(tabId, () => globalThis.XLS?.tabAudio?.probe() || null)).filter((r) => r.result);
  if (fr.some((r) => r.result.active)) { tabToggle({ id: tabId }).catch(() => {}); return { on: false }; } // 收尾要一两秒，不让小窗干等
  const best = fr.sort((a, b) => b.result.score - a.result.score)[0];
  if (!best?.result.score) return { noVideo: true };
  await inFrames(tabId, () => { globalThis.XLS?.tabAudio?.start(); }, [best.frameId]);
  return { on: true };
}
globalThis.__xlsTabToggle = tabToggle; // 自动测试用（测试里没法点工具栏图标）
chrome.commands.onCommand.addListener((cmd, tab) => { if (cmd === 'toggle-tab-audio') tabToggle(tab); });
chrome.tabs.onRemoved.addListener(async (tabId) => { if (await hasOffscreen()) offscreen({ type: 'cap.stop', tabId }).catch(() => {}); });
