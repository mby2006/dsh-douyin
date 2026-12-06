# @local/dsh-douyin

左栏「抖音」入口：主区域内嵌抖音网页版，就是个能正常用的浏览器视图 —— 页面结构、导航、搜索、播放器全部是抖音自己的，插件不做任何改写。

**两条后端**（见 `client.js` 的 `DouyinPage`）：

| 平台 | 后端 | 登录态 |
|---|---|---|
| Windows 桌面版 | 独立 WebView2 进程 `native/win-x64/DouyinView.exe` | 磁盘 profile，**重启仍在** |
| 其它平台 | Electron `<webview>` 访客 | 内存分区，重启即掉 |

- 面板：`main[douyin]`；左栏入口：`sidebar.panellist[douyin]`
- 工具条：状态行 + 一个按钮（`刷新`，失败时变 `重试`）
- Windows：渲染进程只发几何 → Host 暂存二进制 → `DouyinView.exe` 挂成宿主窗口的附属窗口
- 其它平台：`acquire()` → `<webview src="about:blank#<lease>">` → 设纯 Chrome UA → `loadURL('https://www.douyin.com/')`
- Host 接口：`/douyin-plugin/api/{status,panel}`
- **完整说明：[插件说明.md](插件说明.md)**（装在哪、怎么生效、架构、时序、排错手册、边界）
- 设计细节 + **六个坑**：`docs/DETAIL.md`

Windows 的登录态落在 `%LOCALAPPDATA%\DeepSeekHarness\dsh-douyin\WebView2`，由 `test/smoke-storage.ps1` 的跨进程 cookie 测试守着。其它平台仍受宿主分区策略限制，见[会话与登录态](docs/DETAIL.md#会话与登录态)。

`<webview>` 路径对页面做两件事：**伪装成普通 Chrome**（否则抖音把内嵌视图当未知客户端，卡在「加载中」）、**让播放器在窄面板里不被裁切**。Windows 后端两条都不需要 —— WebView2 的 UA 本来就是干净的，播放器直接按窗口尺寸自适应。

## 本地自检

```sh
node test/smoke-client.mjs   # 浏览器端：加载、注册两个 slot、渲染、租约→挂载→改UA→导航→释放
node test/smoke-host.mjs     # Host 端：路由、来源校验、真实 CLI 调用
```

```powershell
# Windows 原生后端：跨进程验证 profile 落盘（save → read → logout → empty）
.\test\smoke-storage.ps1 -SdkDirectory .\native\win-x64
```

改 `DouyinView.cs` 后重新编译。内置 csc 只支持 C# 5：**不要用异常过滤器，也不要把 `await` 放进 `catch`**。

```powershell
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /platform:x64 /optimize+ `
  /out:native\win-x64\DouyinView.exe /r:native\win-x64\Microsoft.Web.WebView2.Core.dll `
  /r:System.Windows.Forms.dll /r:System.Drawing.dll native\DouyinView.cs
```

启动 `DouyinView.exe` 前，`native-panel.js` 会先把可执行文件和两个 DLL 暂存到 `%LOCALAPPDATA%\DeepSeekHarness\dsh-douyin\bin\`，再从那里执行 —— **不要改回直接从插件目录启动**，原因见 `docs/DETAIL.md` 的坑 4。

Desktop 打包版没有独立 `node`，用应用自带运行时：

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
& "F:\app\DeepSeekHarnessDesktop\DeepSeek Harness.exe" test\smoke-client.mjs
```

## 已移除的功能

推荐/精选标签栏、收藏抽屉、账号（CLI 授权）抽屉、影院模式、页面结构改写、自动重载 —— 连同对应的 Host 接口（`login-*`、`qr`、`favorites`、`works`、`text`）一并删除。自检里有反向断言防止它们悄悄回来，恢复时记得同步删除断言。
