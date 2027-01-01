const XLS = globalThis.XLS;
const $ = (s) => document.querySelector(s);

// 每分钟估算单价（美元）。千问按 ¥0.06/分钟、7.1 汇率折算
const RATE = {
  'gemini-free': () => 0,
  // 旧版本把免费层也记在 gemini 下：那时没有付费 Key 一栏，勾了免费层就当免费
  gemini: (s, u) => (s.geminiFreeTier && !s.keys.geminiPaid && !u['gemini-free'] ? 0 : 0.0368),
  openai: () => 0.034 + 0.017,
  qwen: () => 0.06 / 7.1,
  // 第 3 档实时听写（译文另走文字翻译，算在下面的 token 里）
  'gemini-asr-free': () => 0,
  'gemini-asr': () => 0.0064,
  'qwen-asr': () => 0.02 / 7.1,
  'openai-asr': () => 0.017,
};

async function load() {
  const s = await XLS.loadSettings();
  $('#key-gemini').value = s.keys.gemini;
  $('#key-openai').value = s.keys.openai;
  $('#key-qwen').value = s.keys.qwen;
  $('#geminiFreeTier').checked = !!s.geminiFreeTier;
  $('#localFree').checked = localWas = s.localFree !== false;
  $('#keysOff').checked = s.keysOff === true;
  paintOff();
  paintLocal();
  $('#key-geminiPaid').value = s.keys.geminiPaid || '';
  tiersState = structuredClone(s.tiers || XLSRoute.DEFAULT_TIERS());
  $('#liveUse').value = s.liveUse === 'voice' ? 'voice' : 'listen';
  $('#qwen-region').value = s.qwen.region;
  $('#qwen-workspace').value = s.qwen.workspaceId;
  $('#targetLang').innerHTML = XLS.LANGS.map((l) => `<option value="${l.id}">${l.name}</option>`).join('');
  $('#targetLang').value = s.targetLang;
  $('#uiLang').value = XLSI18N.setting;
  $('#fontSize').value = s.fontSize;
  $('#bottomOffset').value = s.bottomOffset;
  $('#bottomOffsetLow').value = s.bottomOffsetLow;
  $('#replayLead').value = s.replayLead;
  $('#liveTgtWait').value = s.liveTgtWait ?? 0;
  $('#subtitleMode').value = s.subtitleMode || 'both';
  $('#audioSource').value = s.audioSource || 'auto';
  $('#lookahead').checked = s.lookahead !== false;
  $('#hardSubCheck').checked = s.hardSubCheck !== false;
  $('#laTranslateModel').value = s.laTranslateModel || 'gemini-3.5-flash-lite';
  $('#ownSubs').value = s.ownSubs || 'all';
  $('#key-claude').value = s.keys.claude || '';
  $('#tlQwenModel').value = s.tlQwenModel || 'qwen3.8-flash';
  $('#geminiCreditUsd').value = s.geminiCreditUsd ?? 8;
  $('#openaiCredit').checked = s.openaiCredit !== false;
  $('#xPostTools').checked = s.xPostTools !== false;
  $('#xWhy').checked = s.xWhy !== false;
  $('#xAskWeb').checked = s.xAskWeb !== false;
  $('#xAskNext').checked = s.xAskNext !== false;
  $('#xMemoDays').value = memoWas = String(s.xMemoDays ?? 90);
  $('#xDlAsk').checked = s.xDlAsk !== false;
  $('#xModelAuto').checked = s.xModelAuto !== false;
  $('#key-cpa').value = s.keys.cpa || '';
  $('#cpaBase').value = s.cpaBase || '';
  for (const f of Object.keys(XLSRoute.X_FEATS)) xSel[f] = XLSRoute.xPick(s, f);
  xOwnTl = s.xTranslateX === true;
  paintCpa(!!s.keys.cpa || Object.values(xSel).some((x) => x.via === 'cpa'));
  $('#xEditTool').checked = s.xEditTool !== false;
  $('#xArticle').checked = s.xArticle !== false;
  $('#xEditSkill').checked = s.xEditSkill !== false;
  $('#xEditTo').value = s.xEditTo ?? 'en';
  $('#xEditShort').checked = !!s.xEditShort;
  $('#tlGeminiKey').value = s.tlGeminiKey || '';
  $('#tlBase').value = s.tlCompat.base || '';
  $('#tlModel').value = s.tlCompat.model || '';
  $('#tlKey').value = s.tlCompat.key || '';
  paintPreset();
  paidBox();
  renderXRoutes();
  refreshModels(false);
  renderTiers();
  probeState();
  keyDots();
  preview();
  return s;
}
// 「关闭所有 Key」开着：只剩本机免费的，那个开关显示成开、不能关；原来开没开（localWas）留着，恢复时还给它
let localWas = true;
$('#localFree').addEventListener('change', (e) => { localWas = e.target.checked; });
function paintOff() {
  const off = $('#keysOff').checked;
  document.body.classList.toggle('keys-off', off);
  $('#localFree').checked = off || localWas;
  $('#localFree').disabled = off;
  $('#offNote').hidden = !off;
}
$('#keysOff').addEventListener('change', () => { paintOff(); renderXRoutes(); });
function paidBox() { $('#paidBox').style.display = $('#geminiFreeTier').checked ? '' : 'none'; }

// ---- 翻译模型：四档，每档省钱自动换 / 固定用一个 ----
let tiersState = null;
const TIER_NO = { text: '①', replay: '②', live: '③', voice: '④' };
async function renderTiers() {
  if (!tiersState) return;
  const s = collect(await XLS.loadSettings());
  const st = await XLS.bg('tier.status', { settings: s }).catch(() => null);
  if (!st) return;
  $('#tiers').innerHTML = Object.entries(XLSRoute.TIERS).map(([t, meta]) => {
    const ts = st.tiers[t], cfg = tiersState[t], shut = s.keysOff, fixed = !shut && cfg.mode === 'fixed', now = ts.cands.find((c) => c.id === ts.order[0] && c.hasKey);
    const rows = ts.cands.map((c) => {
      const input = fixed
        ? `<input type="radio" name="pick-${t}" value="${c.id}"${cfg.pick === c.id ? ' checked' : ''}${c.hasKey ? '' : ' disabled'}>`
        : `<input type="checkbox" value="${c.id}"${c.off ? '' : ' checked'}${c.hasKey && !shut ? '' : ' disabled'}>`;
      const using = c.hasKey && ts.order[0] === c.id && !c.bad;
      const pill = !c.hasKey && c.id === 'local' ? T('<span class="pill">已关</span>', '<span class="pill">Off</span>') : c.shut ? T('<span class="pill">已关</span>', '<span class="pill">Off</span>') : !c.hasKey ? T('<span class="pill">没填 Key</span>', '<span class="pill">No key</span>')
        : c.bad ? T(`<span class="pill bad">用不了</span>`, `<span class="pill bad">Not working</span>`)
        : fixed ? (cfg.pick === c.id ? T('<span class="pill ok">固定用它</span>', '<span class="pill ok">Always used</span>') : '')
        : c.off ? T('<span class="pill">不用</span>', '<span class="pill">Skipped</span>')
        : using ? T('<span class="pill ok">现在用它</span>', '<span class="pill ok">In use</span>')
        : c.at > 0 ? T(`<span class="pill">第 ${c.at + 1} 个</span>`, `<span class="pill">No. ${c.at + 1}</span>`) : '';
      const why = c.bad ? T(`<span class="why" title="${esc(c.badMsg)}">${esc(c.bad)}${c.badMsg ? '：' + esc(c.badMsg.slice(0, 80)) : ''}</span>`, `<span class="why" title="${esc(c.badMsg)}">${esc(c.bad)}${c.badMsg ? ': ' + esc(c.badMsg.slice(0, 80)) : ''}</span>`) : '';
      return `<label class="cand${c.hasKey ? '' : ' nokey'}${using ? ' using' : ''}">${input}<div><b>${esc(c.name)}</b><span class="p">${esc(c.price)}</span>${why}</div>${pill}</label>`;
    }).join('');
    return `<div class="tier" data-tier="${t}"><div class="tier-hd"><div class="info"><div class="lbl">${TIER_NO[t]} ${esc(meta.name)}</div><div class="desc">${esc(meta.desc)}</div></div>` +
      `<select class="tmode"${shut ? ' disabled' : ''}><option value="auto"${cfg.mode === 'fixed' ? '' : ' selected'}>${T('自动换', 'Automatic')}</option><option value="fixed"${cfg.mode === 'fixed' ? ' selected' : ''}>${T('固定用一个', 'Always use one')}</option></select></div><details class="clist"${tierOpen.has(t) ? ' open' : ''}><summary>${now ? T('现在用 ', 'Using ') + esc(now.name) : T('还没有能用的', 'Nothing available yet')}<small>${T(`看全部 ${ts.cands.length} 个`, `See all ${ts.cands.length}`)}</small></summary><div class="cands">${rows}</div></details></div>`;
  }).join('');
}
// 展开过的那几档，重画时还是展开的
const tierOpen = new Set();
$('#tiers').addEventListener('toggle', (e) => { const t = e.target.closest('.tier')?.dataset.tier; if (t) tierOpen[e.target.open ? 'add' : 'delete'](t); }, true);
// 在页面上改了某一档（先改 tiersState，再由 main 上的 change 自动保存）
$('#tiers').addEventListener('change', async (e) => {
  const box = e.target.closest('.tier');
  if (!box) return;
  const t = box.dataset.tier, cfg = tiersState[t];
  if (e.target.classList.contains('tmode')) {
    cfg.mode = e.target.value;
    if (cfg.mode === 'fixed') tierOpen.add(t);
    if (cfg.mode === 'fixed' && !cfg.pick) {
      // 改成固定：默认固定成现在正在用的那个
      const first = box.querySelector('.cand.using input') || box.querySelector('.cand:not(.nokey) input');
      cfg.pick = first ? first.value : '';
    }
  } else if (e.target.type === 'radio') cfg.pick = e.target.value;
  else if (e.target.type === 'checkbox') {
    const off = new Set(cfg.off || []);
    if (e.target.checked) off.delete(e.target.value); else off.add(e.target.value);
    cfg.off = [...off];
  }
  setTimeout(renderTiers, 50);
});
// 各把 Key 能不能用：后台每半天自动试一次；点「重新检查」马上试（也会清掉充值前记下的"欠费"）
const CRED_NAMES = { 'gemini-free': T('Gemini 免费层 Key', 'Gemini free tier key'), 'gemini-paid': T('Gemini 付费 Key', 'Gemini paid key'), 'gemini-tl': T('Gemini 付费 Key（文字翻译）', 'Gemini paid key (text translation)'), openai: 'OpenAI', qwen: T('千问', 'Qwen'), claude: 'Claude', compat: T('其他模型', 'Other model') };
async function probeState() {
  const { probeAt } = await chrome.storage.local.get('probeAt').catch(() => ({}));
  if (probeAt) $('#probeState').textContent = T(`上次检查：${new Date(probeAt).toLocaleString()}。后台每半天试一次，欠费的、Key 不对的先跳过。`, `Last checked: ${new Date(probeAt).toLocaleString()}. Tested in the background twice a day; keys that are wrong or out of balance get skipped.`);
}
$('#probeNow').addEventListener('click', async () => {
  const btn = $('#probeNow'), box = $('#probeRes');
  btn.disabled = true; btn.textContent = T('检查中…', 'Checking…');
  try {
    const r = await XLS.bg('tier.check', { force: true, settings: collect(await XLS.loadSettings()) });
    const seen = new Set();
    const lines = Object.entries(r.results || {}).filter(([c, x]) => x && !seen.has(c) && seen.add(c)).map(([c, x]) =>
      T(`<b>${esc(CRED_NAMES[c] || c)}</b>：${x.ok ? '能用' : esc(XLSRoute.WHY[x.kind] || '出错') + '（' + esc(String(x.msg).slice(0, 90)) + '）'}`, `<b>${esc(CRED_NAMES[c] || c)}</b>: ${x.ok ? 'works' : esc(XLSRoute.WHY[x.kind] || 'error') + ' (' + esc(String(x.msg).slice(0, 90)) + ')'}`));
    box.hidden = false;
    box.querySelector('.desc').innerHTML = lines.length ? lines.join('<br>') : r.skipped ? T('Key 都关着，没有检查。', 'All keys are off, so nothing was checked.') : T('还没填 Key。', 'No keys yet.');
  } catch (e) {
    box.hidden = false; box.querySelector('.desc').textContent = T('检查失败：', 'Check failed: ') + e.message;
  } finally { btn.disabled = false; btn.textContent = T('重新检查', 'Check again'); probeState(); renderTiers(); }
});

