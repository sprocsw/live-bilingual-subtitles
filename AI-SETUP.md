# 给 AI 看：帮用户装好、配好「实时双语字幕」

用户会把这个文件夹和自己的 API Key 交给你。你要做的是写一个配置文件，再告诉用户点哪里。

## 1. 装插件（用户自己点，浏览器不让程序代劳）

1. Chrome 打开 `chrome://extensions`，打开右上角「开发者模式」。
2. 点「加载已解压的扩展程序」，选这个项目里的 `extension` 文件夹。
3. 第一次装会自动打开设置页，可以先不管。点浏览器右上角的拼图图标，把「实时双语字幕」固定出来。

已经装过就跳过。装好以后这个文件夹不能删、不能挪。

## 2. 写 Key

在 `extension` 文件夹里新建 `keys.local.json`，格式照 `extension/keys.example.json`。文件已经存在就只改要改的，别的留着。

| 字段 | 填什么 |
|---|---|
| `keys.gemini` / `openai` / `claude` / `qwen` | 各家的 Key。只有一家也行，没有的留空 |
| `geminiFreeTier` | Gemini 项目没绑付费账号写 `true`，绑了写 `false` |
| `qwen.region` | 百炼北京 `cn-beijing`，新加坡 `ap-southeast-1` |
| `tlCompat` | DeepSeek、Kimi 这类 OpenAI 兼容接口：`base`、`model`、`key` 三样都要填，只能填一家 |

`tlCompat.base` 常用的几家：

| 哪家 | base |
|---|---|
| DeepSeek | `https://api.deepseek.com`（模型 `deepseek-flash`） |
| Kimi | `https://api.moonshot.cn/v1` |
| 智谱 GLM | `https://open.bigmodel.cn/api/paas/v4` |
| 豆包（火山方舟） | `https://ark.cn-beijing.volces.com/api/v3` |
| MiniMax | `https://api.minimaxi.com/v1` |
| 硅基流动 | `https://api.siliconflow.cn/v1` |
| OpenRouter | `https://openrouter.ai/api/v1` |

| Codex 订阅（本机 CLIProxyAPI） | `http://127.0.0.1:8317/v1`（模型 `gpt-6.2-sol`），见下面 |

模型名用用户的 Key 查 `GET {base}/models`，挑一个又快又便宜的对话模型，不要凭记忆写。

### 用户想用 Codex 订阅

**只在用户主动提出时做。** 先告诉用户：这不是 OpenAI 官方提供的接法，账号可能被限制，接法也可能失效；只给自己用，不要分享。用户同意了再继续。

1. 装 [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)。Mac 可以用 `brew install cliproxyapi`，Windows 从它的 Releases 下载；想要界面就用 [EasyCLIProxyAPI](https://github.com/router-for-me/EasyCLIProxyAPI)。配置格式以它当前的官方说明为准。
2. 配置里把 `host` 设成 `127.0.0.1`（留空会让同一网络里的其他设备也能连），`api-keys` 换成一串随机的长密钥，不要留示例值。
3. 用 `cli-proxy-api --codex-login` 打开登录页，让用户自己登录。不要碰、不要打印它保存的登录凭证。
4. 启动后查 `GET http://127.0.0.1:8317/v1/models` 确认模型名，再写进 `tlCompat`：`base` 是上面的地址，`key` 是第 2 步那串密钥。

它听不了声音，没字幕的视频还要另外填 Gemini 或千问。

## 3. 每家能做什么

| | 没字幕的视频、直播 | 自带外文字幕的视频 | X 帖子 | 「同」中文配音 |
|---|---|---|---|---|
| Gemini | ✓ | ✓ | ✓ | 只有直播 |
| 千问 | ✓ | ✓ | ✓ | ✓ |
| OpenAI | ✓ | ✓ | ✓ | 只有直播 |
| Claude | | ✓ | ✓ | |
| DeepSeek 等、Codex 订阅 | | ✓ | ✓ | |

用户只有 Claude 或 DeepSeek 时，要提醒他：没字幕的视频翻不了，再加一把 Gemini（有免费额度）就全了。

## 4. 检查

1. 每把 Key 用最小的请求试一次，告诉用户哪些能用、哪些不能用和原因。
2. 不要把 Key 打印出来，不要写进别的文件，不要提交到 git。Mac 和 Linux 上 `chmod 600` 这个文件，Windows 跳过。
3. 告诉用户：点一下浏览器右上角的插件图标，写着「填了 N 家 Key」就好了。写着「Key 都关着」的话，让他到设置页「API Key」关掉「关闭所有 Key」。已经打开的网页刷新一次。

插件只会填**还空着**的 Key。用户在设置页填过的不会被覆盖，要换就让他在设置页里改。
