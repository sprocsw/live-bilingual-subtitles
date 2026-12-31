# 用到的别人的作品

## lieflat-less-ai-tone

- 作者：shiujan
- 地址：https://github.com/larashero3-dotcom/lieflat-less-ai-tone （版本 `fe77df0`）
- 许可：[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)，要署名，只能非商业使用
- 用在哪：`extension/src/x-edit.js` 里的 `LESS_AI_TONE` 这段文字，对应设置里的「去掉 AI 味」
- 改了什么：原作面向长文，先检测、出报告再改。这里只留了适合短帖子的改写规则，换成了更短的说法

这段文字按原作者的许可走，不归本项目的 LICENSE 管。原作者没有为本插件背书。

## X Article Bridge

- 作者：谁是专家（X：@dboy_yi2025，GitHub：mizzlelover）
- 地址：https://github.com/mizzlelover/x-article-bridge （版本 0.1.16）
- 许可：MIT
- 用在哪：`extension/src/cs/xarticle.js`、`extension/src/cs/xarticle-parse.js`，对应 X 写文章页面上的「导入」
- 改了什么：沿用了它的想法和流程（先放正文、图片处留标记、逐张换成图片、失败可重试、封面单独设）。X 换了新编辑器，代码按新编辑器重新写过。原作者没有为本插件背书

原许可全文：

```
MIT License

Copyright (c) 2026 谁是专家

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## TinyASR

- 作者：dkaraush（GitHub）
- 地址：https://github.com/dkaraush/tinyasr （提交 `c2e03f2`），语言包在 https://huggingface.co/TelegramMessenger/TinyASR
- 许可：Apache License 2.0，全文见 `extension/vendor/tinyasr/LICENSE`
- 用在哪：「本机免费」的听写。`extension/vendor/tinyasr/` 里的两个 `.wasm` 是原样拷来的，没有改动；语言包由用户的浏览器按需下载，不随插件分发
- 语言包里判断有没有人说话的部分是 [Silero VAD](https://github.com/snakers4/silero-vad)（MIT）。原作者没有为本插件背书