function collect(prev) {
  return {
    ...prev,
    provider: prev.provider || 'gemini',
    keys: { gemini: $('#key-gemini').value.trim(), geminiPaid: $('#key-geminiPaid').value.trim(), openai: $('#key-openai').value.trim(), qwen: $('#key-qwen').value.trim(), claude: $('#key-claude').value.trim(), cpa: $('#key-cpa').value.trim() },
    cpaBase: $('#cpaBase').value.trim().replace(/\/+$/, ''),
    geminiFreeTier: $('#geminiFreeTier').checked,
    localFree: localWas,
    keysOff: $('#keysOff').checked,
    routeMode: 'auto',
    tiers: tiersState ? structuredClone(tiersState) : prev.tiers,
    liveUse: $('#liveUse').value,
    qwen: { region: $('#qwen-region').value, workspaceId: $('#qwen-workspace').value.trim() },
    targetLang: $('#targetLang').value,
    fontSize: Number($('#fontSize').value) || 20,
    bottomOffset: Number($('#bottomOffset').value) || 0,
    bottomOffsetLow: Number($('#bottomOffsetLow').value) || 0,
    replayLead: Number($('#replayLead').value) || 0,
    liveTgtWait: Math.min(10, Math.max(0, Number($('#liveTgtWait').value) || 0)),
    subtitleMode: $('#subtitleMode').value,
    audioSource: $('#audioSource').value,
    lookahead: $('#lookahead').checked,
    hardSubCheck: $('#hardSubCheck').checked,
    laTranslateModel: $('#laTranslateModel').value,
    ownSubs: $('#ownSubs').value,
    tlChannel: 'auto',
    tlQwenModel: $('#tlQwenModel').value.trim() || 'qwen3.8-flash',
    geminiCreditUsd: Math.max(0, Number($('#geminiCreditUsd').value) || 0),
    openaiCredit: $('#openaiCredit').checked,
    xPostTools: $('#xPostTools').checked,
    xWhy: $('#xWhy').checked,
    xAskWeb: $('#xAskWeb').checked,
    xAskNext: $('#xAskNext').checked,
    xMemoDays: Number($('#xMemoDays').value),
    xDlAsk: $('#xDlAsk').checked,
    xModelAuto: $('#xModelAuto').checked,
    ...xRouteSettings(),
    xEditTool: $('#xEditTool').checked,
    xArticle: $('#xArticle').checked,
    xEditSkill: $('#xEditSkill').checked,
    xEditTo: $('#xEditTo').value,
    xEditShort: $('#xEditShort').checked,
    tlGeminiKey: $('#tlGeminiKey').value.trim(),
    tlCompat: { base: $('#tlBase').value.trim().replace(/\/+$/, ''), model: $('#tlModel').value.trim(), key: $('#tlKey').value.trim() },
  };
}

// 设置页开着时，小窗或 AI 写的 Key 文件也会改设置：马上重读，不然下次自动保存会用页面上的旧内容把它盖掉
const ME = Math.random().toString(36).slice(2); // 这个设置页的标记，认得出哪次是自己存的
let saveNo = 0;
chrome.storage.onChanged.addListener(async (ch, area) => {
  if (area !== 'local' || !ch.settings || String(ch.settingsBy?.newValue || '').startsWith(ME)) return;
  const el = document.activeElement, typing = saveTimer && el?.matches('input:not([type="checkbox"])') ? el.value : null;
  await load();
  if (typing !== null) el.value = typing; // 正在打的字留着，稍后照常存
  renderStatus();
});
async function save() {
  saveTimer = 0;
  const prev = await XLS.loadSettings();
  const next = collect(prev);
  await chrome.storage.local.set({ settings: next, settingsBy: `${ME}:${++saveNo}` });
  if (keySig(prev) !== keySig(next)) autoBackup(next);
  const el = $('#saved');
  el.textContent = T('已保存', 'Saved'); el.className = 'ok';
  clearTimeout(save.t);
  save.t = setTimeout(() => { el.textContent = T('改动自动保存', 'Changes save automatically'); el.className = ''; }, 1800);
  renderUsage();
  renderStatus();
}

