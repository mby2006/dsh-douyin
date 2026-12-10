<p align="center">
  <img src="docs/banner.svg" alt="dsh-douyin" width="720">
</p>

<h1 align="center">dsh-douyin</h1>

<p align="center">
  <em>DeepSeek Harness 抖音面板：Windows 桌面版切回可续看，登录态在重启后保留。</em>
</p>

<p align="center">
  <a href="https://github.com/mby2006/dsh-douyin"><img src="https://img.shields.io/github/stars/mby2006/dsh-douyin?logo=github&label=Stars" alt="GitHub stars"></a>
  <a href="https://www.npmjs.com/package/dsh-douyin-webview"><img src="https://img.shields.io/npm/v/dsh-douyin-webview?logo=npm&label=npm" alt="npm version"></a>
  <img src="https://img.shields.io/badge/dsh-plugin-purple" alt="DSH plugin">
  <img src="https://img.shields.io/badge/Windows-x64%20%7C%20arm64-0078D6?logo=windows&logoColor=fff" alt="Windows">
  <img src="https://img.shields.io/badge/license-MIT-65a30d?style=flat" alt="MIT license">
  <br>
  <img src="https://img.shields.io/badge/WebView2-1.0.4370.26-4B32C3" alt="WebView2">
  <img src="https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=000" alt="JavaScript">
  <img src="https://img.shields.io/badge/C%23-.NET-512BD4?logo=dotnet&logoColor=fff" alt="C#">
</p>

