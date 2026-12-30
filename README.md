<p align="center">
  <img src="docs/banner.svg" alt="dsh-douyin" width="720">
</p>

<h1 align="center">dsh-douyin</h1>

<p align="center">
  <em>任务照跑，抖音切回接着看。Windows 主区续看，macOS 和 Linux 使用独立窗口。</em>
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

在 [DeepSeek Harness](https://www.deepseek.com/harness/) 桌面版左栏打开「抖音」，等待任务时可以给自己设个 5 分钟的休息提醒。支持会话状态的宿主还可以关注当前会话，遇到授权、提问或本轮结束时，点工具栏返回处理。

**当前代码为 0.3.0-rc.2 候选版。** 在 DSH 插件市场搜索 `dsh-douyin`，先确认版本与平台。市场和 npm 版本可能不同。要使用本文的新功能，请[安装候选版](#安装)。普通浏览无需安装或授权抖音 CLI。

---

## 界面预览

> 「抖音」出现在左栏，点开后主区域就是抖音本身。上方只有一行工具条，其余全是抖音自己的界面。

![面板布局示意](docs/preview/panel.svg)

| 区域 | 说明 |
|---|---|
| 左栏入口 | `sidebar.panellist[douyin]`，图标是「屏幕 + 播放三角」 |
| 工具条 | 状态、关注会话、休息计时、返回工作、自检和刷新。部分按钮按宿主能力显示 |
| 内容区 | Windows 的 WebView2 窗口贴合主区，macOS 和 Linux 的独立窗口可从面板重新显示 |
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

## 平台与安装包

| 本地桌面环境 | 完整包中的组件 | 窗口与默认续看 | 登录数据 |
|---|---|---|---|
| Windows x64 / ARM64 | WebView2，需要系统运行时。仅带 x64 程序，ARM64 依赖 x64 兼容运行，未单独验收 | 主区跟随窗口，切回复用原页，隐藏时静音并尝试挂起 | 本机 WebView2 配置 |
| macOS 14+，Intel / Apple Silicon | [WKWebView 通用应用](native/macos/README.md)，需允许执行 | 独立窗口，隐藏时请求暂停媒体，显示后解除暂停限制 | 按配置区分的持久数据存储 |
| Linux x64 / ARM64 | [GTK4、WebKitGTK 6.0](native/linux/README.md)，需要图形会话和 GStreamer 解码器 | 独立窗口，隐藏时静音，恢复时还原先前静音状态 | 按配置区分的 XDG 目录 |
| 其他带访客桥的桌面环境 | Electron `<webview>` 兼容路径 | 只恢复最近的安全站内地址 | 默认内存分区 |
| 纯网页版 | 不支持 | — | — |

仓库直接检出只带 Windows 成品。macOS / Linux 需要完整包或按上表链接编译，缺少组件时不会自动改用 Electron。三端均不保证播放进度或过期登录可恢复。独立窗口可能遮住 DSH 的提醒，建议并排放置。组件随包不代表已在每种系统上完成播放验收。

---

## 六个坑

下面汇总 Windows 原生面板的常见问题。对照测试和排查过程见 [docs/DETAIL.md](docs/DETAIL.md#六个坑)。

| # | 现象 | 原因 | 处理 |
|---|---|---|---|
| 1 | 旧版的启动参数消失了 | 从 RC.1 起采用 WebView2 默认沙箱和渲染策略 | 保留 `CreateAsync(null, profile)` |
| 2 | 导航失败或 `RenderProcessExited` | 仅凭错误码无法判断原因 | 先核对 WebView2 运行时、配置目录和自检阶段 |
| 3 | 控制器创建失败 `E_UNEXPECTED` / `ERROR_BUSY` | 调用了 `SetProcessDpiAwarenessContext` | 保留 Windows DPI 虚拟化，发送 CSS 像素坐标 |
| 4 | 浏览器进程起不来 | 从工作区路径执行 | 二进制暂存到 `%LOCALAPPDATA%` 再启动 |
| 5 | 工具栏「页面已加载」但面板纯黑 | 宿主最小化或弹层遮挡时面板会隐藏 | 还原宿主，关闭弹层，核对实际窗口尺寸 |
| 6 | 窗口已显示但没有画面 | 页面加载完成无法证明画面已显示 | 核对实际画面，记录自检结果和复现步骤 |

> Windows 后端沿用本机配置目录。升级到 RC.2 时无需清空登录数据或添加浏览器启动参数。

---

## 插件能力

- **切回续看（Windows）**：切到工作区时隐藏抖音，切回时显示原来的 WebView2，不重载页面。后台静音并尝试挂起，实际播放进度仍受抖音和 WebView2 控制。
- **切回续看（Electron，开发版）**：访客仍随面板释放，但同一个 DSH 窗口内会记住最近停留的抖音视频、笔记、用户或搜索页；切回时重新打开该地址，只保留路径，查询参数和片段会被丢弃。回到首页再离开，下次就打开首页。
- **登录态留存**：Windows 上 profile 落盘，扫码一次重启仍在；退出抖音账号后重启也保持退出。
- **窗口跟随宿主**：面板是宿主的附属窗口，跟随其 Z 序，宿主最小化时一起隐藏，不进任务栏和 Alt+Tab。
- **手动刷新**：「刷新」重载当前抖音页面，不主动跳到首页；加载期间不会重复发起刷新。「重试」用于重新打开失效的视图。旧版 `v0.2.2` 安装包仍是刷新回首页。
- **收紧的出口**：导航只放行 `douyin.com` 与 `*.douyin.com`，DevTools / 右键菜单 / 权限请求 / 下载 / 外部协议全部关闭。
- **中英双语**：走 DSH 的 locale 服务，绑定失败回落内置中文。

---

## 安装

**安装 0.3.0-rc.2 候选版**，可从 npm 指定版本安装。

```sh
dsh plugin --profile desktop add dsh-douyin-webview@0.3.0-rc.2
```

也可用独立的 `rc` 标签安装候选版。本次发布保留 `beta` 和 `latest` 原有指向。

```sh
dsh plugin --profile desktop add dsh-douyin-webview@rc
```

也可以从 [GitHub Release](https://github.com/mby2006/dsh-douyin/releases/tag/v0.3.0-rc.2) 下载完整包，在下载目录执行以下命令。可用同一页面的 `SHA256SUMS` 校验文件。

```sh
dsh plugin --profile desktop add ./dsh-douyin-webview-0.3.0-rc.2.tgz
```

**安装 npm 默认版本**，请先在 [npm 包页](https://www.npmjs.com/package/dsh-douyin-webview) 确认版本。默认版本可能尚未包含候选版功能。

```sh
dsh plugin --profile desktop add dsh-douyin-webview
```

**从 GitHub 安装源码**。仓库内包含 Windows x64 程序和两个 DLL。macOS 和 Linux 用户建议使用完整包，源码安装需要自行编译。

```sh
dsh plugin --profile desktop add github:mby2006/dsh-douyin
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

首次在 Windows 打开面板时，插件会把可执行文件和两个 DLL 暂存到以下目录。

```
%LOCALAPPDATA%\DeepSeekHarness\dsh-douyin\bin\
```

每次启动 Windows 原生进程前，插件会逐字节比对安装包和暂存目录中的文件，只复制缺失或内容不同的文件。若旧视图仍占用需要更新的文件，启动会中止。请关闭旧视图后重试，必要时完全退出并重新打开 DSH。

---

## 使用

| 想做什么 | 操作与边界 |
|---|---|
| 等当前任务 | 从目标会话切到抖音，点「关注会话」，核对名称后确认。授权和提问优先，其次是错误和本轮结束。可在「设置」开启自动关注。授权与提问可延后 1 或 5 分钟复查，也可单独忽略本次请求。计时和任务提示可分别处理。会话已移除或归档时不会改跳其他会话。 |
| 休息一会儿 | 默认自由浏览，可选 5、10 或自定义 1–180 分钟。到点可返回工作或再休息 5 分钟。关注运行中的会话后还可选「休息到本轮结束」。离开面板后结束此次计时与关注。 |
| 找不到画面 | 点「自检」，按宿主、组件、进程或页面阶段排查。诊断报告包含插件版本、平台、架构、显隐、后台策略和故障分类。页面加载完成、是否播放、网页登录及 CLI 授权彼此独立。 |
| 减少后台占用 | 点滑杆图标打开「设置」，可直接释放视图，按「重新打开」恢复浏览。切走时默认保留视图，也可选 1–120 分钟后释放（默认 10 分钟）或立即释放。释放不清除登录数据，原播放位置会丢失。 |

偏好仅保存自动关注开关、稍后提醒间隔、上次选择的计时时长、后台策略和释放延迟。存储不可用时回退到内存。自动关注默认关闭，手动取消后本次浏览不再自动关注。 自动关注只检查进入面板时首次识别的主会话。工作区尚未完成同步、断线或出错时，插件暂停跳转到已关注会话，恢复后会重新检查归档状态。

会话联动使用 DSH 的可选服务，接口已按桌面版 0.4.0-rc.2 随附源码核对。宿主缺少接口时只显示可用操作。插件不读取会话正文，不代答或代授权。工具栏只在 DSH 面板内提示。

### 状态检查与故障恢复

- 原生视图就绪后每 2.5 秒检查一次。窗口最小化或面板切走后每 15 秒续租。Windows 通过尺寸观察器响应布局变化，弹窗让位和切屏不等待心跳。
- 切回或关闭弹层时，如果宿主仍返回上一次的显隐状态，工具栏会短暂显示「正在确认窗口状态…」，100 毫秒后再查一次。确认后仍隐藏时会如实提示，不会强制拉起窗口。见[验收记录](docs/ACCEPTANCE.md)。
- 状态轮询遇到短时连接故障，依次延迟 250 毫秒、1 秒、3 秒重试。已确认网页进程退出时，当前可见视图最多自动重建一次。重建可能丢失播放位置。普通页面加载错误仍由用户选择刷新。
- 显示或隐藏命令的回执丢失时，插件会按最新的面板状态重试。快速切回会取消旧的隐藏请求，普通状态查询失败不会拉起用户已隐藏的独立窗口。
- macOS 和 Linux 在独立窗口首次显示前就应用后台媒体策略。单独最小化独立窗口或切换到其他应用时，系统的音频行为需要在对应桌面环境验证。

### 续看与验证

不需要开启额外设置。安装包含修复的版本后，完全退出并重新打开 DSH 一次，再按下面的步骤验证。

**Windows（保留原页面）**

1. 点左栏「抖音」，打开一个具体视频，在容易辨认的时间点暂停。
2. 切到工作区或会话，确认抖音窗口已隐藏、不挡住输入区。
3. 切回「抖音」，确认还是同一个视频和暂停位置，没有跳到首页。分别试一次快速切回和一次等待两分钟以上再切回。

切走后插件会静音并尝试挂起网页，但正在播放的视频不保证停在同一秒。手动点插件的「刷新」、刷新 DSH 页面或重启 DSH，都不属于续看；重启后 Windows 可以保留登录态，但不会恢复上一个视频。

**Electron 兼容路径（恢复地址）**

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
| `status` | 读取最新加载和可见状态 |
| `close` | 结束进程 |

Windows 进程回报 `attached`、`ready`、`visibility shown/hidden` 和 `error <text>`。Host 将失败原因转换为固定错误码。

---

## 目录结构

```
dsh-douyin/
├── index.js                  【Host】/douyin-plugin/api/{status,panel}
├── native-panel.js           【Host】暂存二进制、spawn、翻译 stdout
├── client.js                 【界面】左栏入口 + 主面板（NativeFeed / FeedTab）
├── native/
│   ├── DouyinView.cs         【原生】WinForms + WebView2 宿主（源码）
│   ├── macos/                WKWebView 独立窗口
│   ├── linux/                WebKitGTK 独立窗口
│   └── win-x64/              编译产物：DouyinView.exe + Core/Loader DLL
├── icon.svg                  左栏与商店页图标
├── locale/
│   ├── zh.json               标题 / 描述 / 详情页
│   └── en.json               同上（英文）
├── docs/
│   ├── banner.svg            本文件顶部横幅
│   ├── DETAIL.zh.md          DSH 插件介绍（中文）
│   ├── DETAIL.en.md          DSH 插件介绍（英文）
│   ├── DETAIL.md             设计细节 + 六个坑的完整推导
│   ├── preview/panel.svg     面板布局示意
│   └── dsh-desktop-douyin-session.patch   宿主侧持久分区改动示例（仅 Electron 路径）
├── test/
│   ├── smoke-client.mjs      Electron 访客与纯 Web 路径
│   ├── smoke-work.mjs        会话提醒与计时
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
  └─> NativeFeed 渲染工具条 + div.dy-stage
        └─> POST /douyin-plugin/api/panel { action: "open" }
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
node test/smoke-work.mjs     # 单会话提醒与休息计时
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

- 各系统的原生组件、依赖和续看限制见[平台与安装包](#平台与安装包)。
- **不改抖音的页面结构**：文本匹配隐藏实测不可靠，且容易误伤相邻导航项。用户要的就是「正常的浏览器」。
- **不自动重载页面**：这是一个浏览器视图，不是会自动刷新自己的看板。
- **Windows 原生面板会为宿主弹层让位**：遇到宿主模态弹窗，或与面板重叠的可见菜单、下拉等弹层，先隐藏原生面板，弹层关闭后恢复原页面。未标记弹层语义的覆盖层不保证自动让位。
- **Windows 使用 WebView2 默认沙箱和渲染策略**。遇到画面空白时，先核对自检中的窗口显隐和加载阶段，详见[排查步骤](docs/DETAIL.md#六个坑)。
- **CLI 与网页是两套凭据**：CLI 是 OAuth token，网页是 cookie，二者无法互换。
- 设计推导与排错细节见 [docs/DETAIL.md](docs/DETAIL.md)；面向使用者的完整说明见 [插件说明.md](插件说明.md)。