// ---- Key 备份文件（extension/keys.local.json）：后台在插件装上/重新加载时从它填回空着的 Key（sw.js importLocalKeys）----
// 选过的文件句柄记在设置页自己的 IndexedDB 里，之后改 Key 时（已授权）直接写回，不再弹窗
function kv(key, val) {
  return new Promise((res, rej) => {
    const r = indexedDB.open('xls-options', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const st = r.result.transaction('kv', val === undefined ? 'readonly' : 'readwrite').objectStore('kv');
      const q = val === undefined ? st.get(key) : st.put(val, key);
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    };
  });
}
const backupOf = (s) => ({
  _说明: T('实时双语字幕的 Key 备份。放在插件的 extension 文件夹里，插件重装或重新加载时自动填回空着的 Key。不要发给别人、不要提交到 git。', 'Key backup for Live Bilingual Subtitles. Keep it in the extension folder: missing keys are filled in again when the extension is reinstalled or reloaded. Do not share it or commit it to git.'),
  savedAt: new Date().toISOString(),
  geminiFreeTier: !!s.geminiFreeTier,
  keys: { ...s.keys },
  qwen: { region: s.qwen.region, workspaceId: s.qwen.workspaceId },
  tlGeminiKey: s.tlGeminiKey || '',
  tlCompat: { ...s.tlCompat },
});
// 只比 Key 相关的内容；字段顺序固定（设置读回来时顺序会变）
const keySig = (s) => {
  const { _说明, savedAt, ...b } = backupOf(s);
  const sort = (v) => (v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v ?? '');
  return JSON.stringify(sort(b));
};
async function writeBackup(h, s) {
  const w = await h.createWritable();
  await w.write(JSON.stringify(backupOf(s), null, 2) + '\n');
  await w.close();
  await chrome.storage.local.set({ backupAt: Date.now(), backupStale: false });
}
async function autoBackup(s) {
  try {
    const h = await kv('backupHandle');
    if (h && (await h.queryPermission({ mode: 'readwrite' })) === 'granted') { await writeBackup(h, s); return backupState(); }
  } catch {}
  await chrome.storage.local.set({ backupStale: true });
  backupState();
}
async function backupState() {
  const { backupAt, backupStale } = await chrome.storage.local.get(['backupAt', 'backupStale']);
  const el = $('#backup-state');
  if (backupStale) { el.className = 'warn-text'; el.textContent = T(' Key 改过了，备份文件还没更新：点「保存到备份文件」。', ' Your keys changed but the backup file is out of date: click “Save to backup file”.'); }
  else if (backupAt) { el.className = ''; el.textContent = T(' 上次保存：', ' Last saved: ') + new Date(backupAt).toLocaleString(); }
  else el.textContent = '';
}
async function saveBackup() {
  const out = $('#res-backup');
  out.className = 'res'; out.textContent = '';
  try {
    const s = await XLS.loadSettings();
    let h = await kv('backupHandle').catch(() => null);
    if (h && (await h.requestPermission({ mode: 'readwrite' })) !== 'granted') h = null;
    if (!h) {
      h = await showSaveFilePicker({ suggestedName: 'keys.local.json', types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }] });
      await kv('backupHandle', h);
    }
    await writeBackup(h, s);
    out.className = 'res ok'; out.textContent = T(`✓ 已保存到 ${h.name}。要放在插件的 extension 文件夹里，重装后才能自动填回`, `✓ Saved to ${h.name}. Keep it in the extension folder so your keys come back after a reinstall`);
  } catch (e) {
    if (e.name === 'AbortError') return;
    out.className = 'res bad'; out.textContent = T('✗ 没保存：', '✗ Not saved: ') + e.message;
  }
  backupState();
}
async function importBackup(file) {
  const out = $('#res-backup');
  try {
    const j = JSON.parse(await file.text());
    if (!j || typeof j.keys !== 'object') throw new Error(T('这不是 Key 备份文件', 'This is not a key backup file'));
    const prev = await XLS.loadSettings();
    const s = { ...prev, keys: { ...prev.keys } };
    let n = 0;
    for (const [k, v] of Object.entries(j.keys)) if (k in XLS.DEFAULTS.keys && typeof v === 'string' && v.trim()) { s.keys[k] = v.trim(); n++; }
    if (typeof j.geminiFreeTier === 'boolean') s.geminiFreeTier = j.geminiFreeTier;
    if (j.qwen?.region) s.qwen = { ...s.qwen, region: j.qwen.region, workspaceId: j.qwen.workspaceId || '' };
    if (j.tlGeminiKey) s.tlGeminiKey = j.tlGeminiKey;
    if (j.tlCompat?.key) s.tlCompat = { ...s.tlCompat, ...j.tlCompat };
    await chrome.storage.local.set({ settings: s, backupStale: false });
    await load(); renderUsage(); renderStatus();
    out.className = 'res ok'; out.textContent = T(`✓ 导入了 ${n} 个 Key（文件里空着的没动）`, `✓ Imported ${n} key${n === 1 ? '' : 's'} (empty ones in the file were ignored)`);
  } catch (e) {
    out.className = 'res bad'; out.textContent = T('✗ 导入失败：', '✗ Import failed: ') + e.message;
  }
}
$('#backupSave').addEventListener('click', saveBackup);
$('#backupLoad').addEventListener('click', () => $('#backupFile').click());
$('#backupFile').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importBackup(f); });

// ---- 测试 Key：用各家的普通 HTTP 接口查一下模型，能查到就说明 Key 可用 ----
async function testKey(p) {
  const out = $('#res-' + p);
  out.className = 'res'; out.textContent = T('测试中…', 'Testing…');
  const key = p === 'tlgemini' ? ($('#tlGeminiKey').value.trim() || $('#key-gemini').value.trim()) : p === 'compat' ? $('#tlKey').value.trim() : $('#key-' + p).value.trim();
  if (!key) { out.className = 'res bad'; out.textContent = T('先填 Key', 'Enter a key first'); return; }
  try {
    let r;
    if (p === 'tlgemini') {
      const m = $('#laTranslateModel').value;
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}?key=` + encodeURIComponent(key));
    } else if (p === 'compat') {
      if (!$('#tlModel').value.trim()) await compatModels(); // 先把模型列表取来
      if (!$('#tlModel').value.trim()) { out.className = 'res bad'; out.textContent = T('再选一个模型', 'Now pick a model'); $('#tlModel').focus(); return; }
      await XLS.bg('compat.test', { settings: collect(await XLS.loadSettings()) });
      out.className = 'res ok'; out.textContent = T('✓ 能用，', '✓ Works, ') + $('#tlModel').value.trim() + T(' 回话了', ' replied'); $('#dot-compat').classList.remove('bad'); keyDots(); return;
    } else if (p === 'claude') {
      r = await fetch('https://api.anthropic.com/v1/models/' + XLS.DEFAULTS.tlClaudeModel, { headers: { 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' } });
    } else if (p === 'cpa') {
      r = await fetch(cpaBase() + '/models', { headers: { Authorization: 'Bearer ' + key } });
      if (r.ok) {
        const n = ((await r.json()).data || []).filter((x) => XLSRoute.cpaTextModel(x.id)).length;
        out.className = 'res ok'; out.textContent = T(`✓ 连上了，能写字的模型 ${n} 个`, `✓ Connected, ${n} text models available`); $('#dot-cpa')?.classList.remove('bad'); keyDots(); refreshModels(true); return;
      }
    } else if (p === 'gemini' || p === 'geminiPaid') {
      r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-4-live-translate?key=' + encodeURIComponent(key));
    } else if (p === 'openai') {
      r = await fetch('https://api.openai.com/v1/models/gpt-realtime-translate', { headers: { Authorization: 'Bearer ' + key } });
    } else {
      const intl = $('#qwen-region').value === 'ap-southeast-1';
      r = await fetch(`https://${intl ? 'dashscope-intl' : 'dashscope'}.aliyuncs.com/compatible-mode/v1/models`, { headers: { Authorization: 'Bearer ' + key } });
    }
    if (r.ok) { out.className = 'res ok'; out.textContent = T('✓ Key 可用', '✓ This key works'); $('#dot-' + p)?.classList.remove('bad'); keyDots(); return; }
    const body = await r.text();
    let msg = body;
    try { const j = JSON.parse(body); msg = j.error?.message || j.message || body; } catch {}
    out.className = 'res bad'; out.textContent = `✗ ${r.status} ${String(msg).slice(0, 160)}`;
    $('#dot-' + p)?.classList.add('bad');
  } catch (e) {
    out.className = 'res bad'; out.textContent = p === 'compat' ? '✗ ' + e.message.replace(/^(翻译接口(网络错误)?：|Translation API( network error)?: )/, '') : T('✗ 网络错误：', '✗ Network error: ') + e.message;
  }
}

// ---- 不填 Key 也能用：语言包 ----
async function paintLocal() {
  const sel = $('#localLang'), was = sel.value || 'en';
  const names = TINY.LANGS.filter((l) => l !== 'zh-Hant').map((l) => [l, XLSRoute.langName(l === 'zh-Hans' ? 'zh' : l)]);
  const top = ['en', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'zh-Hans']; // 常见的放前面
  names.sort((a, b) => ((top.indexOf(a[0]) + 1) || 99) - ((top.indexOf(b[0]) + 1) || 99) || a[1].localeCompare(b[1]));
  sel.innerHTML = names.map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join('');
  sel.value = was;
  const store = await caches.open(TINY.CACHE), have = new Set((await store.keys()).map((r) => r.url));
  const got = Object.entries(TINY.PACKS).filter(([f]) => have.has(TINY.key(f)));
  const mb = Math.round(Object.entries({ ...TINY.BASE, ...TINY.PACKS }).reduce((n, [f, m]) => n + (have.has(TINY.key(f)) ? m.size : 0), 0) / 1e6);
  $('#localHave').textContent = got.length ? T(`已下载：${got.map(([, m]) => m.langs.filter((l) => l !== 'zh-Hant').map((l) => XLSRoute.langName(l)).join('、')).join('、')}，共 ${mb} MB。`, ` Downloaded: ${got.map(([, m]) => m.langs.filter((l) => l !== 'zh-Hant').map((l) => XLSRoute.langName(l)).join(', ')).join(', ')} (${mb} MB).`) : '';
  $('#localClear').hidden = !have.size;
}
// 听写包由后台下；Chrome 的翻译包在这里下（Chrome 要求用户点过才给下）
$('#localGet').addEventListener('click', async () => {
  const lang = $('#localLang').value, box = $('#res-local'), btn = $('#localGet');
  btn.disabled = true; box.className = 'res'; box.textContent = T('下载中…', 'Downloading…');
  const src = XLSRoute.trCode(lang), l = XLS.LANGS.find((x) => x.id === $('#targetLang').value), tgt = XLSRoute.LANG_CODE[l.name];
  const tl = (async () => {
    if (src === tgt) return '';
    if (typeof Translator === 'undefined') return XLSRoute.localErr('NOTL');
    const o = { sourceLanguage: src, targetLanguage: tgt };
    if (await Translator.availability(o).catch(() => 'unavailable') === 'unavailable') return XLSRoute.localErr('TLLANG:' + src);
    return Translator.create(o).then((t) => { t.destroy(); return ''; }, () => XLSRoute.localErr('TLDL'));
  })();
  try {
    await XLS.bgLocal('local.get', { lang }, (m) => { box.textContent = m; });
    box.textContent = T('听写包好了，正在下 Chrome 的翻译包…', 'Speech pack ready. Downloading Chrome’s translation pack…');
    const bad = await tl;
    box.className = 'res ' + (bad ? 'bad' : 'ok');
    box.textContent = bad ? T('听写能用；翻译不行：', 'Transcription works; translation doesn’t: ') + bad : T('下好了，断网也能用', 'Ready. It works offline too');
  } catch (e) { box.className = 'res bad'; box.textContent = e.message; } finally { btn.disabled = false; paintLocal(); }
});
$('#localClear').addEventListener('click', async () => {
  await caches.delete(TINY.CACHE);
  $('#res-local').className = 'res ok'; $('#res-local').textContent = T('删掉了，下次用时会再下', 'Deleted. They’ll be downloaded again when needed');
  paintLocal();
});

