# 语镜 · 英语影子跟读

## 👉 [点击进入网页开始练习](https://english-shadowing.onrender.com)

> 免费实例休眠后首次打开可能需要等约 1 分钟唤醒，稍等刷新即可。

通过影子跟读（shadowing）提升英语口语的网页应用：粘贴 YouTube / Bilibili
链接，自动获取英文字幕并翻译成中文，逐句听原音、跟读、录音对比、评分。

## 功能

- **精选视频库**：15 个已验证英文字幕的视频，字幕预缓存，打开即练
- **任意链接**：支持 YouTube watch / Shorts / live / youtu.be、Bilibili
  BV 号与 b23.tv 短链，也可直接粘贴带链接的分享文案
- **逐句跟读**：长句自动按意群切成 ≤18 词的小块；单句播放、循环、
  0.5×–1.5× 变速（句尾自动暂停，任意倍速都不截断）
- **字幕模式**：双语 / 遮中文 / 遮英文 / 盲跟，模糊处点击可偷看一眼，
  模式会被记住——从看字幕跟读逐步过渡到盲跟
- **录音对比**：录下自己的声音，和原音 A/B 对比连播
  （原音 → 我的），差距最明显的地方就是下一次的重点
- **语音识别评分**：浏览器语音识别 + 词级对齐，区分读对 / 漏读 /
  读错 / 多读，并对比你和原音的语速（词/分钟）。注意这衡量的是
  “识别器听到了哪些词”，不是发音质量评分
- **无识别兜底**：iPhone Safari 等不支持语音识别的浏览器自动切换为
  纯录音对比模式，仍可录音、回放、自评
- **断点续练**：每个视频记住练到第几句，回来一键继续；精选卡片显示
  时长 / 句数 / 语速和已练进度
- **复习队列**：低分句子自动入队，按间隔重复排期（10 分钟 → 6 小时 →
  1 天 → 逐步拉长，练熟后毕业），首页一键开始跨视频复习
- **打卡与弱词本**：今日已练句数、连续打卡天数、常读错的词（点词听发音）
- 收藏视频、收藏句子、最近观看、已练进度、低分筛选、深色模式

## 本地运行

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python app.py        # http://127.0.0.1:5001
```

测试：

```bash
.venv/bin/python -m unittest discover -s tests
```

## 部署与环境变量

仓库带 `render.yaml`，可直接部署到 Render。字幕获取按以下优先级尝试，
按需配置环境变量（都不配时走直连 + Invidious 兜底，云服务器 IP 常被
YouTube 拦截，建议至少配一个）：

| 变量 | 说明 |
| --- | --- |
| `TRANSCRIPTAPI_KEY` | TranscriptAPI（推荐，云部署最稳） |
| `SCRAPERAPI_KEY` | ScraperAPI 代理抓取 |
| `WEBSHARE_PROXY_USERNAME` / `WEBSHARE_PROXY_PASSWORD` | Webshare 住宅代理 |
| `INVIDIOUS_INSTANCES` | 自定义 Invidious 实例，逗号分隔 |

成功解析的字幕会缓存到 `cache/transcripts/`；注意 Render 免费档文件
系统是临时的，重新部署后新缓存会丢失，精选视频的缓存已提交进仓库。

## 结构

- `app.py` — Flask 后端：字幕抓取（YouTube/Bilibili）、翻译、缓存、切句
- `index.html` + `static/` — 原生 JS 前端，无构建步骤
- `featured_videos.json` — 精选视频库
- `tests/` — 后端单元测试
