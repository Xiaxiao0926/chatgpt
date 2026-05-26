# 电商图片生成面板

一个本地局域网面板：同事通过浏览器访问你的电脑，上传产品标题、简单描述和一张实拍图，生成一套电商图片工作流。

## 启动

```powershell
npm.cmd install
Copy-Item .env.example .env
npm.cmd run dev
```

本机访问：

```text
http://localhost:3000
```

局域网同事访问：

```text
http://你的局域网IP:3000
```

查看你的局域网 IP：

```powershell
ipconfig
```

## 模式

`.env` 里的 `GENERATION_MODE` 支持三种值：

```env
GENERATION_MODE=browser
```

- `browser`：不调用 API。面板生成每张电商图的提示词，并打开 Google Chrome 到 `BROWSER_TARGET_URL`。
- `api`：调用 OpenAI Image API 直接生成图片。
- `demo`：只生成演示图，不调用外部服务。

浏览器模式配置示例：

```env
GENERATION_MODE=browser
BROWSER_TARGET_URL=https://chatgpt.com/
CHROME_PATH=
```

如果自动找不到 Chrome，填写完整路径：

```env
CHROME_PATH=C:\Program Files\Google\Chrome\Application\chrome.exe
```

## 关于“直接调用 Chrome 生图”

Chrome 只是操作入口，真正生成图片的是网页服务。不同网站的上传按钮、输入框、生成按钮和结果图位置都不同，所以需要为具体网站做适配。

当前浏览器模式已经完成：

- 保存同事上传的实拍图。
- 按 5 个电商场景生成提示词。
- 生成“商品详情页长图（8屏）”提示词，适合手机端电商详情页设计。
- 自动打开 Google Chrome 到生图网站。
- 在面板显示每张图的提示词，一键复制。

下一步可以继续做成全自动：

- 自动把实拍图上传到指定网站。
- 自动粘贴每个提示词。
- 自动点击生成。
- 自动下载结果图并回传到面板。

需要先确定你要用哪个网页来生图，例如 ChatGPT、Gemini、即梦、可灵、豆包或其他平台。

## 局域网访问问题

如果同事无法访问：

- 确认双方在同一局域网。
- 确认 Windows 防火墙允许 Node.js 或端口 `3000` 入站。
- 确认 `.env` 里的 `HOST=0.0.0.0`。