// ---- 用量 ----
async function renderUsage() {
  const s = await XLS.loadSettings();
  const month = new Date().toISOString().slice(0, 7);
  const { usage = {} } = await chrome.storage.local.get('usage');
  const u = usage[month] || {};
  const NAMES = { 'gemini-free': T('Gemini 4 Live Translate（免费层）', 'Gemini 4 Live Translate (free tier)'), gemini: 'Gemini 4 Live Translate' + (s.keys.geminiPaid || !s.geminiFreeTier ? T('（付费）', ' (paid)') : ''), qwen: XLS.PROVIDERS.qwen.name, openai: XLS.PROVIDERS.openai.name };
  Object.assign(NAMES, { 'gemini-asr-free': T('Gemini Transcribe Live 1（免费层）', 'Gemini Transcribe Live 1 (free tier)'), 'gemini-asr': T('Gemini Transcribe Live 1（付费）', 'Gemini Transcribe Live 1 (paid)'), 'qwen-asr': T('千问实时听写', 'Qwen live transcription'), 'openai-asr': 'OpenAI gpt-live-transcribe' });
  const rows = ['gemini-asr-free', 'qwen-asr', 'gemini-asr', 'openai-asr', 'gemini-free', 'qwen', 'gemini', 'openai'].filter((p) => !/free|asr/.test(p) || u[p]).map((p) => {
    const min = (u[p] || 0) / 60;
    const usd = min * RATE[p](s, u);
    return T(`<tr><td>${NAMES[p]}</td><td>${min.toFixed(1)} 分钟</td><td>${usd === 0 && p.startsWith('gemini') && RATE[p](s, u) === 0 ? '免费层 $0' : '$' + usd.toFixed(2) + ' ≈ ¥' + (usd * 7.1).toFixed(2)}</td></tr>`, `<tr><td>${NAMES[p]}</td><td>${min.toFixed(1)} min</td><td>${usd === 0 && p.startsWith('gemini') && RATE[p](s, u) === 0 ? 'Free tier $0' : '$' + usd.toFixed(2)}</td></tr>`);
  });
  const la = (u['gemini-la'] || 0) / 60;
  rows.push(T(`<tr><td>提前翻译（Gemini 转写 + 翻译）</td><td>${la.toFixed(1)} 分钟</td><td>按 Google 账单（转写约每秒 25 个音频 token）</td></tr>`, `<tr><td>Translating ahead (Gemini transcription + translation)</td><td>${la.toFixed(1)} min</td><td>See your Google bill (about 25 audio tokens per second)</td></tr>`));
  const cc = (u.cc || 0) / 60;
  rows.push(T(`<tr><td>翻译自带字幕（只翻文字）</td><td>${cc.toFixed(1)} 分钟视频</td><td>按文字翻译接口的账单（很少）</td></tr>`, `<tr><td>Translating a video’s own subtitles (text only)</td><td>${cc.toFixed(1)} min of video</td><td>See your text translation bill (very little)</td></tr>`));
  // 「同」按字幕配音：千问 qwen3-tts-flash 每万字符 0.8 元（北京，中文一个字算 2 个字符）；Gemini 逐句听男女年龄（一批几句一次），几乎不花钱
  if (u['qwen-dub']) {
    const yuan = (u['qwen-dub-chars'] || 0) / 1e4 * 0.8;
    rows.push(T(`<tr><td>「同」按字幕配音（千问现成音色）</td><td>${(u['qwen-dub'] / 60).toFixed(1)} 分钟语音</td><td>约 ¥${yuan.toFixed(2)}</td></tr>`, `<tr><td>“Dub” read from subtitles (Qwen voices)</td><td>${(u['qwen-dub'] / 60).toFixed(1)} min of speech</td><td>About ¥${yuan.toFixed(2)}</td></tr>`));
  }
  // 文字翻译和 X 帖子：各家用了多少 token
  const TLN = { 'gemini-free': T('Gemini 免费层', 'Gemini free tier'), openai: 'OpenAI', 'openai-paid': T('OpenAI（排在后面时）', 'OpenAI (when used last)'), 'gemini-credit': T('Gemini 付费 Key', 'Gemini paid key'), claude: 'Claude', qwen: T('千问', 'Qwen'), compat: T('其他模型', 'Other model'), 'gemini-over': T('Gemini 付费 Key（超出每月数额）', 'Gemini paid key (over the monthly amount)'), ...Object.fromEntries(XLSRoute.X_LINES.map((l) => ['x-' + l.id, T('X 帖子 · ', 'X posts · ') + l.name])) };
  const tl = Object.keys(TLN).filter((id) => u['tl:' + id]).map((id) => `${TLN[id]} ${(u['tl:' + id] / 1000).toFixed(0)}k`);
  if (tl.length) rows.push(T(`<tr><td>翻文字、X 帖子（token）</td><td colspan="2">${tl.join('，')}</td></tr>`, `<tr><td>Text translation and X posts (tokens)</td><td colspan="2">${tl.join(', ')}</td></tr>`));
  $('#usage tbody').innerHTML = rows.join('');
}

// ---- 缓存 ----
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtDur = (s) => (s >= 3600 ? T(`${Math.floor(s / 3600)}时`, `${Math.floor(s / 3600)}h `) : '') + T(`${Math.floor((s % 3600) / 60)}分${Math.round(s % 60)}秒`, `${Math.floor((s % 3600) / 60)}m ${Math.round(s % 60)}s`);
const srtTime = (t) => {
  const ms = Math.max(0, Math.round(t * 1000));
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
function toSrt(entries) {
  return entries.map((e, i) => `${i + 1}\n${srtTime(e.s)} --> ${srtTime(e.e)}\n${e.text}\n`).join('\n');
}
// 双语：每条原文配上时间重叠最多的那条译文
function bilingual(rec) {
  const src = [...(rec.src || [])].sort((a, b) => a.s - b.s);
  const tgt = [...(rec.tgt || [])].sort((a, b) => a.s - b.s);
  const used = new Set();
  const out = src.map((c) => {
    let best = null, bestOv = 0;
    tgt.forEach((t, i) => {
      if (used.has(i)) return;
      const ov = Math.min(c.e, t.e) - Math.max(c.s, t.s);
      if (ov > bestOv) { bestOv = ov; best = i; }
    });
    if (best != null) used.add(best);
    return { s: c.s, e: c.e, text: c.t + (best != null ? '\n' + tgt[best].t : '') };
  });
  tgt.forEach((t, i) => { if (!used.has(i)) out.push({ s: t.s, e: t.e, text: t.t }); });
  return out.sort((a, b) => a.s - b.s);
}
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// 已保存的字幕：平时收起，只显示一行总数；点开才列出来，先列 20 条，可以筛选、再多显示
let cacheAll = null, cacheShow = 20;
// ---- 帖子的记录（分析、问答、译文）----
let memoWas = '30', memoN = 0;
async function memoSummary() {
  const r = await XLS.bg('x.memoStat').catch(() => null);
  memoN = r?.n || 0;
  const size = r?.bytes >= 1048576 ? (r.bytes / 1048576).toFixed(1) + ' MB' : Math.ceil((r?.bytes || 0) / 1024) + ' KB';
  $('#memoSum').textContent = !r ? T('没读到', 'Couldn’t read them') : memoN ? T(`${memoN} 条帖子，其中 ${r.asked} 条问过，共 ${size}`, `${memoN} post${memoN === 1 ? '' : 's'}, ${r.asked} with questions, ${size}`) : T('还没有', 'None yet');
  $('#memoClear').disabled = !memoN;
}
$('#memoClear').addEventListener('click', async () => {
  if (!confirm(T('清空全部帖子记录？以前的分析、问答和译文都会删掉，找不回来。', 'Delete all saved posts? Their explanations, questions and translations will be gone for good.'))) return;
  await XLS.bg('x.memoClear');
  memoSummary();
});
// 选「不保存」：已经存的一起删，先问一句；不同意就变回原来的（这个监听比自动保存先跑到）
$('#xMemoDays').addEventListener('change', async (e) => {
  const el = e.target, off = el.value === '0';
  if (off && memoN && !confirm(T('以后不再保存，已经存的帖子记录也会删掉。确定吗？', 'Stop saving, and delete the posts already saved?'))) { el.value = memoWas; return; }
  memoWas = el.value;
  if (off) await XLS.bg('x.memoClear');
  setTimeout(memoSummary, 400); // 等新的天数存好
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) memoSummary(); });
async function cacheSummary() {
  const list = await XLS.bg('cache.list');
  cacheAll = Array.isArray(list) ? list : [];
  const sec = cacheAll.reduce((a, r) => a + (r.coveredSec || 0), 0);
  $('#cacheSum').textContent = cacheAll.length ? T(`${cacheAll.length} 个视频，共 ${fmtDur(sec)}`, `${cacheAll.length} video${cacheAll.length === 1 ? '' : 's'}, ${fmtDur(sec)} in total`) : T('还没有', 'none yet');
  if ($('#panel-data').classList.contains('active')) renderCache();
}
function renderCache() {
  const tb = $('#cache tbody');
  const q = $('#cacheFilter').value.trim().toLowerCase();
  const list = (cacheAll || []).filter((r) => !q || `${r.title} ${r.url} ${r.key}`.toLowerCase().includes(q));
  if (!list.length) { tb.innerHTML = T(`<tr><td colspan="6" class="empty">${cacheAll && cacheAll.length ? '没有符合的' : '还没有保存的字幕'}</td></tr>`, `<tr><td colspan="6" class="empty">${cacheAll && cacheAll.length ? 'Nothing matches' : 'No saved subtitles yet'}</td></tr>`); $('#cacheMore').innerHTML = ''; return; }
  tb.innerHTML = list.slice(0, cacheShow).map((r) => `
    <tr data-key="${esc(r.key)}">
      <td class="t"><a href="${esc(r.url)}" target="_blank">${esc(r.title || r.key)}</a><small>${esc(r.key)} · ${esc(XLS.PROVIDERS[r.provider]?.name || r.provider || '')}${r.live ? T(' · 直播', ' · live') : ''}</small></td>
      <td>${esc(XLS.LANGS.find((l) => l.id === r.lang)?.name || r.lang)}</td>
      <td>${fmtDur(r.coveredSec)}</td>
      <td>${r.nSrc} / ${r.nTgt}</td>
      <td>${new Date(r.updatedAt).toLocaleString()}</td>
      <td class="ops"><button class="small" data-op="bi">${T('双语 SRT', 'Bilingual SRT')}</button><button class="small" data-op="tgt">${T('译文 SRT', 'Translation SRT')}</button><button class="small danger" data-op="del">${T('删除', 'Delete')}</button></td>
    </tr>`).join('');
  $('#cacheMore').innerHTML = list.length > cacheShow ? T(`还有 ${list.length - cacheShow} 条 <button class="small" id="more">再显示 50 条</button>`, `${list.length - cacheShow} more <button class="small" id="more">Show 50 more</button>`) : '';
}
$('#cacheFilter').addEventListener('input', () => { cacheShow = 20; renderCache(); });
$('#cacheMore').addEventListener('click', (e) => { if (e.target.id === 'more') { cacheShow += 50; renderCache(); } });
$('#export-all').addEventListener('click', async () => {
  const all = await XLS.bg('cache.all');
  download(T(`实时双语字幕-全部-${new Date().toISOString().slice(0, 10)}.json`, `live-bilingual-subtitles-all-${new Date().toISOString().slice(0, 10)}.json`), JSON.stringify({ app: 'x-live-subtitle', exportedAt: new Date().toISOString(), tracks: all }, null, 1));
});

