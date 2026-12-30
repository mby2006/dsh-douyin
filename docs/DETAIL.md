# 抖音 · 设计细节

任务照跑，抖音切回接着看。Windows 在主区显示网页，macOS 和 Linux 使用独立窗口。

插件**不改页面结构**。

## 两条后端

请先核对[平台与安装包](../README.md#平台与安装包)。在本地 DSH 桌面主窗口，`DouyinPage` 根据桌面桥和平台选择 `NativeFeed` 或 `FeedTab`。

| 系统 | 展示方式 | 存储与续看 |
|---|---|---|
| Windows x64 / ARM64（需兼容 x64） | WebView2 主区跟随窗口 | 本机磁盘配置，默认切回复用同一视图 |
| macOS 14+、Linux，x64 / ARM64 | WKWebView 或 WebKitGTK 独立窗口，需完整包或自行编译 | 按配置隔离的持久存储，隐藏时 macOS 请求暂停媒体，Linux 仅静音 |
| 其他具备访客桥的桌面环境 | Electron 访客 | 默认内存分区，只恢复安全站内地址 |
| 纯网页版 | 不支持 | 无 |

### 任务提醒与休息

工具栏默认不关注会话。手动关注时请先核对名称。开启自动关注后，插件只检查进入面板时首次识别的主会话，若该会话正在运行就关注它。之后即使切换了活动会话，也不会自动转移关注。

插件通过可选服务 `uiSession:sessionStatus` 订阅待授权、待回答、运行与失败状态。仅凭未读标记不会提示本轮结束。延后 1 或 5 分钟时按请求标识复查，换请求后旧提醒自动失效。「本次不再提醒」只忽略这一条请求。

工作区尚未同步完成、断线或出错时，插件暂停跳转到已关注会话。同步恢复后，返回前会复查 `sessions.list` 和 `workspaces.list` 的归档记录，再通过 `uiWorkspace.openSession(id)` 打开目标。未关注时可用 `layout.selectPanel(null)` 返回当前对话。没有可用接口时保留独立计时。

计时按截止时间计算，支持 5 分钟、10 分钟、自定义时长以及关注中的当前轮次。提醒不抢焦点，不提交任何操作。离开面板时取消计时和订阅。「设置」可选择切走后保留、延迟 1–120 分钟释放或立即释放，也能手动释放当前视图。偏好保存在本机，存储不可用时在内存中生效。手动释放后需点「重新打开」，不会删除登录数据。

---

## Windows 后端（原生 WebView2）

### 架构

```
渲染进程（应用窗口）
  NativeFeed                                   工具条 + 一个空 div.dy-stage
    │  POST /douyin-plugin/api/panel   { id, action, bounds }
    ▼
Host 子进程
  index.js  inject: ['webServer']  →  /douyin-plugin/api/{status,panel}
  native-panel.js                   →  暂存二进制、spawn 子进程、翻译 stdout
    │  spawn  DouyinView.exe <guid>        stdin: "x y w h" / "reload" / "close"
    ▼
独立进程
  DouyinView.exe（WinForms + WebView2）
    └─ 一个顶层 Form（owner = DSH 主窗口）→ WebView2 控制器 → https://www.douyin.com/
```

### 进程协议

`POST /douyin-plugin/api/panel`，要求 `x-dsh-douyin: panel` 且 `content-type: application/json`，body ≤ 1 KB，`id` 必须是标准 GUID。Windows 最多 4 个并发面板。macOS 和 Linux 各限一个本地窗口，使用 `show` / `hide` 代替 `layout`。三端都可用 `status` 查询状态。

| action | 含义 | 返回 |
|---|---|---|
| `open` | 首次调用时启动进程 | `state` = `opening` / `attached` / `ready` / `loading` / `failed` |
| `layout` | `bounds` = `[x, y, w, h]`，同时充当心跳 | 同上 |
| `reload` | 仅在 `ready` 时请求重载当前页，等待原生进程确认 | `loading`，直到收到 `ready` 或 `error` |
| `close` | 结束进程 | `{ ok: true }` |

Windows 子进程输出以下状态，独立窗口的首个 `ready` 仅代表进程就绪，需等待 `loaded` 或 `load-error`。

```
attached          找到宿主窗口、校验通过
ready             首次导航成功，或刷新结束（含保留原页面的取消）
visibility shown/hidden   窗口显隐变化
error <text>      Host 转换为固定错误码，不透传异常文本
```

心跳超过 **120 秒**无更新会被回收；`close` 会先写 `close\n`，5 秒后仍不退才 `kill`。

### 窗口承载

面板不是 `<webview>`，是一个**真正的顶层窗口**，由 DSH 主窗口作为 owner：

- `SetWindowLongPtrW(hwnd, GWL_HWNDPARENT, dshWindow)` —— 面板跟随宿主的 Z 序组、宿主最小化时一起隐藏、不进任务栏和 Alt+Tab
- 坐标：渲染进程送 **CSS 像素**（相对视口），原生侧 `ClientToScreen` 转屏幕坐标。**不能用设备像素**：进程是 DPI 不感知的，Windows 会虚拟化它的坐标系
- 原生端约每 33 ms 重新读取宿主客户区和屏幕位置，不用等网页的 `layout` 心跳。位置改变才移动窗口、通知 WebView2，尺寸改变才重设 `controller.Bounds`
- Windows 交互式移动或缩放期间暂时隐藏原生窗口，结束后马上按最新位置恢复，避免两个独立窗口不同步而晃动。该操作不导航、不重建 WebView2
- `bounds` 为空（`[0,0,0,0]`）、被裁到宿主客户区之外，或宿主最小化／隐藏时也隐藏原生窗口
- 窗口不做 owner 校验以外的信任：`FindWindow("Chrome_WidgetWin_1", "DSH Douyin <guid>")` 找到窗口后，还要 `QueryFullProcessImageName` 确认 owner 进程是 `DeepSeek Harness.exe`，否则拒绝挂载

### profile 与登录态

```
%LOCALAPPDATA%\DeepSeekHarness\dsh-douyin\WebView2
```

一个固定路径，所有面板共用，所以**登录一次、重启还在**。这也是引入原生后端唯一的目的。

`test/smoke-storage.ps1` 验证这一点：四个阶段各起一个**独立进程**，`save` 写 cookie、`read` 在**新进程**里读回、`logout` 清除、`empty` 再确认。四阶段全绿才说明 profile 真的落盘。

### 安全边界

面板是一个能跑任意网页的浏览器，所以出口收得很紧：

| 项 | 设置 |
|---|---|
| 导航 | `NavigationStarting` 只放行 `https://douyin.com` 与 `*.douyin.com` |
| 新窗口 | `NewWindowRequested` 就地导航，不开新窗口 |
| 宿主对象 / WebMessage | 关闭 |
| DevTools、右键菜单 | 关闭 |
| 权限请求 | 一律 `Deny` |
| 下载 | 一律取消 |
| 外部协议（`mailto:` 等） | 一律取消 |
| 渲染进程崩溃 | `ProcessFailed` 视为致命，直接结束 |

本机 HTTP 接口另外校验 `Sec-Fetch-Site`（见 `index.js`），不监听网络地址。

---

## 六个坑

以下是 Windows 原生面板的排查记录。历史实验与 RC.1 的当前配置分别说明。

### 1. 当前的 WebView2 启动配置

RC.1 的 [DouyinView.cs](../native/DouyinView.cs) 和 [StorageSmoke.cs](../test/StorageSmoke.cs) 都调用 `CoreWebView2Environment.CreateAsync(null, profile)`，保留磁盘配置目录，使用 WebView2 默认沙箱和渲染策略。

### 2. 导航失败或渲染进程退出

遇到 `ConnectionAborted` 或 `RenderProcessExited` 时，先核对自检阶段、运行时和配置目录。刷新或新导航也可能中止上一次导航，单个错误码不足以确定故障原因。

在本机 Windows x64 上，使用独立配置和本地测试站点进行了以下对照。

| 沙箱 | 渲染 | 保存 Cookie | 重启读取 | 清除 | 再次重启为空 |
|---|---|---|---|---|---|
| 默认 | 默认（RC.1） | 通过 | 通过 | 通过 | 通过 |
| 默认 | 仅禁用 GPU 的对照组 | 通过 | 通过 | 通过 | 通过 |

离屏测试覆盖本地站点的 Cookie 持久化。抖音扫码登录、实际窗口画面、播放和声音需分别验收。

### 3. 不要调用 `SetProcessDpiAwarenessContext`

症状：`CreateCoreWebView2ControllerAsync` 稳定失败，`0x8000FFFF (E_UNEXPECTED)` 或 `0x800700AA (ERROR_BUSY)`。

对照实验（同源码、同 profile，各 3 次）：

| DPI 声明 | 结果 |
|---|---|
| `SetProcessDpiAwarenessContext(-4)` PerMonitorV2 | 3/3 失败 |
| `SetProcessDpiAwarenessContext(-2)` System aware | 3/3 失败 |
| **不调用** | 3/3 成功 |

进程保持 DPI 不感知，坐标由 Windows 虚拟化 —— 所以渲染进程必须送 **CSS 像素**（`client.js` 的 `geometry()` 不做 `× devicePixelRatio`）。这两处是绑定的，改一处就要改另一处。

### 4. 不能从工作区路径执行

症状：从 `plugins\dsh-douyin\native\win-x64\` 启动，浏览器进程起不来；把**同一批文件**复制到 `%TEMP%` 或 `Documents` 根目录就正常。用一个没改过一行代码的探针 exe 复现过，确认与代码无关，是执行路径的问题。

所以 `native-panel.js` 会先把 `DouyinView.exe` + 两个 DLL 暂存到：

```
%LOCALAPPDATA%\DeepSeekHarness\dsh-douyin\bin\
```

启动前，`stageWindowsRuntime` 将安装包与暂存目录中的文件逐字节比对，只复制缺失或内容不同的文件。即使大小相同且暂存文件时间更新，也能识别不同版本。更新被占用的文件时若遇到 `EBUSY` 或 `EPERM`，Host 返回 `409 BUSY`，中止本次启动。关闭旧视图后重试，避免继续使用旧组件。

### 5. `geometry()` 的 DOM 遮挡检测会永久隐藏面板

症状：工具条显示「已就绪」，下面一大块纯黑。看起来像渲染失败，其实是面板窗口 `visible=False`、尺寸 `2×2` —— **那块黑是 `.dy-stage` 自己的 `background: #000`**。

原因是从 Electron `<webview>` 时代沿用的一段检测：

```js
if (points.some(([x, y]) => !el.contains(document.elementFromPoint(x, y)))) return [0, 0, 0, 0]
```

它判断舞台是否被别的 DOM 元素盖住。但面板是**独立 OS 窗口**，DOM 遮挡对它毫无意义；只要应用自己有覆盖层压在这个区域，就永久返回空尺寸，`Position()` 于是不断把窗口隐藏。

现在 `geometry()` 仍检查尺寸下限和 `document.hidden`，并为宿主模态弹窗及与面板重叠的可见菜单、下拉等明确标记的弹层让位。弹层关闭后恢复原来的视图。普通 DOM 节点不会触发隐藏。

**排查教训**：`PrintWindow` 能抓到完整画面，只说明「渲染成功」，不代表「屏幕可见」。判断可见性要看 `IsWindowVisible` + 真实尺寸。

### 6. 页面已加载，屏幕上仍然空白

自检中的「页面已加载」表示页面导航已完成。遇到空白时，先还原宿主窗口、关闭遮挡面板的弹层，再核对自检中的窗口显隐和实际尺寸。如果窗口可见且大小正常，记录 WebView2 运行时版本、复现步骤和脱敏诊断。

Windows x64 的 RC.1 验证中曾观察到页面已加载后画面空白，随后收到的桌面截图显示推荐页和视频画面。截图只能确认当时的显示结果，无法判断此前空白的原因，也无法验证连续播放或声音。

---

## 兼容后端（Electron `<webview>`）

下面几节只适用于非 Windows 的 `FeedTab`。

### 它是怎么挂上去的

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

### 切回续看：恢复地址，不保留实例

访客随 `FeedTab` 卸载而释放，因此这条路径的续看是「重新打开最近停留的地址」，由客户端插件持有的 `resume = { url }` 记住：

| 规则 | 行为 |
|---|---|
| 记录时机 | 主框架提交：`did-navigate`（本身只针对主框架）与 `isMainFrame` 的 `did-navigate-in-page` |
| 允许的地址 | `https` + `douyin.com` / `www.douyin.com` + 已知独立页面（`/video/`、`/note/`、`/user/`、`/search/`、`/jingxuan`、`/recommend`、`/follow`） |
| 净化 | 丢弃查询串与片段；仅 `modal_id=<数字>` 改写为 `/video/<数字>` |
| 恢复失败 | 回落首页，每次挂载最多一次；Promise 拒绝与 `did-fail-load` 双通知不重复回退 |
| 生命周期 | 只存内存、不落盘；在首页离开即清空；重启 DSH 后从首页开始 |

`did-navigate` 在 Electron 的事件契约里**没有** `isMainFrame` 字段，它本来就只报主框架；只有 `did-navigate-in-page` 需要这个检查。

### 为什么必须换 UA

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

**Windows 后端不需要这一步**：WebView2 的默认 UA 本来就是干净的 Edge/Chrome，没有应用标记。

### 光有 UA 不够：还要改 Client Hints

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

### 播放器自适应

面板比桌面窗口窄，抖音播放器的固定尺寸包装层会把视频裁掉。插件对 `<video>` 往上最多 8 层祖先加 `max-width/max-height: 100%`，并给视频设 `object-fit: contain`。只在 0 / 600 / 1800 / 4500ms 各做一次，不挂 MutationObserver —— 每 mutation 扫全文档实测会让播放变卡。

### 弹窗就地导航

抖音点视频会尝试 `window.open`，应用窗口统一 deny。插件订阅 `bridge.onOpenRequested(lease, url)`，把 URL 接过来在同一个 webview 里 `loadURL`。**没有这条链路的话，点视频毫无反应。**

### 状态行

| 文案 | 触发 |
|---|---|
| `正在打开抖音…` | 尚未 `dom-ready` |
| `加载中…` | 已导航，等待文档就绪 |
| `检测到 N 个视频元素` | 9 秒后读一次 `document.querySelectorAll('video').length` |
| 红字 UA 提示 | 页面里 `navigator.userAgent` 仍含 `Harness`/`Electron` |
| 失败提示与脱敏诊断 | `did-fail-load`（忽略 `-3` = ERR_ABORTED） |

那次 9 秒探测**只读数字，不重载**。这是一个浏览器视图，浏览器不会自己刷新。

原生面板的「自检」区分宿主环境、原生组件、进程启动和页面加载。页面加载完成无法确认媒体开始播放。复制诊断只包含固定字段，不查询 CLI。

---

## 会话与登录态

两条后端完全不同，不要混起来看。

### Windows：磁盘 profile

固定路径 `%LOCALAPPDATA%\DeepSeekHarness\dsh-douyin\WebView2`，所有面板共用一份。重启后仍在，由 `test/smoke-storage.ps1` 的跨进程 cookie 测试守着。

这是原生后端存在的唯一理由。

### Electron 兼容路径：默认内存分区

`acquire('dsh-douyin-feed')` 的入参是一个存储身份字符串，宿主据此派生分区：

```js
partition = `dsh-sidebar-browser-${randomUUID()}`   // 没有 persist: 前缀
```

- 同一进程内同一身份 → 同一分区，所以**反复开关面板不会掉登录**。
- **没有 `persist:` 前缀 = 内存分区**，应用重启即空。磁盘上的 `%APPDATA%\@deepseek-ai\dsh-desktop\Partitions\` 里只有应用自己的 `dsh-platform-…`，找不到任何 `dsh-sidebar-browser-*`。
- `sessionid` 一类是 httpOnly，页面 JS 读不到；`session` 对象在 Electron 主进程，插件不能自己将内存分区改成持久分区。只有启用了下述宿主补丁的桌面构建才能在 Electron 路径跨重启保存会话。

#### 供桌面宿主维护者参考（仅 Electron 路径）

Windows 已经有原生后端解决持久化，这一节只为其它平台的 `<webview>` 路径保留。

[宿主补丁](dsh-desktop-douyin-session.patch) 针对 DSH Desktop `0.2.2-rc.5` 的构建产物 `lib/main.js`。在桌面构建目录可先运行 `git apply --check <补丁路径>`，再由宿主维护者应用补丁并重新打包；它不会修改本机已安装的应用。

- 桌面主进程启动时，从可信启动配置读取 `DSH_DESKTOP_DOUYIN_PROFILE`。值须为 1–64 个小写 ASCII 字母、数字、下划线或连字符，首字符为字母或数字。同一个用户配置每次启动应使用同一标识；共用一个 Electron 用户数据目录的不同配置必须分配不同标识。标识不能从渲染器或账号表单传入。此补丁不自动映射 DSH 配置名。
- 只有精确匹配 `dsh-douyin-feed` 的租约才使用 `persist:dsh-douyin-feed-v1-<标识>`；未配置、值无效或其他存储身份继续使用内存分区。租约仍按次签发，所有者和分区校验不变。隔离边界是 Electron 用户数据目录加配置标识；同一主窗口内的插件仍共享宿主信任边界。
- 切换到持久分区时需重新登录一次，不迁移旧内存分区的 Cookie，也不读取或导出登录凭据。仓库中可运行 `node test/smoke-electron-partition.mjs` 验证分区选择和租约签发。

验收应使用包含该能力的桌面构建。在面板扫码并保存，正常退出整个应用，重新启动并打开面板，检查抖音是否识别该账号。退出抖音账号后再重启，应保持退出状态。网站自身的有效期和重新验证要求仍然适用。

### 验收（Windows）

1. 打开面板，扫码登录
2. **完整退出 DSH**（不是关面板）
3. 重新启动，打开面板 —— 应仍是登录态
4. 在面板里退出抖音账号，再完整重启 —— 应保持退出

网站自身的有效期与二次验证要求仍然适用。

---

## 边界

- **拿不到 AI**：`ctx.llm` 在 Host 侧 ACP 作用域，browser 插件 inject 不到；`ctx.sessions` 只有读接口，没有发消息的写接口。
- **`video text` 不可用**：任意视频都返回 `err_no=28001007`，别围绕它做功能。
- **CLI 与网页是两套凭据**：CLI 是 OAuth token（注册表，约 6 小时续一次，调用时自动续期）；网页是 cookie。二者无法互换。
- **Windows 面板默认切走隐藏**：发送零尺寸布局并约每 15 秒续租。切回在同一原生实例上重新定位，不导航；主动释放、退出页面或卸载插件时关闭。WebView2 在隐藏时静音并尝试挂起；挂起是尽力而为，不保证播放进度冻结。Electron 兼容路径切走时释放访客，切回只恢复最近停留的站内地址，不保留播放进度或滚动位置。
- **网页里的互动是抖音自己的**：插件不提供入口，也不代理这些动作。
- **本机接口**：`/douyin-plugin/api/*` 只接受同源请求（`Sec-Fetch-Site`），不监听网络地址。
- **登录二维码属于抖音**：在面板里点「登录」就是抖音自己的弹窗，插件不介入。
- **宿主弹层优先显示**：原生面板是独立 OS 窗口。客户端检测宿主模态弹窗及与面板重叠的可见菜单、下拉等带弹层语义的元素，通过零尺寸布局暂时隐藏 WebView2；最后一个挡住面板的弹层关闭后恢复同一个视图。普通 DOM 节点不会参与检测。

## 已知限制

- 完整包的平台依赖和限制见[支持范围](../README.md#平台与安装包)。
- **打开面板会落在「精选」**：这是抖音自己的前端路由（根域名默认进精选），HTTP 层没有任何重定向。插件不强制跳转。
- **`window.open` 在访客里会被就地处理**：不开新窗口，也不劫持应用窗口。
- **Windows 渲染与登录需分别验证**。离屏测试仅核对本地站点的 Cookie 持久化，实际播放和抖音登录仍需在桌面里确认。
- **宿主窗口最小化时面板不可见**：按设计如此。定位相关的排查务必先还原窗口，否则量到的客户区是空的。
