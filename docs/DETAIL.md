# 抖音 · 设计细节

左栏多了一个「抖音」入口。点开它，**主区域就是一个抖音网页视图**：页面、导航、搜索、播放器全是抖音自己的样子，可以正常刷；左侧会话和正在跑的任务在后台照常继续。

插件**不改页面结构**。它对页面只做两件事：让抖音认这是普通 Chrome，让播放器在窄面板里不被裁掉。

## 它是怎么挂上去的

桌面版的 `<webview>` 不是随便能建的：主进程在 `will-attach-webview` 里只放行带合法租约的标签。

```
window.dshDesktop.browser.acquire('dsh-douyin-feed')   → { lease, partition }
  ↓
<webview src="about:blank#<lease>" partition="<partition>">   仅这一种 src 会被放行
  ↓
dom-ready（此时还只是那个引导页）
  ↓
guest.setUserAgent(纯 Chrome UA)   ← 关键一步，见下节
guest.clearHistory()               ← 把引导页从历史里去掉
guest.loadURL('https://www.douyin.com/')
  ↓
dom-ready（抖音文档就绪）→ 注入身份 + 播放器自适应脚本
  ↓
离开面板 → guest 从 DOM 移除 → release(lease)
```

主进程在挂载时会把标签上的所有 webPreferences 重写一遍（`nodeIntegration:false`、`sandbox:true`、`webviewTag:false`…），所以 **`<webview useragent="…">` 会被清掉**，UA 只能在访客建立之后、首次导航之前用 `setUserAgent` 设到那个 webContents 上。

## 为什么必须换 UA

抖音网页版会解析 UA。DSH 桌面版的 UA 里带着应用自己的产品标记：

```
… (KHTML, like Gecko) DeepSeek Harness/0.2.2-rc.5 Chrome/… Electron/… Safari/…
```

抖音不认这个浏览器：页面骨架（左侧导航、搜索框）能渲染，推荐流永远起不来，于是停在「加载中」。本机实测——同一台机器、同一个 Electron 44 系运行时、同一个 430×760 视口，只换 UA：

| UA / 入口 | 结果 |
|---|---|
| 带 `DeepSeek Harness/0.2.2-rc.5` + `/` | DOM 32 KB，`video` 0 个，正文以「加载中」结尾 ❌ |
| 纯 Chrome UA + `/` | DOM 1.09 MB，`video` 出现，正文是「精选 推荐 AI抖音 …」✅ |
| 纯 Chrome UA + `/`（1000×760 宽视口） | DOM 1.47 MB，正常 ✅ |
| 只有 `Electron/43.3.0`（没有应用名）+ `/` | DOM 1.47 MB，正常 ✅ |

**UA 是重建，不是删除。** 早先是「把产品标记从原 UA 里删掉，还剩 Harness/Electron 就返回空串」，一旦应用改了标记写法，删除失败 → 空串 → 等于不设 UA，而且静默。现在按平台 + Chromium 版本重新拼一个纯 Chrome UA：

```js
const chromium = /Chrome\/([\d.]+)/.exec(base)
const platform = /\(([^)]*)\)/.exec(base)?.[1]
const agent = `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromium[1]} Safari/537.36`
```

## 光有 UA 不够：还要改 Client Hints

`setUserAgent()` 只改 UA **字符串**。但 Chromium 还会通过 `navigator.userAgentData` 和 `Sec-CH-UA` 请求头报品牌，那里仍然是应用自己的名字。抖音读了照样当未知客户端。

所以注入脚本（`tidyScript()`）在文档里重定义两个属性：

```js
Object.defineProperty(navigator, 'userAgent', { get: () => UA, configurable: true })
Object.defineProperty(navigator, 'userAgentData', { get: () => data, configurable: true })
```

`data` 里带 `brands`、`platform`、`getHighEntropyValues()` 和 `toJSON()`，形状对齐真实 Chrome。