$('#cache').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-op]');
  if (!b) return;
  const key = b.closest('tr').dataset.key;
  if (b.dataset.op === 'del') {
    if (!confirm(T('删除这条视频的字幕缓存？', 'Delete the saved subtitles of this video?'))) return;
    await XLS.bg('cache.delete', { key });
    return cacheSummary();
  }
  const rec = await XLS.bg('cache.get', { key });
  const base = (rec.title || rec.videoKey || 'subtitle').replace(/[\\/:*?"<>|\n]/g, ' ').slice(0, 60).trim();
  if (b.dataset.op === 'bi') download(`${base}.bilingual.srt`, toSrt(bilingual(rec)));
  else download(`${base}.${rec.lang}.srt`, toSrt((rec.tgt || []).map((c) => ({ s: c.s, e: c.e, text: c.t }))));
});

$('#clear-all').addEventListener('click', async () => {
  if (!confirm(T('清空全部字幕缓存？清空后再看这些视频要重新调用 API。', 'Delete all saved subtitles? Watching these videos again will use your API keys again.'))) return;
  await XLS.bg('cache.clear');
  cacheSummary();
});
document.querySelectorAll('button[data-test]').forEach((b) => b.addEventListener('click', () => testKey(b.dataset.test)));
$('#geminiFreeTier').addEventListener('change', paidBox);
// Key、和顺序有关的设置改了：四档的顺序跟着变
['#openaiCredit', '#key-gemini', '#key-geminiPaid', '#key-openai', '#key-qwen', '#key-claude', '#tlGeminiKey', '#geminiCreditUsd', '#tlBase', '#tlKey', '#tlModel', '#geminiFreeTier', '#localFree', '#keysOff', '#liveUse'].forEach((id) => $(id).addEventListener('change', () => setTimeout(renderTiers, 50)));

// ---- 改了就自动保存（停手半秒后存）----
let saveTimer = 0;
const autosave = (e) => {
  if (e.target.closest('#panel-data') || e.target.id === 'backupFile') return; // 筛选框、导入文件框不是设置
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, e.type === 'change' ? 0 : 500);
};
document.querySelector('main').addEventListener('input', autosave);
document.querySelector('main').addEventListener('change', autosave);
// 界面语言：存好以后 i18n.js 发现语言变了，页面自己重新载入（ui/en.js）
$('#uiLang').addEventListener('change', async (e) => { clearTimeout(saveTimer); saveTimer = 0; const s = collect(await XLS.loadSettings()); await chrome.storage.local.set({ settings: { ...s, uiLang: e.target.value }, settingsBy: `${ME}:${++saveNo}` }); });
document.querySelectorAll('input[id^="key-"]').forEach((el) => el.addEventListener('input', () => { $('#dot-' + el.id.slice(4))?.classList.remove('bad'); keyDots(); }));
['#fontSize', '#bottomOffset', '#subtitleMode', '#targetLang'].forEach((id) => { $(id).addEventListener('input', preview); $(id).addEventListener('change', preview); });


