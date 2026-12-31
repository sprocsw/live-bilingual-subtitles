// 整页取声音：每个标签页一路声音；页面里每个在翻译的视频订阅一份（按服务要求的采样率）
const caps = new Map(); // tabId → { stream, ctx, subs: Map(subId → {cap, frameId}) }

async function startCap(tabId, streamId) {
  if (caps.has(tabId)) return;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false,
  });
  // 取了整页声音以后标签页自己会静音，这里接着放出来，用户照常能听到
  // 中间加一级音量：开了「同」时把原声压低
  const ctx = new AudioContext();
  const gain = ctx.createGain();
  ctx.createMediaStreamSource(stream).connect(gain).connect(ctx.destination);
  const c = { stream, ctx, gain, dub: null, subs: new Map() };
  caps.set(tabId, c);
  idleCheck(tabId, c); // 取到了却一直没人用：30 秒后放掉
  // 标签页关了、换了网页：声音流结束
  stream.getAudioTracks().forEach((t) => t.addEventListener('ended', () => {
    for (const subId of c.subs.keys()) chrome.runtime.sendMessage({ type: 'tabaudio.fwd', msg: { type: 'tabaudio.ended', subId } }).catch(() => {});
    stopCap(tabId);
  }));
}

// 没人用了 30 秒：放掉整页取声音（标签页上的"正在共享"标记也会消失）
function idleCheck(tabId, c) {
  clearTimeout(c.idle);
  if (!c.subs.size) c.idle = setTimeout(() => { if (caps.get(tabId) === c && !c.subs.size) stopCap(tabId); }, 30000);
}

function stopCap(tabId) {
  const c = caps.get(tabId);
  if (!c) return;
  clearTimeout(c.idle);
  caps.delete(tabId);
  for (const s of c.subs.values()) s.cap.stop();
  if (c.dub) c.dub.close();
  c.stream.getTracks().forEach((t) => t.stop());
  c.ctx.close().catch(() => {});
}

async function sub(tabId, frameId, subId, rate) {
  const c = caps.get(tabId);
  if (!c) return { ok: false };
  const cap = new XLS.AudioCapture(null, rate, (chunk) => {
    chrome.runtime.sendMessage({ type: 'tabaudio.fwd', msg: { type: 'tabaudio.chunk', subId, b64: chunk.b64, rms: chunk.rms } }).catch(() => {});
  }, c.stream);
  await cap.start();
  cap.active = false; // 页面那边真正要送声音时才打开（暂停、播放已缓存的部分时不转发）
  clearTimeout(c.idle);
  c.subs.set(subId, { cap, frameId });
  return { ok: true };
}

function unsub(subId) {
  for (const [tabId, c] of caps) {
    const s = c.subs.get(subId);
    if (s) { s.cap.stop(); c.subs.delete(subId); idleCheck(tabId, c); if (!c.subs.size) duck(tabId, false); }
  }
}

// 「同」：原声压低到 15%，译文语音在这里播（不在网页里播，免得被一起录进去）
function duck(tabId, on) {
  const c = caps.get(tabId);
  if (!c) return;
  c.gain.gain.setTargetAtTime(on ? 0.15 : 1, c.ctx.currentTime, 0.08);
  if (!on && c.dub) c.dub.stop();
}
function dub(tabId, b64, rate) {
  const c = caps.get(tabId);
  if (!c) return;
  (c.dub = c.dub || new XLS.DubPlayer()).play(b64, rate);
}

function setActive(subId, on) {
  for (const c of caps.values()) { const s = c.subs.get(subId); if (s) s.cap.active = on; }
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!m || m.target !== 'offscreen') return false;
  (async () => {
    switch (m.type) {
      case 'cap.start': await startCap(m.tabId, m.streamId); return { ok: true };
      case 'cap.stop': stopCap(m.tabId); return { ok: true };
      case 'cap.has': return { has: caps.has(m.tabId), subs: caps.get(m.tabId)?.subs.size || 0 };
      case 'cap.sub': return sub(m.tabId, m.frameId, m.subId, m.rate);
      case 'cap.unsub': unsub(m.subId); return { ok: true };
      case 'cap.active': setActive(m.subId, m.on); return { ok: true };
      case 'cap.duck': duck(m.tabId, m.on); return { ok: true };
      case 'cap.dub': dub(m.tabId, m.b64, m.rate); return { ok: true };
      case 'gif.make': return GIF.make(m);
      case 'gif.part': return GIF.part(m);
      case 'local.asr': return LOCAL.asr(m);
      case 'local.tl': return LOCAL.tl(m);
      case 'local.get': return LOCAL.get(m);
      case 'local.status': return { st: LOCAL.status() };
    }
    return { error: 'unknown ' + m.type };
  })().then(reply, (e) => reply({ error: e.message || String(e) }));
  return true;
});
