// X 帖子「下」：把一条帖子（连引用帖）里的图片和视频列成下载清单。full 是 FxTwitter 返回的 tweet（取不到就是 null），post 是页面上读到的（xposts.js 的 readPost）
// 只认 X 自己放图片、视频的两个域名
const T = (zh, en) => (globalThis.T ? globalThis.T(zh, en) : zh); // 界面语言（i18n.js）；单元测试里没有就用中文
export const mediaUrlOk = (u) => /^https:\/\/(video|pbs)\.twimg\.com\//.test(String(u || ''));

// 图片换成原图：name=orig（页面上的是 small、medium 这类缩小过的）；页面上用的 webp 换成 jpg，存下来哪都能打开
export function origPhoto(u) {
  try { const x = new URL(u); x.searchParams.set('name', 'orig'); if (x.searchParams.get('format') === 'webp') x.searchParams.set('format', 'jpg'); return x.href; } catch (e) { return ''; }
}
// 视频取码率最高的 MP4；没有清单就用 FxTwitter 给的那个地址（它给的本来就是最高清的）
export function bestVideo(m) {
  const mp4 = (m.variants || m.formats || []).filter((v) => /mp4/.test(v.content_type || v.container || '') && v.url).sort((a, b) => Number(b.bitrate || 0) - Number(a.bitrate || 0));
  return mp4[0]?.url || m.url || '';
}
// 一张图、一个视频自己的编号：视频和它的封面地址里是同一个（xposts.js 的 mediaKey 是同一条规则）
export const mediaKey = (u) => (String(u || '').match(/\/(?:media|amplify_video|ext_tw_video|tweet_video)(?:_thumb)?\/([\w-]+)/) || [])[1] || '';
// 动图：发上去的是 GIF，X 只留了 MP4；下载时转回 GIF（offscreen/gif-worker.js）
export const isGif = (u) => /^https:\/\/video\.twimg\.com\/tweet_video\//.test(String(u || ''));
const extOf = (u, video) => {
  if (isGif(u)) return 'gif';
  try {
    const x = new URL(u), e = (x.searchParams.get('format') || (x.pathname.match(/\.(\w{2,5})$/) || [])[1] || '').toLowerCase();
    if (e) return e === 'jpeg' ? 'jpg' : e;
  } catch (e) {}
  return video ? 'mp4' : 'jpg';
};
// 文件名里不能有的字符、控制字符换成空格；开头结尾的点和空格去掉（点开头在 Mac 上是隐藏文件）
const clean = (s, n) => [...String(s || '').replace(/https?:\/\/\S+/g, ' ').replace(/[<>:"/\\|?*~%\p{C}]/gu, ' ').replace(/\s+/g, ' ')].slice(0, n).join('').replace(/^[.\s]+|[.\s]+$/g, '');

// 返回 { files: [{ url, name, video, key }], missed: 页面上有、但没拿到地址的视频个数, base: 文件名不带序号和后缀的部分 }
export function mediaPlan({ post = {}, full = null, id = '' }) {
  const pick = (t, page) => {
    const got = (t?.media?.all || []).map((m) => (m.type === 'photo' ? { url: origPhoto(m.url), video: false } : { url: bestVideo(m), video: true })).filter((m) => mediaUrlOk(m.url));
    if (got.length) return { got, missed: 0 };
    // FxTwitter 没给：页面上的图片照样能下，视频在页面上只有封面，下不了
    const seen = page?.images || [];
    return { got: seen.filter((m) => !m.video && mediaUrlOk(m.url)).map((m) => ({ url: origPhoto(m.url), video: false })), missed: seen.filter((m) => m.video).length };
  };
  const own = pick(full, post), quo = pick(full?.quote, post.quote);
  const all = [...own.got, ...quo.got.map((m) => ({ ...m, quote: true }))].filter((m, i, a) => a.findIndex((x) => x.url === m.url) === i);
  const base = [clean(post.author || full?.author?.name, 20), clean(post.text || full?.text, 40) || clean(id, 20)].filter(Boolean).join('_') || T('X帖子', 'X-post');
  return {
    files: all.map((m, i) => ({ url: m.url, video: m.video, ...(isGif(m.url) ? { gif: true } : {}), key: mediaKey(m.url), name: T(`${base}${all.length > 1 ? '_' + (i + 1) : ''}${m.quote ? '_引用' : ''}.${extOf(m.url, m.video)}`, `${base}${all.length > 1 ? '_' + (i + 1) : ''}${m.quote ? '_quote' : ''}.${extOf(m.url, m.video)}`) })),
    missed: own.missed + quo.missed,
    base,
  };
}