// ---- X 帖子「翻」「问」「改」：哪家 → 模型 → 推理强度 ----
// 模型列表按 Key 实时取（Claude 的 /v1/models 会说明每个模型支持哪几档强度），存在 modelLists 里，6 小时内不重取。只取用到的那几家
let xOwnTl = false; // 「翻」选了「X 自带翻译」；xSel.xTranslate.via 还是原来选的那家，换回来还在
const xSel = {}; // { xEdit: { via, claude: { model, effort }, openai: {…}, … }, … }
const cpaBase = () => $('#cpaBase').value.trim().replace(/\/+$/, '') || XLSRoute.CPA_BASE;
const lineName = (id) => XLSRoute.X_LINES.find((l) => l.id === id).name;
// 「本机 CPA」要自己另装程序，平时不显示；Key 文件里填了 cpa 才出来
function paintCpa(show) {
  $('#cpaRow').hidden = !show;
  document.querySelectorAll('.xvia').forEach((el) => { el.innerHTML = XLSRoute.X_LINES.filter((l) => show || l.id !== 'cpa').map((l) => `<option value="${l.id}">${l.name}</option>`).join('') + (el.dataset.feat === 'xTranslate' ? `<option value="x">${T('X 自带翻译', 'X’s own')}</option>` : ''); });
}
const EFFORT_NAMES = { none: T('不想，最快', 'None, fastest'), low: T('短', 'Short'), medium: T('中等', 'Medium'), high: T('长', 'Long'), xhigh: T('很长', 'Very long'), max: T('最长', 'Longest') };
let modelLists = {};
async function fetchClaudeModels(key) {
  const out = [];
  let after = '';
  for (let i = 0; i < 5; i++) {
    const r = await fetch('https://api.anthropic.com/v1/models?limit=100' + (after ? '&after_id=' + encodeURIComponent(after) : ''), { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' } });
    if (!r.ok) throw new Error('Claude ' + r.status);
    const j = await r.json();
    for (const m of j.data || []) {
      const e = m.capabilities?.effort;
      out.push({ id: m.id, name: m.display_name || m.id, efforts: e?.supported ? ['low', 'medium', 'high', 'xhigh', 'max'].filter((x) => e[x]?.supported) : [], image: m.capabilities?.image_input?.supported !== false });
    }
    if (!j.has_more || !j.last_id) break;
    after = j.last_id;
  }
  return out;
}
async function fetchCpaModels(key) {
  const r = await fetch(cpaBase() + '/models', { headers: { Authorization: 'Bearer ' + key } });
  if (!r.ok) throw new Error(T('本机 CPA ', 'Local CPA ') + r.status);
  return ((await r.json()).data || []).map((m) => m.id).filter(XLSRoute.cpaTextModel).sort()
    .map((id) => ({ id, name: id, efforts: XLSRoute.cpaEfforts(id), group: /^grok/.test(id) ? T('Grok（SuperGrok 订阅）', 'Grok (SuperGrok subscription)') : T('GPT（ChatGPT / Codex 订阅）', 'GPT (ChatGPT / Codex subscription)') }));
}
async function getModels(url, headers, line) {
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(String(r.status));
  const j = await r.json();
  return (j.data || (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => ({ id: m.name.replace(/^models\//, '') })))
    .map((m) => m.id).filter((id) => XLSRoute.textModel(line, id)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((id) => ({ id, name: id, efforts: XLSRoute.lineEfforts(line, id) }));
}
const compatBase = () => $('#tlBase').value.trim().replace(/\/+$/, '');
const FETCH_MODELS = {
  claude: fetchClaudeModels, cpa: fetchCpaModels,
  openai: (key) => getModels('https://api.openai.com/v1/models', { Authorization: 'Bearer ' + key }, 'openai'),
  gemini: (key) => getModels('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { 'X-Goog-Api-Key': key }, 'gemini'),
  qwen: (key) => getModels(`https://${$('#qwen-region').value === 'ap-southeast-1' ? 'dashscope-intl' : 'dashscope'}.aliyuncs.com/compatible-mode/v1/models`, { Authorization: 'Bearer ' + key }, 'qwen'),
  compat: (key) => { if (!/^https:\/\//.test(compatBase())) throw new Error(T('地址要用 https://', 'the address must start with https://')); return getModels(compatBase() + '/models', { Authorization: 'Bearer ' + key }, 'compat'); },
};
async function refreshModels(force) {
  ({ modelLists = {} } = await chrome.storage.local.get('modelLists'));
  renderXRoutes();
  const msg = [], now = Date.now(), s = XLSRoute.live(collect(await XLS.loadSettings())); // Key 都关着就不去取
  const used = [...new Set(Object.keys(XLSRoute.X_FEATS).map((f) => xSel[f]?.via).filter(Boolean))];
  await Promise.all(used.map(async (id) => {
    const key = XLSRoute.xKey(s, id);
    if (!key) return;
    if (!force && modelLists[id]?.list?.length && now - modelLists[id].at < 6 * 3600e3) return;
    try { modelLists[id] = { at: now, list: await FETCH_MODELS[id](key) }; }
    catch (e) { msg.push(T(`${lineName(id)} 的模型没取到（${e.message.includes('fetch') ? '连不上' : e.message}）`, `Couldn’t get the ${lineName(id)} models (${e.message.includes('fetch') ? 'can’t connect' : e.message})`)); }
  }));
  await chrome.storage.local.set({ modelLists });
  $('#xModelsMsg').textContent = msg.length ? ' ' + msg.join(T('；', '; ')) : force ? T(' 已刷新', ' Refreshed') : '';
  renderXRoutes();
}
// 「其他模型」：选一家就填好地址；填了 Key 就把它有哪些模型列出来
$('#tlPreset').innerHTML = XLSRoute.PRESETS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('') + T('<option value="">自己填地址</option>', '<option value="">Enter an address</option>');
function paintPreset() {
  const p = XLSRoute.presetOf($('#tlBase').value) || (!$('#tlBase').value && !$('#tlKey').value ? XLSRoute.PRESETS[0] : null);
  $('#tlPreset').value = presetNow = p ? p.id : '';
  $('#tlBase').hidden = !!p;
  $('#tlKeyUrl').hidden = !p;
  if (p) $('#tlKeyUrl').href = p.keyUrl;
}
const kept = {}; // 这次打开期间各家填过的 Key 和模型：选错了再切回来还在
let presetNow = '';
$('#tlPreset').addEventListener('change', (e) => {
  if ($('#tlKey').value) kept[presetNow] = { base: $('#tlBase').value, key: $('#tlKey').value, model: $('#tlModel').value };
  const old = kept[e.target.value];
  presetNow = e.target.value;
  const p = XLSRoute.PRESETS.find((x) => x.id === e.target.value);
  $('#tlBase').value = p ? p.base : old?.base || ''; $('#tlModel').value = old?.model || (p ? p.model : ''); $('#tlModels').innerHTML = '';
  $('#tlKey').value = old?.key || ''; // 换了一家，原来那把 Key 不能发给新的地址
  $('#res-compat').textContent = ''; $('#dot-compat').classList.remove('bad');
  $('#tlBase').hidden = !!p; $('#tlKeyUrl').hidden = !p;
  if (p) $('#tlKeyUrl').href = p.keyUrl;
  delete modelLists.compat;
  chrome.storage.local.set({ modelLists });
  for (const f of Object.keys(XLSRoute.X_FEATS)) if (xSel[f]) xSel[f].compat.model = '';
  keyDots();
});
// 填 Key 时还没选过哪家（默认显示第一家）：把它的地址和模型补上
$('#tlKey').addEventListener('input', () => {
  const p = XLSRoute.PRESETS.find((x) => x.id === $('#tlPreset').value);
  if (p && !$('#tlBase').value) { $('#tlBase').value = p.base; if (!$('#tlModel').value) $('#tlModel').value = p.model; }
  $('#dot-compat').classList.remove('bad'); keyDots();
});
async function compatModels() {
  const key = $('#tlKey').value.trim();
  if (!key || !compatBase()) return;
  try {
    const list = await FETCH_MODELS.compat(key);
    modelLists.compat = { at: Date.now(), list };
    await chrome.storage.local.set({ modelLists });
    $('#tlModels').innerHTML = list.map((m) => `<option value="${esc(m.id)}"></option>`).join('');
    if (!$('#tlModel').value) { $('#res-compat').className = 'res'; $('#res-compat').textContent = T(`这一家有 ${list.length} 个模型，点模型名那一格选一个`, `${list.length} models available. Click the model name box to pick one`); }
  } catch (e) {} // 取不到就自己填
}
['#tlKey', '#tlBase'].forEach((id) => $(id).addEventListener('change', compatModels));
$('#tlModel').addEventListener('focus', () => { if (!$('#tlModels').children.length) compatModels(); });

function renderXRoutes() {
  const esc2 = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  for (const [f, def] of Object.entries(XLSRoute.X_FEATS)) {
    const sel = xSel[f];
    if (!sel) continue;
    const via = sel.via, cur = sel[via];
    $(`#${f}Via`).value = via;
    const list = [...(modelLists[via]?.list || [])];
    if (via === 'compat' && !cur.model) cur.model = $('#tlModel').value.trim();
    if (!cur.model) list.unshift({ id: '', name: T('先在「API Key」里选模型', 'Pick a model under “API keys” first'), efforts: [] });
    else if (!list.some((m) => m.id === cur.model)) list.unshift({ id: cur.model, name: cur.model, efforts: via === 'claude' ? ['low', 'medium', 'high'] : XLSRoute.lineEfforts(via, cur.model), group: T('当前选的', 'Current choice') });
    const groups = [...new Set(list.map((m) => m.group || ''))];
    $(`#${f}ModelSel`).innerHTML = groups.map((g) => {
      const opts = list.filter((m) => (m.group || '') === g).map((m) => T(`<option value="${esc2(m.id)}">${esc2(m.name)}${m.image === false && f === 'xAnalyze' ? ' · 看不了图' : ''}</option>`, `<option value="${esc2(m.id)}">${esc2(m.name)}${m.image === false && f === 'xAnalyze' ? ' · can’t see images' : ''}</option>`)).join('');
      return g ? `<optgroup label="${esc2(g)}">${opts}</optgroup>` : opts;
    }).join('');
    $(`#${f}ModelSel`).value = cur.model;
    const m = list.find((x) => x.id === cur.model);
    const effs = m?.efforts || [];
    if (effs.length && !effs.includes(cur.effort)) cur.effort = effs.includes(def[via][1]) ? def[via][1] : effs.includes('low') ? 'low' : effs[0];
    if (!effs.length) cur.effort = '';
    $(`#${f}EffortSel`).innerHTML = effs.length ? effs.map((e) => `<option value="${e}">${EFFORT_NAMES[e] || e}</option>`).join('') : T('<option value="">默认</option>', '<option value="">Default</option>');
    $(`#${f}EffortSel`).value = cur.effort;
    const ks = { keys: { gemini: $('#key-gemini').value.trim(), geminiPaid: $('#key-geminiPaid').value.trim(), openai: $('#key-openai').value.trim(), claude: $('#key-claude').value.trim(), qwen: $('#key-qwen').value.trim(), cpa: $('#key-cpa').value.trim() },
      tlCompat: { base: compatBase(), key: $('#tlKey').value.trim(), model: $('#tlModel').value.trim() }, [f + 'Via']: via };
    const next = XLSRoute.xOrder(ks, f)[0];
    $(`#${f}ModelNote`).textContent = XLSRoute.xKey(ks, via) ? '' : next ? T(`${lineName(via)} 还没填 Key，现在用的是${lineName(next)}`, `No key for ${lineName(via)} yet, using ${lineName(next)} for now`) : T(`${lineName(via)} 还没填 Key`, `No key for ${lineName(via)} yet`);
    if ($('#keysOff').checked) $(`#${f}ModelNote`).textContent = f === 'xTranslate' ? T('Key 都关着，现在用 X 和 Chrome 自带的翻译', 'All keys are off; using X’s and Chrome’s own translation') : T('Key 都关着，现在用不了', 'All keys are off, so this doesn’t work right now');
    // X 自带翻译：没有模型可选
    const own = f === 'xTranslate' && xOwnTl;
    for (const k of ['ModelSel', 'EffortSel']) $(`#${f}${k}`).disabled = own;
    if (own) {
      $(`#${f}Via`).value = 'x';
      $(`#${f}ModelSel`).innerHTML = T('<option value="">免费，不用 Key</option>', '<option value="">Free, no key needed</option>');
      $(`#${f}EffortSel`).innerHTML = '<option value="">—</option>';
      $(`#${f}ModelNote`).textContent = T('点「翻」，原文下面显示 X 的译文，X 没翻的，用 Chrome 自带的翻译补上，也免费。不会用到别的模型。', 'Click Translate to see X’s translation under the original. Posts X doesn’t translate use Chrome’s built-in translation, also free. No other model is used.');
    }
  }
}
function xRouteSettings() {
  const o = xSel.xTranslate ? { xTranslateX: xOwnTl } : {};
  for (const f of Object.keys(XLSRoute.X_FEATS)) {
    const sel = xSel[f];
    if (!sel) continue;
    o[f + 'Via'] = sel.via;
    // 「其他模型」和「API Key」页填的一样就存空，那边换了模型这边跟着换
    for (const l of XLSRoute.X_LINES) { o[f + l.suf + 'Model'] = l.id === 'compat' && sel.compat.model === $('#tlModel').value.trim() ? '' : sel[l.id].model; o[f + l.suf + 'Effort'] = sel[l.id].effort; }
  }
  return o;
}
document.querySelectorAll('.xvia').forEach((el) => el.addEventListener('change', () => { if (el.dataset.feat === 'xTranslate') xOwnTl = el.value === 'x'; if (el.value !== 'x') xSel[el.dataset.feat].via = el.value; renderXRoutes(); refreshModels(false); }));
document.querySelectorAll('.xmodel').forEach((el) => el.addEventListener('change', () => { const s = xSel[el.dataset.feat]; s[s.via].model = el.value; renderXRoutes(); if (s.via !== 'compat') XLS.bg('models.act', { act: 'pin', line: s.via, from: el.value }).catch(() => {}); }));
document.querySelectorAll('.xeffort').forEach((el) => el.addEventListener('change', () => { const s = xSel[el.dataset.feat]; s[s.via].effort = el.value; }));
$('#xModelsRefresh').addEventListener('click', () => { $('#xModelsMsg').textContent = T(' 刷新中…', ' Refreshing…'); refreshModels(true); checkUps(true); });
// ---- 模型出了新版：要问的（更贵、查不到价格）和换过的 ----
const upLib = import('../src/model-up.js');
const usd = (n) => '$' + String(+n.toFixed(2));
async function renderUps(err = '') {
  const { niceName } = await upLib, { modelUp = {} } = await chrome.storage.local.get('modelUp');
  const row = (kind, x, lbl, desc, btns) => `<div class="opt ${kind}" data-line="${esc(x.line)}" data-from="${esc(x.from)}" data-to="${esc(x.to)}"><div class="info"><div class="lbl">${esc(lbl)}</div><div class="desc">${esc(desc)}</div></div><div class="btns">${btns.map(([a, t]) => `<button type="button" class="ghost" data-act="${a}">${t}</button>`).join('')}</div></div>`;
  const cost = (x) => {
    if (!x.old || !x.price) return T('没查到价格', 'price unknown');
    const same = x.old.in === x.price.in && x.old.out === x.price.out;
    const p = (v) => T(`输入 ${usd(v.in)}、输出 ${usd(v.out)}`, `${usd(v.in)} in, ${usd(v.out)} out`);
    return same ? T(`价格一样：${p(x.price)}`, `same price: ${p(x.price)}`) : T(`${x.price.in > x.old.in || x.price.out > x.old.out ? '更贵' : '更便宜'}：${p(x.old)} → ${p(x.price)}`, `${x.price.in > x.old.in || x.price.out > x.old.out ? 'costs more' : 'cheaper'}: ${p(x.old)} → ${p(x.price)}`);
  };
  const unit = T('（每百万 token）', ' (per million tokens)');
  const asks = (modelUp.ask || []).map((x) => row('ask', x, T(`${lineName(x.line)}：有新版 ${niceName(x.to)}，要换吗？`, `${lineName(x.line)}: ${niceName(x.to)} is out. Switch to it?`), T(`现在用 ${niceName(x.from)}。`, `You’re on ${niceName(x.from)}; `) + cost(x) + (x.price && x.old ? unit : ''), [['take', T('换上', 'Switch')], ['skip', T('不换', 'Skip')]]));
  const logs = (modelUp.log || []).filter((x) => Date.now() - x.at < 30 * 864e5).slice(0, 5).map((x) => row('done', x, `${lineName(x.line)}：${niceName(x.from)} → ${niceName(x.to)}`.replace('：', T('：', ': ')), T(`${new Date(x.at).toLocaleDateString('zh-CN')} 换的，`, `Switched ${new Date(x.at).toLocaleDateString('en-US')}, `) + cost(x) + (x.price && x.old ? unit : ''), [['back', T('换回', 'Switch back')]]));
  $('#modelUps').innerHTML = asks.concat(logs).join('') + (err ? `<div class="opt"><div class="desc warn-text">${esc(err)}</div></div>` : '');
}
async function checkUps(force) {
  const r = await XLS.bg('models.check', { force }).catch((e) => ({ err: e.message }));
  renderUps(force && r?.err ? T('没查到新版：', 'Couldn’t check for new versions: ') + r.err : '');
}
$('#modelUps').addEventListener('click', async (e) => {
  const b = e.target.closest('button'), d = b?.closest('.opt')?.dataset;
  if (!d) return;
  b.disabled = true;
  let err = '';
  try { await XLS.bg('models.act', { act: b.dataset.act, line: d.line, from: d.from, to: d.to }); }
  catch (x) { err = T('没换成：', 'Couldn’t switch: ') + x.message; }
  renderUps(err);
});
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.modelUp) renderUps(); });
['#key-claude', '#key-cpa', '#cpaBase', '#key-openai', '#key-gemini', '#key-qwen'].forEach((id) => $(id).addEventListener('change', () => refreshModels(true)));
$('#tlModel').addEventListener('change', () => { for (const f of Object.keys(XLSRoute.X_FEATS)) xSel[f].compat.model = $('#tlModel').value.trim(); renderXRoutes(); });

// ---- 左边分类 ----
function showPanel(id) {
  id = { live: 'adv', text: 'adv', models: 'adv', home: 'keys', look: 'video', replay: 'video', xposts: 'x', usage: 'data', cache: 'data' }[id] || id; // 旧链接
  if (!document.getElementById('panel-' + id)) id = 'keys';
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === 'panel-' + id));
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.target === id));
  if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  if (id === 'data') renderCache();
  if (id === 'keys') renderStatus();
  if (id === 'adv') renderTiers();
  if (id === 'x') renderXRoutes();
  window.scrollTo({ top: 0 });
}
document.querySelectorAll('#nav button').forEach((b) => b.addEventListener('click', () => showPanel(b.dataset.target)));
window.addEventListener('hashchange', () => showPanel(location.hash.slice(1)));

// ---- 图标（线条图标，跟着文字颜色）----
const ICONS = {
  key: '<circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 8.7-8.7"/><path d="m16 7 3 3"/><path d="m18.5 4.5 2 2"/>',
  wave: '<path d="M2 12h2"/><path d="M6 8v8"/><path d="M10 4v16"/><path d="M14 7v10"/><path d="M18 10v4"/><path d="M22 12h-2"/>',
  type: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15h4"/><path d="M13 15h4"/><path d="M7 11h10"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  relay: '<path d="M4 7h11"/><path d="m12 4 3 3-3 3"/><path d="M20 17H9"/><path d="m12 14-3 3 3 3"/>',
  x: '<path d="M4 4l16 16"/><path d="M20 4 4 20"/>',
  chart: '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>',
  db: '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
};
document.querySelectorAll('i[data-icon]').forEach((i) => { i.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[i.dataset.icon] || ''}</svg>`; });

// ---- Key 旁边的小点：填了是绿的 ----
function keyDots() {
  for (const id of ['gemini', 'geminiPaid', 'qwen', 'openai', 'claude', 'cpa']) {
    const d = $('#dot-' + id);
    if (d && !d.classList.contains('bad')) d.classList.toggle('on', !!$('#key-' + id).value.trim());
  }
  const c = $('#dot-compat');
  if (!c.classList.contains('bad')) c.classList.toggle('on', !!($('#tlKey').value.trim() && $('#tlBase').value.trim() && $('#tlModel').value.trim()));
}

// ---- 字幕预览 ----
function preview() {
  const fs = Math.min(48, Math.max(12, Number($('#fontSize').value) || 20));
  const box = $('#pvSubs');
  // 预览框宽 640 时就是实际大小；框窄了按比例缩
  box.style.bottom = `calc(${Math.max(0, Number($('#bottomOffset').value) || 0) / 640 * 100}cqw)`;
  box.querySelector('.pv-tgt').style.fontSize = `calc(${fs / 640 * 100}cqw)`;
  box.querySelector('.pv-src').style.fontSize = `calc(${fs * 0.8 / 640 * 100}cqw)`;
  const mode = $('#subtitleMode').value;
  box.querySelector('.pv-src').style.display = mode === 'target' ? 'none' : '';
  box.querySelector('.pv-tgt').style.display = mode === 'source' ? 'none' : '';
  const l = XLS.LANGS.find((x) => x.id === $('#targetLang').value);
  const SAMPLE = { 'zh-Hans': '感谢大家今晚到场。', 'zh-Hant': '感謝大家今晚到場。', ja: '今夜はお集まりいただきありがとうございます。', ko: '오늘 밤 와 주셔서 감사합니다.', en: 'Thank you all for coming tonight.' };
  // 翻成英文时，原文那行换成别的语言，不然上下两行一样
  box.querySelector('.pv-src').textContent = l?.id === 'en' ? 'Gracias a todos por venir esta noche.' : SAMPLE.en;
  box.querySelector('.pv-tgt').textContent = SAMPLE[l?.id] || T(`（${l?.name || ''}译文）`, `(${l?.name || ''} translation)`);
}

// ---- 现在能用什么：每个功能用的是哪一家 ----
async function renderStatus() {
  const raw = collect(await XLS.loadSettings()), s = XLSRoute.live(raw), off = s.keysOff;
  const k = s.keys, rows = [];
  const shut = T('Key 都关着，打开才能用', 'All keys are off; turn them on to use this');
  const row = (name, state, badge, desc, go) => rows.push({ name, state, badge, desc, go });
  const st = (await XLS.bg('tier.status', { settings: raw }).catch(() => null))?.tiers;
  const names = (t, n = 3) => {
    const ts = st?.[t];
    if (!ts || !ts.order.length) return '';
    const nm = (id) => ts.cands.find((c) => c.id === id)?.short || id;
    return ts.order.slice(0, n).map(nm).join(' → ') + (ts.order.length > n ? ' …' : '') + (ts.mode === 'fixed' ? T('（固定）', ' (always)') : '');
  };
  const ln = names(s.liveUse === 'voice' ? 'voice' : 'live') || names('voice') || names('live'), rn = s.lookahead ? names('replay') : '', tn = names('text');
  row(T('没有字幕的视频、直播', 'Videos without subtitles, live streams'), ln || rn ? 'ok' : 'warn', ln || rn ? T('能用', 'Ready') : T('缺 Key', 'Needs a key'), ln || rn ? ln || rn : T('填 Gemini、千问或 OpenAI', 'Add Gemini, Qwen or OpenAI'), ln || rn ? 'adv' : 'keys');
  if (s.ownSubs === 'off') row(T('自带外文字幕的视频', 'Videos with subtitles in another language'), 'no', T('已关', 'Off'), T('现在总是听声音', 'Always translating from the audio'), 'video');
  else row(T('自带外文字幕的视频', 'Videos with subtitles in another language'), tn ? 'ok' : 'warn', tn ? T('能用', 'Ready') : T('缺 Key', 'Needs a key'), tn || T('随便填一家', 'Add any provider'), tn ? 'adv' : 'keys');
  const vn = names('voice'); // 本机的不会出声音
  row(T('「同」中文配音', '“Dub”: translated voice'), k.qwen ? 'ok' : vn ? 'warn' : 'no', k.qwen ? T('能用', 'Ready') : vn ? T('只有直播能用', 'Live only') : T('不能用', 'Not available'), k.qwen ? T('点了才花钱', 'Only costs money when you click it') : vn ? T('回放视频要配音，得填千问', 'Dubbing recorded videos needs a Qwen key') : off ? shut : T('填千问', 'Add a Qwen key'), k.qwen ? 'adv' : 'keys');
  const xr = (f) => XLSRoute.xOrder(s, f).slice(0, 2).map(lineName).join(' → ');
  const x1 = xr('xAnalyze'), x2 = xr('xEdit');
  if (!s.xPostTools) row(T('X 帖子「翻」「问」', 'X posts: translate and ask'), 'no', T('已关', 'Off'), T('帖子上不加按钮', 'No buttons on posts'), 'x');
  else if (!x1 && s.localFree) row(T('X 帖子「翻」「问」', 'X posts: translate and ask'), 'warn', T('只有「翻」能用', 'Translate only'), off ? T('用 X 和 Chrome 自带的翻译；「问」要开着 Key 才能用', 'Uses X’s and Chrome’s own translation; asking needs your keys on') : T('用 X 和 Chrome 自带的翻译；「问」要填 Key', 'Uses X’s and Chrome’s own translation; asking needs a key'), 'keys');
  else row(T('X 帖子「翻」「问」', 'X posts: translate and ask'), x1 ? 'ok' : 'warn', x1 ? T('能用', 'Ready') : T('缺 Key', 'Needs a key'), x1 || T('随便填一家', 'Add any provider'), x1 ? 'x' : 'keys');
  if (!s.xEditTool) row(T('X 写回复「改」「英」', 'X replies: “Fix” and “EN”'), 'no', T('已关', 'Off'), T('回复框里不加按钮', 'No buttons in the reply box'), 'x');
  else row(T('X 写回复「改」「英」', 'X replies: “Fix” and “EN”'), x2 ? 'ok' : 'warn', x2 ? T('能用', 'Ready') : off ? T('不能用', 'Not available') : T('缺 Key', 'Needs a key'), x2 || (off ? shut : T('随便填一家', 'Add any provider')), x2 ? 'x' : 'keys');
  $('#status').innerHTML = rows.map((r) => `<div class="st"><span class="badge ${r.state}">${esc(r.badge)}</span><div><div class="lbl">${esc(r.name)}</div><div class="desc">${esc(r.desc)}</div></div><button class="go" type="button" data-go="${r.go}" title="${T('去设置', 'Open settings')}" aria-label="${T('去设置', 'Open settings: ')}${esc(r.name)}">›</button></div>`).join('');
}
$('#status').addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) showPanel(b.dataset.go); });

// ---- 让 AI 帮你配：复制一段说明，里面不带任何 Key ----
const AI_TEXT = T(`请帮我配置 Chrome 插件「实时双语字幕」。我会把 API Key 一起发给你。

1. 找到插件的 extension 文件夹（里面有 manifest.json，name 是「实时双语字幕」）。找不到就问我；我也可以在 chrome://extensions 里点插件的「详情」，看「来源」那一行。
2. 在这个文件夹里新建 keys.local.json。已经有这个文件就只改要改的，别的留着。格式：
{
  "geminiFreeTier": true,
  "keys": { "gemini": "", "openai": "", "claude": "", "qwen": "" },
  "qwen": { "region": "cn-beijing", "workspaceId": "" },
  "tlCompat": { "base": "", "model": "", "key": "" }
}
   - 我给了哪家的 Key 就填哪家，没给的留空。只有一家也行。
   - geminiFreeTier：Gemini 的项目绑了付费账号就写 false。
   - qwen.region：百炼北京写 cn-beijing，新加坡写 ap-southeast-1。
   - tlCompat 给 DeepSeek、Kimi 这类 OpenAI 兼容接口用，base、model、key 三样都要填。地址：
${XLSRoute.PRESETS.map((p) => `     ${p.name}：${p.base}${p.model ? '（模型 ' + p.model + '）' : ''}`).join('\n')}
     模型名请用我的 Key 查 base + /models，挑一个又快又便宜的对话模型。
3. 每把 Key 用一次最小的请求试一下，告诉我哪些能用。不要把 Key 打印出来，也不要提交到 git。Mac 和 Linux 上把文件权限设成只有我能读（chmod 600）。
4. 写好后告诉我：点一下浏览器右上角的插件图标就生效。插件只会填还空着的 Key；要换掉已经填过的，让我在设置页里改。`, `Please set up the Chrome extension “Live Bilingual Subtitles” for me. I will send you my API keys together with this message.
1. Find the extension’s folder, called extension (it has a manifest.json; the display name is in _locales). If you can’t find it, ask me. I can also open chrome://extensions, click “Details” on the extension and look at the “Source” line.
2. Create keys.local.json in that folder. If the file already exists, only change what needs changing and keep the rest. Format:
{
  "geminiFreeTier": true,
  "keys": { "gemini": "", "openai": "", "claude": "", "qwen": "" },
  "qwen": { "region": "cn-beijing", "workspaceId": "" },
  "tlCompat": { "base": "", "model": "", "key": "" }
}
   - Fill in the providers I gave you keys for and leave the others empty. One provider is enough.
   - geminiFreeTier: set it to false if the Gemini project is linked to a paid billing account.
   - qwen.region: cn-beijing for Beijing, ap-southeast-1 for Singapore (international).
   - tlCompat is for OpenAI-compatible APIs such as DeepSeek and Kimi. base, model and key are all required. Addresses:
${XLSRoute.PRESETS.map((p) => `     ${p.name}: ${p.base}${p.model ? ' (model ' + p.model + ')' : ''}`).join('\n')}
     For the model name, query base + /models with my key and pick a fast, cheap chat model.
3. Try each key once with the smallest possible request and tell me which ones work. Never print the keys and never commit them to git. On Mac and Linux, make the file readable only by me (chmod 600).
4. When you are done, tell me to click the extension icon at the top right of the browser: that makes it take effect. The extension only fills in keys that are still empty; to replace a key that is already there, I have to change it on the settings page.`);
$('#aiCopy').addEventListener('click', async () => {
  const out = $('#res-ai');
  try { await navigator.clipboard.writeText(AI_TEXT); out.className = 'res ok'; out.textContent = T('✓ 复制好了。发给你的 AI，再把 Key 发给它', '✓ Copied. Send it to your AI, then send it your keys'); }
  catch (e) { out.className = 'res bad'; out.textContent = T('✗ 没复制成：', '✗ Couldn’t copy: ') + e.message; }
});

// 打开设置页时也从备份文件填一次空着的 Key（和后台 importLocalKeys 一样只填空的）：文件里新加了 Key，刷新设置页就生效，不用重新加载插件
async function fillFromBackupFile() {
  let j;
  try { const r = await fetch(chrome.runtime.getURL('keys.local.json'), { cache: 'no-store' }); if (!r.ok) return 0; j = await r.json(); } catch { return 0; }
  const { settings: old } = await chrome.storage.local.get('settings');
  const s = old ? structuredClone(old) : {};
  const had = { ...(s.keys || {}) };
  const keys = { ...had };
  let n = 0;
  for (const [k, v] of Object.entries(j.keys || {})) if (k in XLS.DEFAULTS.keys && typeof v === 'string' && v.trim() && !keys[k]) { keys[k] = v.trim(); n++; }
  if (j.tlGeminiKey && !s.tlGeminiKey) { s.tlGeminiKey = j.tlGeminiKey; n++; }
  if (j.tlCompat?.key && !s.tlCompat?.key) { s.tlCompat = { base: '', model: '', ...j.tlCompat }; n++; }
  if (!n) return 0;
  if (typeof j.geminiFreeTier === 'boolean' && !had.gemini && keys.gemini) s.geminiFreeTier = j.geminiFreeTier;
  if (j.qwen?.region && !had.qwen && keys.qwen) s.qwen = { region: j.qwen.region, workspaceId: j.qwen.workspaceId || '' };
  s.keys = keys;
  await chrome.storage.local.set(old ? { settings: s } : { settings: s, settingsRev: 6 });
  return n;
}

fillFromBackupFile().catch(() => 0).then((n) => load().then(() => {
  renderUps(); checkUps(false);
  showPanel(location.hash.slice(1) || 'keys'); renderUsage(); cacheSummary(); memoSummary(); backupState();
  if (n) { const out = $('#res-backup'); out.className = 'res ok'; out.textContent = T(`✓ 从备份文件填回了 ${n} 个空着的 Key`, `✓ Filled in ${n} missing key${n === 1 ? '' : 's'} from the backup file`); }
}));
