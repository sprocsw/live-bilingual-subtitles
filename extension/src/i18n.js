// 界面语言：中文或英文。每处文字写成 T('中文', 'English')，用到的时候才挑，切换语言不用重新加载脚本
// 设置 uiLang：auto 跟着浏览器（中文浏览器 → 中文，其他 → 英文）| zh | en
// 内容脚本、设置页、小窗、后台都先加载这一份。发给模型的提示词不翻，一直用中文
(() => {
  if (globalThis.XLSI18N) return; // 同一个页面里补进来第二次（插件更新后）：沿用
  const chromeUi = () => { try { return chrome.i18n.getUILanguage() || ''; } catch (e) { return ''; } };
  const ui = chromeUi() || 'zh'; // 单元测试里没有 chrome.i18n：按中文
  const isZh = (c) => /^zh\b/i.test(c);
  const pick = (v) => (v === 'zh' || v === 'en' ? v : isZh(ui) ? 'zh' : 'en');
  // 插件自己的页面（设置页、小窗）要在画出来之前就知道语言：在 localStorage 里记一份
  const own = typeof document !== 'undefined' && typeof location !== 'undefined' && location.protocol === 'chrome-extension:';
  const memo = (v) => { if (own) try { if (v === undefined) return localStorage.getItem('uiLang') || ''; localStorage.setItem('uiLang', v); } catch (e) {} return ''; };
  const handlers = [];
  const I = (globalThis.XLSI18N = {
    ui,
    setting: memo() || 'auto',
    lang: pick(memo()),
    onChange: (fn) => handlers.push(fn),
    /** 设置里的 uiLang 变了；真的换了语言才通知各处重画 */
    set(v) {
      I.setting = v === 'zh' || v === 'en' ? v : 'auto';
      memo(I.setting);
      const next = pick(v);
      if (next === I.lang) return;
      I.lang = next;
      for (const fn of handlers) { try { fn(next); } catch (e) { console.warn('[XLS] lang', e); } }
    },
    // 新装的用户「翻译成」默认选哪种：跟着浏览器语言，列表里没有的用英文
    target(langs = ['en', 'ja', 'ko', 'es', 'fr', 'de', 'ru']) {
      if (isZh(ui)) return /^zh-(hant|tw|hk|mo)\b/i.test(ui) ? 'zh-Hant' : 'zh-Hans';
      const l = ui.split('-')[0].toLowerCase();
      return langs.includes(l) ? l : 'en';
    },
    ready: Promise.resolve(),
  });
  globalThis.T = (zh, en) => (I.lang === 'en' && en !== undefined ? en : zh);
  try {
    if (chrome.storage?.local) {
      I.ready = chrome.storage.local.get('settings').then((r) => I.set(r.settings?.uiLang), () => {});
      chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.settings) I.set(c.settings.newValue?.uiLang); });
    }
  } catch (e) {}
})();
