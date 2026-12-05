# @local/dsh-douyin

左栏「抖音」入口：主区域内嵌抖音网页版（桌面版 `<webview>` 访客），就是个能正常用的浏览器视图 —— 页面结构、导航、搜索、播放器全部是抖音自己的，插件不做任何改写。

- 面板：`main[douyin]`；左栏入口：`sidebar.panellist[douyin]`
- 工具条：状态行 + `刷新` + `在浏览器打开`（仅此两个按钮）
- 访客视图：`window.dshDesktop.browser.acquire()` → `<webview src="about:blank#<lease>">` → 设纯 Chrome UA → `loadURL('https://www.douyin.com/')`
- Host 接口：`/douyin-plugin/api/{status,open-external}`
- **完整说明：[插件说明.md](插件说明.md)**（装在哪、怎么生效、架构、时序、排错手册、边界）
- 设计细节：`docs/DETAIL.md`

插件对页面只做两件事：**伪装成普通 Chrome**（否则抖音把内嵌视图当未知客户端，卡在「加载中」）、**让播放器在窄面板里不被裁切**。除此之外不碰 DOM。

## 本地自检

```sh
node test/smoke-client.mjs   # 浏览器端：加载、注册两个 slot、渲染、租约→挂载→改UA→导航→释放
node test/smoke-host.mjs     # Host 端：路由、来源校验、真实 CLI 调用
```

Desktop 打包版没有独立 `node`，用应用自带运行时：

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
& "F:\app\DeepSeekHarnessDesktop\DeepSeek Harness.exe" test\smoke-client.mjs
```

## 已移除的功能

推荐/精选标签栏、收藏抽屉、账号（CLI 授权）抽屉、影院模式、页面结构改写、自动重载 —— 连同对应的 Host 接口（`login-*`、`qr`、`favorites`、`works`、`text`）一并删除。自检里有反向断言防止它们悄悄回来，恢复时记得同步删除断言。
