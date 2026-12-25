import { WEB, NEWS } from './x-web.js';
// 「问」的对话怎么拼、灰字怎么猜读者的下一问
// 缓存：各家都是「开头一模一样才命中」。所以回答要求写在第一条里，每轮问题后面那句固定不变，
// 不能给最新一问单独加一大段、下次又去掉（那样从上一问开始就对不上了）
const RULES = (langName) => `像聊天一样直接回答，不用写「结论」这类小标题，也不要重复已经讲过的；几句话能说清就只写几句话，内容确实多才分点，一般不超过 250 字。用提问的语言回答，看不出是哪种语言就用${langName}。帖子里没写、你也不确定的，明说不确定，不要编；${WEB}读者在这里只能打字，不能发图片和文件。`;
// 第一条里的要求。direct：没有分析，读者直接提问
export const askRules = (langName, direct) => (direct ? '回答的时候：' : '读者看完可能会接着提问。回答提问的时候：') + RULES(langName);

const ASK_KEEP = 12, ASK_DROP = 6; // 问答多于 12 轮就丢掉最早的，一次丢 6 轮（每次丢 1 轮的话，开头每次都变，缓存全白费）
const put = (q) => `${q}\n\n（照前面的要求直接回答，一般不超过 250 字。）`;
// 隔了几天接着问：第一条里写的「今天」是当时的日期，换了一天就在那一问前面补一句，免得把旧股价、旧新闻当成现在的。
// 只看每一问自己的时间，同一问每次补的都一样，不影响缓存
const dayText = (d) => `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
function stamper(start) {
  let day = start && new Date(start);
  return (at) => {
    if (!at || !day) return '';
    const d = new Date(at), was = dayText(day);
    if (dayText(d) === was) return '';
    if (d < day) return `（这一问是 ${dayText(d)}问的，回答里的价格、新闻是那时候的。）\n`; // 后来重新分析过
    day = d;
    return `（现在是 ${dayText(d)}。前面的内容是 ${was}或更早的，价格、新闻、进展可能已经变了，不要当成现在的。）\n`;
  };
}
// 帖子 → 分析 → 前面的问答 → 最后一句（last：新问题，或猜下一问的要求）。
// 没分析过、按住「问」直接问的：帖子内容后面没有分析，第一个问题就并进第一条里（两条 user 挨着，有的接口不收）
function chat({ an, turns = [] }, ctx, last, at) {
  const stamp = stamper(ctx.at);
  const drop = Math.max(0, Math.ceil((turns.length - ASK_KEEP) / ASK_DROP)) * ASK_DROP;
  const more = [
    ...(an ? [{ role: 'assistant', content: an }] : []),
    ...turns.slice(drop).flatMap((t) => [{ role: 'user', content: stamp(t.at) + put(t.q) }, { role: 'assistant', content: t.a }]),
    { role: 'user', content: stamp(at) + last },
  ];
  return an ? { prompt: ctx.prompt, more } : { prompt: `${ctx.prompt}\n\n读者的问题：${more[0].content}`, more: more.slice(1) };
}
export const askChat = (msg, ctx) => chat(msg, ctx, put(msg.ask), msg.at);

// 猜下一问：回答写完后单独问一次，让模型换成读者的角色。
// 2026-12-25 试过让它在回答末尾顺手带一句：它还当自己是讲解的人，专挑边角的词出题（马斯克说 69% 的民调是假的，它问「为什么喜欢 69」；
// 单独问就成了「白送孩子股票，为什么还有那么多人反对」）。11 条真帖子对比，见 README
const GUESS = `现在换个角色：你就是刚看完上面这些内容的那位普通读者，不是回答问题的人。猜他下一句最想问什么。猜的是他真会问的，不是你觉得他该懂的。

先在心里想清楚（不要写出来）：
1. 这条帖子的核心是什么事？整件事里最反常、最矛盾、最让人不服气或者最想知道结果的是哪一点？普通人看完，第一反应是「啊？为什么会这样」「那到底是真是假」「凭什么」「所以呢」里的哪一个，冲着谁、冲着什么事？
2. 上面的内容把这一点讲透了没有。没讲透，就问它。讲透了，就问顺着它自然会想到的下一层。
3. 检查：十个看完的人里，是不是好几个都会冒出这一句？他看到会不会觉得「我正想问这个」？不会，就换一个。

写法：就一句大白话，像聊天时随口问的，最多 25 个字；说清楚问的是谁、什么事，单独看也看得懂。他前面自己问过问题的话，就顺着他最后问的那件事往下猜，用他的口气，不要绕回他已经不聊的话题。
不要写：
- 边角的东西：顺带提到的词、数字、人名、技术细节。像老师出题考知识点的，都算。除非不懂它就看不懂整条帖子。
- 上面已经讲过的，换个说法再问一遍也不行。${NEWS}

这一步不要上网查，直接写。用和上面最后一段回答一样的语言。只输出这一句话，不要解释，不要引号。实在没有，就输出「无」。`;
export const guessChat = (msg, ctx) => chat(msg, ctx, GUESS);
// 模型写回来的 → 能放进输入框的一句；不像一个问题的（空的、「无」、写了一大段）就不要
export function cleanGuess(out) {
  const q = String(out || '').trim().split('\n').map((x) => x.trim()).filter(Boolean).pop()?.replace(/^[-•*\s]+|\*+$/g, '').replace(/^["'“「『]([\s\S]*)["'”」』]$/, '$1').trim() || '';
  return q.length > 100 || /^[（(]?(无|没有|暂无|none|n\/?a)[）)]?[。.]?$/i.test(q) ? '' : q;
}