脚本用文档级 flag 保证幂等：

```js
if (window.__dshDouyinFit) { /* 已有的注入会自己重跑 */ return true }
```

`dom-ready` 会多次触发，不这样做就会叠加多份定时器。

## 播放器自适应

面板比桌面窗口窄，抖音播放器的固定尺寸包装层会把视频裁掉。插件对 `<video>` 往上最多 8 层祖先加 `max-width/max-height: 100%`，并给视频设 `object-fit: contain`。只在 0 / 600 / 1800 / 4500ms 各做一次，不挂 MutationObserver —— 每 mutation 扫全文档实测会让播放变卡。

## 弹窗就地导航

抖音点视频会尝试 `window.open`，应用窗口统一 deny。插件订阅 `bridge.onOpenRequested(lease, url)`，把 URL 接过来在同一个 webview 里 `loadURL`。**没有这条链路的话，点视频毫无反应。**

## 状态行

| 文案 | 触发 |
|---|---|
| `正在打开抖音…` | 尚未 `dom-ready` |
| `加载中…` | 已导航，等待文档就绪 |
| `已就绪 · N 个视频` | 9 秒后读一次 `document.querySelectorAll('video').length` |
| 红字 UA 提示 | 页面里 `navigator.userAgent` 仍含 `Harness`/`Electron` |
| 失败 + 错误码 | `did-fail-load`（忽略 `-3` = ERR_ABORTED） |

那次 9 秒探测**只读数字，不重载**。这是一个浏览器视图，浏览器不会自己刷新。

## 会话与登录态

`acquire('dsh-douyin-feed')` 的入参是一个存储身份字符串，宿主据此派生分区：

```js
partition = `dsh-sidebar-browser-${randomUUID()}`   // 没有 persist: 前缀
```

- 同一进程内同一身份 → 同一分区，所以**反复开关面板不会掉登录**。
- **没有 `persist:` 前缀 = 内存分区**，应用重启即空。磁盘上的 `%APPDATA%\@deepseek-ai\dsh-desktop\Partitions\` 里只有应用自己的 `dsh-platform-…`，找不到任何 `dsh-sidebar-browser-*`。
- `sessionid` 一类是 httpOnly，页面 JS 读不到；`session` 对象在主进程，Host 子进程也够不着。所以插件既不能持久化、也不能跨端同步网页登录态。

## 边界

- **拿不到 AI**：`ctx.llm` 在 Host 侧 ACP 作用域，browser 插件 inject 不到；`ctx.sessions` 只有读接口，没有发消息的写接口。
- **`video text` 不可用**：任意视频都返回 `err_no=28001007`，别围绕它做功能。
- **CLI 与网页是两套凭据**：CLI 是 OAuth token（注册表，约 6 小时续一次，调用时自动续期）；网页是 cookie。二者无法互换。
- **离开面板会重新加载**：释放访客后回来要重新挂载（几秒），换来的是不在后台常驻 Chromium。
- **网页里的互动是抖音自己的**：插件不提供入口，也不代理这些动作。
- **本机接口**：`/douyin-plugin/api/*` 只接受同源请求（`Sec-Fetch-Site`），不监听网络地址；`open-external` 只放行 `douyin.com` 的 https 地址。
- **登录二维码属于抖音**：在访客里点「登录」就是抖音自己的弹窗，插件不介入。

## 已知限制

- 内嵌播放要用桌面版（Electron 的 `webview` 与 `dshDesktop.browser` 租约）。纯网页版没有这套通道，面板会显示「这个环境不能内嵌抖音」，只留「在浏览器打开」。
- 打开面板会落在「精选」：这是抖音自己的前端路由（根域名默认进精选），HTTP 层没有任何重定向。插件不强制跳转。
- 抖音在访客里 `window.open` 的链接会被主进程拦下，再由插件就地导航（不会开新窗口，也不会劫持应用窗口）。