为 [DeepSeek Harness](https://www.deepseek.com/harness/) 打造的抖音内嵌插件。点左栏「抖音」即可在主区域使用抖音网页版。切到工作区或会话再切回时，Windows 显示原来的页面，其它桌面平台重新打开最近停留的地址，而不是一律回到首页；会话和正在运行的任务照常继续。见[续看与验证](#续看与验证)。

插件**不改页面结构**，也不碰抖音的任何一条接口。它只做页面自己做不到的事：在 Windows 上把抖音放进一个**真正独立、profile 落在磁盘**的浏览器进程里 —— 所以**扫码一次，重启 DSH 仍在登录态**。

---

## 界面预览

> 「抖音」出现在左栏，点开后主区域就是抖音本身。上方只有一行工具条，其余全是抖音自己的界面。

![面板布局示意](docs/preview/panel.svg)

| 区域 | 说明 |
|---|---|
| 左栏入口 | `sidebar.panellist[douyin]`，图标是「屏幕 + 播放三角」 |
| 工具条 | 状态行（`正在打开…` / `已就绪` / `没加载起来 · 原因`）+ 一个按钮（`刷新`，失败时变 `重试`） |
| 内容区 | 一个独立的 WebView2 窗口，覆盖在 `.dy-stage` 之上，加载 `https://www.douyin.com/` |
| 面板之外 | 左侧会话与正在跑的任务照常继续，互不干扰 |

> 上面是布局示意，不是截图 —— 面板里显示的是抖音自己的页面，随账号和推荐流变化。

---

## 核心思路

抖音网页版不认任何带产品标记的浏览器 UA：页面骨架能渲染，推荐流永远起不来，还停在「加载中」。而 Electron 的 `<webview>` 访客用的是**内存分区**，应用一关 cookie 就没了，每次都要重新扫码。

所以 Windows 上换一条路：**不再借用宿主的访客，自己拉一个 WebView2 进程**。WebView2 的 UA 本来就是干净的，profile 又能指定到磁盘 —— 两个问题一起解决。

| 项 | Electron `<webview>` 访客 | 原生 WebView2 进程 |
|---|---|---|
| 进程归属 | 宿主主进程里的访客 | 插件自己 spawn，独立进程 |
| UA | 带应用产品标记，必须重建 | 干净的 Edge / Chrome |
| Client Hints | 需要注入脚本改写 | 不需要 |
| 播放器自适应 | 需要注入 `object-fit` | 不需要，按窗口尺寸自适应 |
| 登录态 | 内存分区，重启即掉 | 磁盘 profile，**重启仍在** |

其它平台没有 WebView2，继续走 `<webview>` 访客。

---

## 两条后端

同一份界面代码，按平台挑后端：

| 平台 | 后端 | 切回抖音 | DSH 重启后的登录态 |
|---|---|---|---|
| **Windows 桌面版** | 独立 WebView2 进程 `native/win-x64/DouyinView.exe` | 复用原页面，不重载 | 保留 |
| 其它桌面平台 | Electron `<webview>` 访客 | 重新打开最近停留的抖音页（同一次 DSH 运行内） | 不保留 |
| 纯网页版 | 不支持内嵌抖音 | — | — |

切换逻辑在 `client.js` 的 `DouyinPage`：

```js
const windows = window.dshDesktop?.browser && /^Win/i.test(navigator.platform || '')
return windows ? h(WindowsFeed, { t, panel }) : h(FeedTab, { t, resume })
```

两条路径互不相干：Windows 完全不碰 `<webview>` 租约，其它平台也完全不启动原生进程。

---

## 六个坑

原生后端踩过六个坑，**每一个都表现为「看起来只是小问题，实际整块功能不工作」**。对照数据与完整推导见 [docs/DETAIL.md](docs/DETAIL.md#六个坑)，这里只留结论：

| # | 现象 | 原因 | 处理 |
|---|---|---|---|
| 1 | 参数写了却没生效 | 走了两参数 `CreateAsync(null, profile)` 重载，浏览器参数被静默忽略 | 必须 `CreateAsync(null, profile, options)` |
| 2 | 导航永远失败 / `RenderProcessExited` | 渲染进程沙箱起不来 | 加 `--no-sandbox` |
| 3 | 控制器创建失败 `E_UNEXPECTED` / `ERROR_BUSY` | 调了 `SetProcessDpiAwarenessContext`（`-4`、`-2` 都一样） | **不要调用**；坐标改送 CSS 像素 |
| 4 | 浏览器进程起不来 | 从工作区路径执行 | 二进制暂存到 `%LOCALAPPDATA%` 再启动 |
| 5 | 工具条「已就绪」但主区纯黑 | `geometry()` 的 DOM 遮挡检测返回空尺寸，面板被永久隐藏 | 删掉该检测（黑的是 `.dy-stage` 的 `#000`） |
| 6 | 渲染出来了但屏幕是黑的 | GPU 合成器拿不到可呈现表面 | 加 `--disable-gpu` |

> 清理代码时**不要删掉** `--no-sandbox` / `--disable-gpu`，**不要加回** `SetProcessDpiAwarenessContext` 和 DOM 遮挡检测，**不要改回**从插件目录直接启动。这四处都是花了很久才定位出来的。

---

## 插件能力

- **切回续看（Windows）**：切到工作区时隐藏抖音，切回时显示原来的 WebView2，不重载页面。后台静音并尝试挂起，实际播放进度仍受抖音和 WebView2 控制。
- **切回续看（Electron，开发版）**：访客仍随面板释放，但同一个 DSH 窗口内会记住最近停留的抖音视频、笔记、用户或搜索页；切回时重新打开该地址，只保留路径，查询参数和片段会被丢弃。回到首页再离开，下次就打开首页。
- **登录态留存**：Windows 上 profile 落盘，扫码一次重启仍在；退出抖音账号后重启也保持退出。
- **窗口跟随宿主**：面板是宿主的附属窗口，跟随其 Z 序，宿主最小化时一起隐藏，不进任务栏和 Alt+Tab。
- **手动刷新（开发版）**：「刷新」重载当前抖音页面，不主动跳到首页；加载期间不会重复发起刷新。「重试」用于重新打开失效的视图。已发布的 `v0.2.2` 安装包仍是刷新回首页。
- **收紧的出口**：导航只放行 `douyin.com` 与 `*.douyin.com`，DevTools / 右键菜单 / 权限请求 / 下载 / 外部协议全部关闭。
- **中英双语**：走 DSH 的 locale 服务，绑定失败回落内置中文。

---

## 安装

**从 npm 安装已发布版本**（不必克隆仓库）：

```sh
dsh plugin --profile desktop add dsh-douyin-webview
```

发布版本见 [npm 包页](https://www.npmjs.com/package/dsh-douyin-webview)。包内已含 `native/win-x64/` 的可执行文件与两个 DLL。

**从 GitHub 安装最新源码**：

```sh
dsh plugin --profile desktop add github:mby2006/dsh-douyin
```

仓库里已经带了 `native/win-x64/` 的可执行文件与两个 DLL，**不需要本地编译**。首次安装若提示 `allowBuilds` 授权，按提示重试即可。

**或安装 `v0.2.2` Release 预构建包**（包含 Windows 切回续看的修复，不必克隆或编译）：

```sh
dsh plugin --profile desktop add "https://github.com/mby2006/dsh-douyin/releases/download/v0.2.2/dsh-douyin-webview-0.2.2.tgz"
```

也可以先下载 [dsh-douyin-webview-0.2.2.tgz](https://github.com/mby2006/dsh-douyin/releases/download/v0.2.2/dsh-douyin-webview-0.2.2.tgz)，再从本地装：

```sh
dsh plugin --profile desktop add ./dsh-douyin-webview-0.2.2.tgz
```

**本地开发**用软链接，改代码不需要重新安装：

```jsonc
// ~/.dsh/profiles/desktop/package.json
{
  "dependencies": {
    "dsh-douyin-webview": "link:.../plugins/dsh-douyin"
  },
  "dsh": { "profile": { "bundles": ["dsh-douyin-webview"] } }
}
```

安装后**重启应用**，左栏出现「抖音」。

生效方式：

| 改了什么 | 怎么生效 |
|---|---|
| `client.js`、`locale/*.json` | 重启打包版 DSH，重新加载插件资源 |
| `index.js`、`native-panel.js`（Host 半边） | 重启 DSH |
| `native/win-x64/*.exe` / `*.dll` | 完全退出并重启 DSH，再打开抖音。切到工作区不会结束原生进程。 |
| `native/DouyinView.cs` | 需要重新编译，见「自检与编译」 |

首次打开面板时，插件会把可执行文件和两个 DLL 暂存到：

```
%LOCALAPPDATA%\DeepSeekHarness\dsh-douyin\bin\
```

---

## 使用

面板里只有一行工具条，其余都是抖音自己的界面：

```text
正在打开…              进程启动中
加载中…                正在重载页面
已就绪                 页面已可用
没加载起来 · <原因>     失败，按钮变「重试」
```

### 续看与验证

不需要开启额外设置。安装包含修复的版本后，完全退出并重新打开 DSH 一次，再按下面的步骤验证。

**Windows（保留原页面）**

1. 点左栏「抖音」，打开一个具体视频，在容易辨认的时间点暂停。
2. 切到工作区或会话，确认抖音窗口已隐藏、不挡住输入区。
3. 切回「抖音」，确认还是同一个视频和暂停位置，没有跳到首页。分别试一次快速切回和一次等待两分钟以上再切回。

切走后插件会静音并尝试挂起网页，但正在播放的视频不保证停在同一秒。手动点插件的「刷新」、刷新 DSH 页面或重启 DSH，都不属于续看；重启后 Windows 可以保留登录态，但不会恢复上一个视频。

**其它桌面平台（恢复地址，开发版）**

1. 打开一个视频详情、用户主页或搜索结果页。
2. 切到工作区或会话，再切回「抖音」。
3. 应重新打开同一个页面地址，而不是首页。加载失败或地址不合格时回落首页。

Electron 路径是**重新打开地址**，不保留播放进度、滚动位置或页面内状态；只保留路径，查询参数与片段不会带过去。在首页离开时，下次仍打开首页。两种续看都只在同一个 DSH 窗口内有效，重启 DSH 后从头开始。如果切回仍跳首页，先确认装的不是旧版本，再完整重启 DSH 复测。

### Windows 面板协议

Host 侧协议（`POST /douyin-plugin/api/panel`，要求 `x-dsh-douyin: panel`）：

| action | 含义 |
|---|---|
| `open` | 首次调用时启动进程 |
| `layout` | `bounds` = `[x, y, w, h]`（CSS 像素），同时充当心跳 |
| `reload` | 重载当前页；收到原生完成或失败通知前返回 `loading` |
| `close` | 结束进程 |

子进程 stdout 只有三种行，Host 直接翻译成状态：`attached` / `ready` / `error <text>`。

---

## 目录结构

```
dsh-douyin/
├── index.js                  【Host】/douyin-plugin/api/{status,panel}
├── native-panel.js           【Host】暂存二进制、spawn、翻译 stdout
├── client.js                 【界面】左栏入口 + 主面板（WindowsFeed / FeedTab）
├── native/
│   ├── DouyinView.cs         【原生】WinForms + WebView2 宿主（源码）
│   └── win-x64/              编译产物：DouyinView.exe + Core/Loader DLL
├── icon.svg                  左栏与商店页图标
├── locale/
│   ├── zh.json               标题 / 描述 / 详情页
│   └── en.json               同上（英文）
├── docs/
│   ├── banner.svg            本文件顶部横幅
│   ├── DETAIL.md             设计细节 + 六个坑的完整推导
│   ├── preview/panel.svg     面板布局示意
│   └── dsh-desktop-douyin-session.patch   宿主侧持久分区改动示例（仅 Electron 路径）
├── test/
│   ├── smoke-client.mjs      Electron 访客与纯 Web 路径
│   ├── smoke-windows.mjs     Windows 面板切换、续租与清理
│   ├── smoke-host.mjs        Host 半边自检
│   ├── StorageSmoke.cs       profile 落盘的跨进程验证
│   └── smoke-storage.ps1     上一项的驱动脚本
├── cordis.patch.yml          插件注册
├── README.md                 本文件
├── 插件说明.md                完整说明（分工更细的使用手册）
└── package.json
```

运行时的用户文件：

```
%LOCALAPPDATA%\DeepSeekHarness\dsh-douyin\
├── WebView2\                 WebView2 profile（登录态就在这里）
├── bin\                      暂存的可执行文件与 DLL
└── layout.log                面板定位诊断日志，超过 256 KB 自动重开
```

---

## 工作原理

**打开面板（Windows）：**

```text
点左栏「抖音」
  └─> WindowsFeed 渲染工具条 + 空 div.dy-stage
        └─> POST /api/panel { action: "open" }
              └─> native-panel.js 暂存二进制 → spawn DouyinView.exe <guid>
                    ├─> 找宿主窗口并校验属主是 DeepSeek Harness.exe → attached
                    ├─> 创建 WebView2 环境（profile 落盘）与控制器
                    ├─> 把面板挂成宿主的附属窗口
                    └─> 导航 douyin.com → ready
```

**跟随布局：**

```text
面板可见 → 尺寸变化时更新 CSS 像素坐标；坐标未变时约每 5 秒发一次心跳
切到工作区 → 发送零尺寸布局，隐藏原生窗口；后台约每 15 秒发送一次心跳
切回抖音 → 对同一个 WebView2 发送新的窗口尺寸，不导航
```

**切走与关闭：**

- 切到工作区：发送零尺寸 `layout` 隐藏窗口，后台心跳保留同一个 WebView2；切回只更新尺寸，不跳转首页。
- 刷新或关闭 DSH 页面、卸载插件：发送 `close`，退出原生进程。续看只在当前 DSH 窗口运行期间有效。

---

## 登录态与验收

Windows 的 profile 固定在：

```
%LOCALAPPDATA%\DeepSeekHarness\dsh-douyin\WebView2
```

所有面板共用一份，所以扫码一次就够。验收步骤：

1. 打开面板，扫码登录
2. **完整退出 DSH**（不是关面板）
3. 重新启动，打开面板 —— 应仍是登录态
4. 在面板里退出抖音账号，再完整重启 —— 应保持退出

`test/smoke-storage.ps1` 守着这条链路：四个阶段各起一个**独立进程**（`save` / `read` / `logout` / `empty`），`read` 在新进程里必须读回 `save` 写入的 cookie。四阶段全绿才算 profile 真的落盘。

---

## 自检与编译

```sh
node test/smoke-client.mjs   # Electron 访客与纯 Web 路径
node test/smoke-windows.mjs  # Windows：切走隐藏、后台心跳、切回复用、异常清理
node test/smoke-host.mjs     # Host：路由、来源校验、真实 CLI 调用
```

```powershell
# 原生后端：跨进程验证 profile 落盘（save → read → logout → empty）
.\test\smoke-storage.ps1 -SdkDirectory .\native\win-x64
```

改 `DouyinView.cs` 后重新编译。内置 csc 只支持 **C# 5**：不要用异常过滤器，也不要把 `await` 放进 `catch`。

```powershell
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /platform:x64 /optimize+ `
  /out:native\win-x64\DouyinView.exe /r:native\win-x64\Microsoft.Web.WebView2.Core.dll `
  /r:System.Windows.Forms.dll /r:System.Drawing.dll native\DouyinView.cs
```

打包版 DSH 没有独立 `node`，用应用自带的运行时：

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
& "F:\app\DeepSeekHarnessDesktop\DeepSeek Harness.exe" test\smoke-host.mjs
```

---

## 说明

- **只在 Windows x64 / ARM64 启用原生后端**；其它平台走 `<webview>`，登录态不落盘。纯网页版两条都用不了，面板显示「这个环境不能内嵌抖音」。
- **不改抖音的页面结构**：文本匹配隐藏实测不可靠，且容易误伤相邻导航项。用户要的就是「正常的浏览器」。
- **不自动重载页面**：这是一个浏览器视图，不是会自动刷新自己的看板。
- **Windows 原生面板会为宿主弹层让位**：遇到宿主模态弹窗，或与面板重叠的可见菜单、下拉等弹层，先隐藏原生面板，弹层关闭后恢复原页面。未标记弹层语义的覆盖层不保证自动让位。
- **`--no-sandbox` 是降级**：渲染进程不再沙箱化，靠导航白名单与全套禁用项兜底。若目标环境里沙箱能正常起来，应当移除该参数。
- **CLI 与网页是两套凭据**：CLI 是 OAuth token，网页是 cookie，二者无法互换。
- 设计推导与排错细节见 [docs/DETAIL.md](docs/DETAIL.md)；面向使用者的完整说明见 [插件说明.md](插件说明.md)。
