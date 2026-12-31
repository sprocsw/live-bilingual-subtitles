// 点工具栏图标弹出的小窗：开始/停止翻译当前页面的视频，几个最常改的设置，去设置页的入口
const XLS = globalThis.XLS, R = globalThis.XLSRoute;
const $ = (s) => document.querySelector(s);
// 自动测试里小窗是当普通网页打开的：地址带 ?tab=编号 指明管哪个标签页
const testTab = Number(new URLSearchParams(location.search).get('tab')) || 0;
let tabId = testTab, state = {}, saving = Promise.resolve();

const openSettings = async (id) => {
  const url = chrome.runtime.getURL('options/options.html');
  const [t] = await chrome.tabs.query({ url: url + '*' });
  // 设置页已经开着就切过去，不再开一个
  if (t) { await chrome.tabs.update(t.id, { active: true, url: url + '#' + id }); await chrome.windows.update(t.windowId, { focused: true }).catch(() => {}); }
  else await chrome.tabs.create({ url: url + '#' + id });
  if (!testTab) window.close();
};
// 只改动到的那几项，别的照旧；连点时排队存
const save = (patch) => (saving = saving.then(async () => { const s = await XLS.loadSettings(); await chrome.storage.local.set({ settings: { ...s, ...patch } }); }));

function paintMode(v) { document.querySelectorAll('#mode button').forEach((b) => { b.setAttribute('aria-checked', b.dataset.v === v); b.tabIndex = b.dataset.v === v ? 0 : -1; }); }
function paintSettings(s) {
  $('#targetLang').innerHTML = XLS.LANGS.map((l) => `<option value="${l.id}">${l.name}</option>`).join('');
  $('#targetLang').value = s.targetLang;
  paintMode(s.subtitleMode || 'both');
  $('#xPostTools').checked = s.xPostTools !== false;
  $('#xEditTool').checked = s.xEditTool !== false;
  const n = ['gemini', 'openai', 'claude', 'qwen', 'compat', 'cpa'].filter((id) => R.xKey(R.live(s), id)).length;
  const free = s.keysOff || s.localFree !== false; // 不填 Key 也能用（本机听写 + Chrome 自带翻译）
  $('#state').className = 'state ' + (n || free ? 'ok' : 'no');
  $('#state').textContent = n ? T(`填了 ${n} 家 Key`, `${n} provider${n === 1 ? '' : 's'} set up`) : s.keysOff ? T('Key 都关着，用本机免费的', 'Keys off: using the free local mode') : free ? T('没填 Key，用本机免费的', 'No key: using the free local mode') : T('还没填 Key', 'No key yet');
  $('#setup').hidden = !!n || free; $('#page').hidden = !n && !free;
  // 只填了 Claude、DeepSeek 这类：能翻文字，听不了声音
  state.canHear = free || !!(s.keys.gemini || s.keys.geminiPaid || s.keys.openai || s.keys.qwen);
}
async function paintPage(over) {
  Object.assign(state, over || await XLS.bg('page.state', { tabId }).catch(() => ({})));
  const r = state, run = $('#run'), t = $('#pageTitle'), d = $('#pageDesc');
  run.classList.toggle('stop', !!r.active);
  run.disabled = !(r.active || r.video);
  run.textContent = r.active ? T('停止翻译', 'Stop translating') : T('翻译这个视频', 'Translate this video');
  $('#tabAudio').hidden = !(r.video && !r.active && state.canHear);
  if (r.active) { t.textContent = T('正在翻译', 'Translating'); d.textContent = T('字幕显示在视频上。', 'Subtitles are showing on the video.'); }
  else if (r.video) { t.textContent = T('找到视频了', 'Video found'); d.textContent = state.canHear ? T('也可以直接点视频上的「译」。', 'You can also click “Sub” on the video itself.') : T('现在只能翻自带字幕的视频；没字幕的要听声音，得有 Gemini、千问或 OpenAI 的 Key。', 'Right now only videos with their own subtitles can be translated. Listening to the audio needs a Gemini, Qwen or OpenAI key.'); }
  else if (r.ready) { t.textContent = T('这个页面没有视频', 'No video on this page'); d.textContent = T('打开 X、YouTube、B 站或别的网站的视频再点我。', 'Open a video on X, YouTube, Bilibili or any other site, then click me again.'); }
  else { t.textContent = T('这个页面用不了', 'Can’t be used on this page'); d.textContent = T('浏览器自带的页面翻不了。要是普通网页，刷新一下就好。', 'Built-in browser pages can’t be translated. If this is a normal web page, refresh it.'); }
}

$('#run').addEventListener('click', async () => {
  $('#run').disabled = true;
  const r = await XLS.bg('page.toggle', { tabId }).catch((e) => ({ err: e.message }));
  if (r.err) { $('#pageDesc').textContent = T('没成功：', 'That didn’t work: ') + r.err; $('#run').disabled = false; return; }
  if (r.on && !testTab) return window.close(); // 开始了：收起小窗，让出视频
  paintPage(r.on === false ? { active: false } : null);
});
$('#tabAudio').addEventListener('click', async () => {
  const r = await XLS.bg('page.tabAudio', { tabId }).catch((e) => ({ err: e.message }));
  if (r.err) { $('#pageDesc').textContent = T('没成功：', 'That didn’t work: ') + r.err; return; }
  if (!testTab) window.close(); else paintPage();
});
$('#targetLang').addEventListener('change', (e) => save({ targetLang: e.target.value }));
for (const id of ['xPostTools', 'xEditTool']) $('#' + id).addEventListener('change', (e) => save({ [id]: e.target.checked }));
$('#mode').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { paintMode(b.dataset.v); save({ subtitleMode: b.dataset.v }); } });
$('#mode').addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!step) return;
  const all = [...document.querySelectorAll('#mode button')], i = all.indexOf(document.activeElement);
  const b = all[(i + step + all.length) % all.length]; b.focus(); b.click();
});
$('#openAll').addEventListener('click', () => openSettings('keys'));
$('#newModel').addEventListener('click', () => openSettings('x'));
$('#toKeys').addEventListener('click', () => openSettings('keys'));
document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => openSettings(b.dataset.go)));

(async () => {
  $('#ver').textContent = 'v' + chrome.runtime.getManifest().version;
  await XLS.bg('keys.import').catch(() => 0); // AI 刚往 keys.local.json 里写了 Key：打开小窗就生效
  if (!tabId) tabId = (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
  paintSettings(await XLS.loadSettings());
  const asks = (await chrome.storage.local.get('modelUp')).modelUp?.ask?.length || 0; // 有更贵的新模型等用户定
  $('#newModel').hidden = !asks;
  $('#newModel').textContent = T(`有 ${asks} 个新模型要你定换不换 ›`, `${asks} new model${asks === 1 ? '' : 's'} to decide on ›`);
  await paintPage();
})();
