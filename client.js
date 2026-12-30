/**
 * Douyin bundle, browser half: the `抖音` entry in the left navigation and the
 * page it opens.
 *
 * The panel is a plain view of the site: it opens `https://www.douyin.com/`, and
 * every page after that is the site's own doing — its navigation, its search,
 * its player, its layout. Nothing is hidden and nothing is redirected.
 *
 * On Windows the client plugin owns one WebView2 view, even when its main
 * panel is not selected. The Electron fallback owns its `<webview>` in the
 * panel and adjusts the browser identity and player fit.
 */
window.__ModuleLoader__.load({
  id: 'dsh-douyin-webview',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React

    /** Client locale namespace owned by this plugin. */
    const NS = 'douyin'
    /** The id shared by the sidebar entry and the main panel it opens. */
    const PANEL_ID = 'douyin'
    /**
     * Where the panel opens on first use.
     *
     * The bare host is what a browser shows; Douyin's client-side router sends it
     * to 抖音精选, and that is now the wanted behaviour — this panel is a normal
     * view of the site, not a feed with a fixed landing page.
     */
    const HOME_URL = 'https://www.douyin.com/'
    /**
     * Storage identity for the guest's cookie jar.
     *
     * The desktop shell derives one partition per identity for the process
     * lifetime, so this string keeps one Douyin session across re-opens, and
     * keeps it apart from the right column's browser.
     */
    const GUEST_WORKSPACE = 'dsh-douyin-feed'
    /** How long to wait after a document loads before reading the video count. */
    const PROBE_MS = 9000
    const VERSION = '0.3.0-rc.2'

    const ZH = {
      panel: '抖音',
      feedOpening: '正在打开抖音…',
      feedLoading: '加载中…',
      feedReady: '页面已加载',
      feedShowWindow: '显示抖音窗口',
      feedWindowReady: '抖音在独立窗口中打开',
      feedWindowHidden: '抖音窗口已隐藏',
      feedReadyHidden: '页面已加载，窗口暂时隐藏',
      checkingVisibility: '正在确认窗口状态…',
      feedReadyCount: '检测到 {n} 个视频元素',
      feedNoVideo: '页面已打开，但暂时没检测到视频',
      feedAgentRefused: 'UA 没改掉，抖音可能会卡在「加载中」',
      feedHintsRefused: '客户端特征没改掉，抖音可能拒绝出流',
      feedFailed: '打开失败',
      feedReload: '刷新',
      feedRetry: '重试',
      feedUnsupported: '这个环境不能内嵌抖音',
      feedUnsupportedBody: '请在本机 DeepSeek Harness 桌面版主窗口打开面板，确认系统架构为 x64 或 ARM64。',
      feedFailedBody: '请检查网络连接后重试。',
      work: '返回工作',
      follow: '关注会话',
      following: '已关注',
      unfollow: '取消关注',
      confirm: '确认关注',
      noSession: '请先在左栏打开要关注的会话。',
      gone: '会话已关闭或归档，未跳转。',
      offline: '正在等待会话服务恢复…',
      navFailed: '暂时无法打开会话，请重试。',
      retryGo: '重试跳转',
      approval: '正在等待你的授权',
      question: '正在等待你的回答',
      taskFailed: '本轮执行出错',
      ended: '本轮已结束',
      handle: '前往处理',
      result: '查看结果',
      snooze: '{n} 分钟后提醒',
      ignore: '本次不再提醒',
      dismiss: '知道了',
      settings: '设置',
      autoFollow: '打开面板时自动关注正在运行的会话',
      remindAfter: '稍后提醒间隔',
      delay: '延迟分钟数（1–120）',
      savedLocal: '偏好保存在本机',
      memoryOnly: '本地存储不可用，仅本次生效',
      terminated: '网页进程已退出，请重新打开视图。',
      recovering: '正在恢复视图…',
      visible: '窗口已显示',
      invisible: '窗口已隐藏',
      unknown: '窗口状态未知',
      recheck: '重新检测',
      rest: '休息计时',
      free: '自由浏览',
      minutes: '{n} 分钟',
      custom: '自定义分钟数（1–180）',
      start: '开始计时',
      untilEnd: '休息到本轮结束',
      timeUp: '休息时间到了',
      extend: '再休息 5 分钟',
      check: '自检',
      hostStep: '宿主环境',
      componentStep: '原生组件',
      startStep: '进程启动',
      loadStep: '页面加载',
      missing: '缺少原生组件。请安装含当前系统和架构组件的完整包，然后重启 DSH。',
      busy: '已有抖音窗口占用配置。请关闭其他窗口后重试。',
      expired: '视图已失效，请重试以重新打开。',
      startFailed: '无法启动原生视图。请检查运行环境和组件执行权限，重启 DSH 后重试。',
      hostFailed: '无法连接插件服务，请确认使用本机 DSH 桌面版并重启应用。',
      playback: '加载完成不代表正在播放。没有画面时，请先显示窗口、点击视频并检查网络。',
      install: 'Windows 需要 WebView2，macOS 需要 14 或更高版本，Linux 需要 GTK4、WebKitGTK 6.0 和媒体解码器。浏览无需 CLI。',
      copy: '复制脱敏诊断',
      copied: '已复制',
      copyFailed: '无法复制，请手动复制',
      release: '立即释放视图',
      released: '视图已释放',
      reopen: '重新打开',
      policy: '切走后',
      keep: '保留视图',
      balanced: '延迟释放',
      save: '立即释放',
      cost: '保留视图会占用内存。释放保留登录数据，重新打开会丢失播放位置。',
    }

    const EN = {
      panel: 'Douyin',
      feedOpening: 'Opening Douyin…',
      feedLoading: 'Loading…',
      feedReady: 'Page loaded',
      feedShowWindow: 'Show Douyin window',
      feedWindowReady: 'Douyin opens in a separate window',
      feedWindowHidden: 'Douyin window hidden',
      feedReadyHidden: 'Page loaded, window temporarily hidden',
      checkingVisibility: 'Checking window visibility…',
      feedReadyCount: '{n} video elements detected',
      feedNoVideo: 'The page opened, but no video was detected yet',
      feedAgentRefused: 'The user agent was not replaced; Douyin may stay on 加载中',
      feedHintsRefused: 'Client hints were not replaced; Douyin may refuse the feed',
      feedFailed: 'Did not load',
      feedReload: 'Reload',
      feedRetry: 'Retry',
      feedUnsupported: 'This environment cannot embed Douyin',
      feedUnsupportedBody: 'Open the panel in the local DeepSeek Harness desktop window on x64 or ARM64.',
      feedFailedBody: 'Check your network connection and try again.',
      work: 'Back to work',
      follow: 'Follow session',
      following: 'Following',
      unfollow: 'Unfollow',
      confirm: 'Confirm',
      noSession: 'Open a conversation in the sidebar first.',
      gone: 'Session closed or archived. Stayed here.',
      offline: 'Waiting for the session service to reconnect…',
      navFailed: 'Could not open the conversation. Try again.',
      retryGo: 'Retry navigation',
      approval: 'Waiting for approval',
      question: 'Waiting for your answer',
      taskFailed: 'Turn ended with an error',
      ended: 'Turn ended',
      handle: 'Review request',
      result: 'View result',
      snooze: 'Remind in {n} min',
      ignore: 'Ignore this request',
      dismiss: 'Dismiss',
      settings: 'Settings',
      autoFollow: 'Follow the running conversation when opening this panel',
      remindAfter: 'Reminder interval',
      delay: 'Delay in minutes (1–120)',
      savedLocal: 'Preferences saved on this device',
      memoryOnly: 'Storage unavailable. Changes apply to this visit only.',
      terminated: 'The web process exited. Reopen the view.',
      recovering: 'Restoring view…',
      visible: 'Window visible',
      invisible: 'Window hidden',
      unknown: 'Window visibility unknown',
      recheck: 'Check again',
      rest: 'Break timer',
      free: 'No timer',
      minutes: '{n} min',
      custom: 'Custom minutes (1–180)',
      start: 'Start timer',
      untilEnd: 'Until this turn ends',
      timeUp: 'Break over',
      extend: '5 more minutes',
      check: 'Diagnostics',
      hostStep: 'Desktop host',
      componentStep: 'Native component',
      startStep: 'Process startup',
      loadStep: 'Page load',
      missing: 'Missing native component. Install the full package for this system and architecture, then restart DSH.',
      busy: 'The profile is in use. Close other Douyin windows and retry.',
      expired: 'The view expired. Retry to open it again.',
      startFailed: 'Could not start the native view. Check runtime dependencies and execute permissions, then restart DSH.',
      hostFailed: 'Plugin service unavailable. Restart the local DSH desktop app.',
      playback: 'Page load does not confirm playback. Show the window, click a video and check your connection.',
      install: 'Requires WebView2 on Windows, macOS 14+, or GTK4, WebKitGTK 6.0 and media codecs on Linux. No CLI needed.',
      copy: 'Copy safe diagnostics',
      copied: 'Copied',
      copyFailed: 'Copy manually',
      release: 'Release view now',
      released: 'View released',
      reopen: 'Reopen',
      policy: 'When leaving',
      keep: 'Keep view',
      balanced: 'Release after delay',
      save: 'Release immediately',
      cost: 'Keeping a view uses memory. Releasing keeps login data but loses playback position.',
    }

    const CSS = `
.dy-root { container-type: inline-size; display: flex; flex-direction: column; height: 100%; min-height: 0; color: var(--dsw-alias-label-primary); font-size: var(--dsh-content-font-size, 14px); }
.dy-bar { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; box-sizing: border-box;
  max-height: 52%; overflow: auto;
  padding: 6px clamp(10px, 2vw, 16px);
  border-bottom: 1px solid var(--dsw-alias-border-l1); }
/* The Windows shell already pads the frame by the titlebar height, and also
   publishes that same height as --dsh-frame-top-clearance. Padding by the
   variable there would count it twice, which is the empty band above this bar.
   Only macOS needs it: there the content really does reach the window top. */
html[data-platform='darwin'] .dy-bar { padding-top: calc(var(--dsh-frame-top-clearance, 0px) + 6px); }
.dy-state { font-size: 12px; color: var(--dsw-alias-label-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.dy-state[data-tone='err'] { color: var(--dsw-alias-label-danger, #d9534f); }
.dy-spacer { flex: 1; min-width: 0; }
.dy-mini { appearance: none; cursor: pointer; font: inherit; font-size: 12px; height: 24px; padding: 0 9px; display: inline-flex;
  align-items: center; text-decoration: none; border-radius: var(--dsw-radius-sm, 6px); flex: none;
  border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-secondary); }
.dy-mini[disabled] { opacity: .55; cursor: default; }
.dy-bar .dy-state { flex: 0 1 auto; max-width: 100%; }
.dy-controls { display: contents; }
.dy-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; flex: 1 0 100%; order: 1;
  min-width: 0; font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.dy-row > span { max-width: 100%; }
.dy-row.dy-notice { border-inline-start: 3px solid var(--dsw-alias-brand-primary, #3764cc); padding-inline-start: 10px; box-sizing: border-box; }
.dy-row.dy-info { order: 2; color: var(--dsw-alias-label-secondary); }
.dy-row input { width: 62px; }
.dy-row input, .dy-row select { font: inherit; color: inherit; background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 5px; padding: 2px 5px; }
.dy-mini[aria-expanded=true], .dy-mini.dy-primary { background: var(--dsw-alias-button-primary-fill, #315ed0);
  color: var(--dsw-alias-label-primary-foreground, white); }
.dy-clock { font-variant-numeric: tabular-nums; }
.dy-mini.dy-icon { width: 26px; padding: 0; justify-content: center; border-color: transparent; }
.dy-preferences { border-top: 1px solid var(--dsw-alias-border-l1, #ddd); padding-block: 9px; gap: 10px 18px; }
.dy-preferences label { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.dy-preferences input[type='checkbox'] { width: 15px; height: 15px; margin: 0; accent-color: var(--dsw-alias-brand-primary, #315ed0); }
.dy-preferences small { flex-basis: 100%; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dy-row.dy-notice { order: 1; }
.dy-row:not(.dy-notice) { order: 2; }
.dy-row.dy-notice > span { flex: 1 1 150px; }
.dy-bar .dy-ok { display: inline-flex; align-items: center; gap: 6px; }
.dy-ok::before { content: ''; background: var(--dsw-alias-label-success, #239567); width: 7px; height: 7px; border-radius: 50%; flex: none; }
@container (max-width: 440px) {
  .dy-bar { gap: 4px; padding-inline: 7px; }
  .dy-bar .dy-mini { padding-inline: 5px; }
  .dy-bar .dy-ok { font-size: 0; gap: 0; }
  .dy-row.dy-notice > span { flex-basis: 100%; }
}
.dy-mini:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
@media (hover: hover) {
  .dy-mini:not([disabled]):hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
}
.dy-stage { position: relative; flex: 1; min-height: 0; background: #000; }
.dy-stage > webview { position: absolute; inset: 0; display: flex; width: 100%; height: 100%; border: 0; }
.dy-fallback { position: absolute; inset: 0; z-index: 2; display: flex; flex-direction: column; align-items: center; overflow: auto;
  justify-content: center; gap: 12px; padding: 28px; text-align: center; background: var(--dsw-alias-bg-layer-1); }
.dy-fallback h3 { margin: 0; font-size: 15px; font-weight: 600; }
.dy-fallback p { margin: 0; max-width: 460px; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; }
.dy-cta { appearance: none; border: 0; cursor: pointer; font: inherit; font-size: 13px; font-weight: 500; height: 32px; padding: 0 16px;
  color: var(--dsw-alias-label-primary-foreground); background: var(--dsw-alias-button-primary-fill); border-radius: var(--dsw-radius-md, 8px); }
.dy-cta:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
`

    // ─── guest identity ─────────────────────────────────────────────────────

    /** Used only when the renderer reports no Chromium version at all. */
    const FALLBACK_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

    /**
     * The browser agent this panel's guest should send.
     *
     * The renderer's own agent carries the application's product tokens
     * (`DeepSeek Harness/…`, `Electron/…`); Douyin answers that one with a shell
     * that never leaves 加载中 (measured). The agent is therefore **rebuilt**
     * from the platform and Chromium version rather than trimmed: the app's
     * token shape is not something this bundle controls, and one leftover token
     * means no override at all — which is silent and looks like a stuck page.
     * @returns {string} a Chrome-shaped agent.
     */
    function browserAgent() {
      const base = typeof navigator === 'object' && navigator ? String(navigator.userAgent || '') : ''
      const chromium = /Chrome\/([\d.]+)/.exec(base)
      if (!chromium) return FALLBACK_AGENT
      const platform = /\(([^)]*)\)/.exec(base)?.[1] ?? 'Windows NT 10.0; Win64; x64'
      const agent = `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromium[1]} Safari/537.36`
      return /Harness|Electron/i.test(agent) ? FALLBACK_AGENT : agent
    }

    /**
     * The script injected into the guest on every document.
     *
     * The page is left as Douyin builds it — this panel is a plain browser view,
     * so no navigation entry, search box or card layout is removed. Two things
     * still need code:
     *
     * 1. **Client identity.** `webContents.setUserAgent()` rewrites the UA
     *    *string*, but `navigator.userAgentData` and the `Sec-CH-UA` client
     *    hints keep announcing the application brand. Douyin reads those, so a
     *    page that still reports them is treated as an unknown client and parks
     *    the feed on 加载中. Both are redefined here to match the agent.
     * 2. **Player fit.** A panel is narrower than a desktop window, and the
     *    player's fixed-size wrappers crop the video there. Capping those
     *    ancestors and switching the video to `contain` keeps the whole frame
     *    visible without moving anything else on the page.
     *
     * The pass is guarded by a document-level flag, because `dom-ready` fires
     * more than once and each injection must not stack.
     * @param {string} agent - the agent the guest should report.
     * @returns {string} a self-contained script body.
     */
    function tidyScript(agent) {
      return `(function () {
  var UA = ${JSON.stringify(agent)};
  try {
    Object.defineProperty(navigator, 'userAgent', { get: function () { return UA; }, configurable: true });
  } catch (e) {}
  try {
    var m = /Chrome\\/(\\d+)/.exec(UA);
    var major = m ? m[1] : '140';
    var brands = [
      { brand: 'Chromium', version: major },
      { brand: 'Google Chrome', version: major },
      { brand: 'Not?A_Brand', version: '24' }
    ];
    var data = {
      brands: brands,
      mobile: false,
      platform: 'Windows',
      getHighEntropyValues: function () {
        return Promise.resolve({
          architecture: 'x86', bitness: '64', model: '', platform: 'Windows',
          platformVersion: '15.0.0', uaFullVersion: major + '.0.0.0', fullVersionList: brands
        });
      },
      toJSON: function () { return { brands: brands, mobile: false, platform: 'Windows' }; }
    };
    Object.defineProperty(navigator, 'userAgentData', { get: function () { return data; }, configurable: true });
  } catch (e) {}

  var FLAG = '__dshDouyinFit';
  function fit() {
    var video = document.querySelector('video');
    if (!video) return;
    var node = video.parentElement;
    var guard = 0;
    while (node && node !== document.body && guard < 8) {
      node.style.setProperty('max-width', '100%', 'important');
      node.style.setProperty('max-height', '100%', 'important');
      node = node.parentElement;
      guard += 1;
    }
    video.style.setProperty('object-fit', 'contain', 'important');
  }

  fit();
  setTimeout(fit, 600);
  setTimeout(fit, 1800);
  setTimeout(fit, 4500);
  window[FLAG] = fit;
  return true;
})();`
    }

    // ─── feed ───────────────────────────────────────────────────────────────

    function douyinPageUrl(value) {
      if (typeof value !== 'string' || value.length > 4096) return null
      try {
        const url = new URL(value)
        if (url.origin !== 'https://www.douyin.com' && url.origin !== 'https://douyin.com') return null
        return url.username || url.password ? null : url
      } catch {
        return null
      }
    }

    // Only replay known standalone routes, without carrying query parameters,
    // login redirects or fragments across visits. A numeric modal_id is the
    // exception: it can be converted to a public video route, without a query.
    function resumeAddress(value) {
      const url = douyinPageUrl(value)
      if (!url) return null
      const path = url.pathname.replace(/\/$/, '') || '/'
      if (/^\/(?:video|note)\/\d{1,24}$/.test(path)) return url.origin + path
      const author = /^\/user\/[A-Za-z0-9_-]{1,160}$/.test(path)
      const feed = /^(?:\/|\/(?:jingxuan|recommend|follow))$/.test(path)
      const search = /^\/search\/[^/]{1,300}$/.test(path)
      if (feed || author || search) {
        const ids = url.searchParams.getAll('modal_id')
        if (ids.length === 1 && /^\d{1,24}$/.test(ids[0])) return HOME_URL + 'video/' + ids[0]
      }
      if (search) {
        // Reject escaped separators or control characters in a search route.
        try {
          if (/[/\\\x00-\x1f\x7f]/.test(decodeURIComponent(path.slice('/search/'.length)))) return null
        } catch {
          return null
        }
      }
      return author || search || (feed && path !== '/') ? url.origin + path : null
    }

    /**
     * The whole panel body: one guest, with an optional resume URL.
     *
     * The guest is created the way the desktop shell allows: reserve a lease
     * over `dshDesktop.browser`, mount a `<webview>` on `about:blank#<lease>`,
     * and only then navigate. The shell rewrites every webview preference at
     * attach time, so the agent is set on the live guest as well as on the tag.
     * @param {{ t: any, resume: { url: string | null } }} props - props.
     * @returns {any} the panel body.
     */
    function FeedTab({ t, resume, work }) {
      const hostRef = useRef(null)
      const guestRef = useRef(null)
      const reloadableRef = useRef(false)
      const reloadingRef = useRef(false)
      const [phase, setPhase] = useState('opening')
      const [videos, setVideos] = useState(null)
      const [guestAgent, setGuestAgent] = useState('')
      const [guestHints, setGuestHints] = useState('')
      const [attempt, setAttempt] = useState(0)

      /** Run a script in the guest; a refused injection is not a failure. */
      const run = useCallback((code) => {
        const guest = guestRef.current
        if (!guest || typeof guest.executeJavaScript !== 'function') return Promise.resolve(null)
        try {
          return Promise.resolve(guest.executeJavaScript(code, true)).catch(() => null)
        } catch {
          return Promise.resolve(null)
        }
      }, [])

      const probe = useCallback(() => {
        void run('document.querySelectorAll("video").length').then((count) => {
          if (typeof count === 'number') setVideos(count)
        })
      }, [run])

      /** Read back what the guest really reports, so a refused override is visible. */
      const probeIdentity = useCallback(() => {
        void run('JSON.stringify({ ua: navigator.userAgent, hints: navigator.userAgentData ? navigator.userAgentData.brands.map(function (b) { return b.brand; }).join(",") : "" })')
          .then((value) => {
            if (typeof value !== 'string' || !value) return
            try {
              const parsed = JSON.parse(value)
              setGuestAgent(String(parsed.ua ?? ''))
              setGuestHints(String(parsed.hints ?? ''))
            } catch {
              // A page that cannot answer simply keeps the last reading.
            }
          })
      }, [run])

      // Mount the guest once per attempt.
      useEffect(() => {
        const host = hostRef.current
        const bridge = typeof window === 'object' && window ? window.dshDesktop?.browser : undefined
        if (!host || typeof bridge?.acquire !== 'function') {
          setPhase('unsupported')
          return undefined
        }

        let disposed = false
        let lease
        let element
        let navigated = false
        let activeLoad = null
        const timers = []

        const fail = () => {
          if (disposed) return
          reloadableRef.current = false
          reloadingRef.current = false
          setPhase('failed')
        }

        function remember(url) {
          const address = resumeAddress(url)
          if (activeLoad?.restore) activeLoad.address = address
          else resume.url = address
        }

        function returnHome(load) {
          if (disposed || activeLoad !== load || !load.restore) return
          // A later commit or another visit must not lose its address.
          if (resume.url === load.url) resume.url = null
          void navigate(HOME_URL)
        }

        async function navigate(url, restore = false) {
          if (disposed || !element || !navigated) return
          const load = { url, restore }
          activeLoad = load
          setPhase('loading')
          setVideos(null)
          try {
            await element.loadURL(url)
            if (disposed || activeLoad !== load) return
            if (restore && 'address' in load) resume.url = load.address
            activeLoad = null
            setPhase('ready')
          } catch (error) {
            if (disposed || activeLoad !== load) return
            // A newer navigation can abort this load. Never override it with Home.
            if (error?.errno === -3 || String(error?.code ?? error).includes('ERR_ABORTED')) {
              activeLoad = null
              return
            }
            if (restore) returnHome(load)
            else {
              activeLoad = null
              fail()
            }
          }
        }

        /** Apply the in-page identity and layout fix to the current document. */
        const tidy = () => {
          if (disposed || !element) return
          // The script schedules its own passes and marks the document, so a
          // repeated injection re-runs the sweep instead of adding another one.
          void run(tidyScript(browserAgent()))
        }

        const mount = async () => {
          try {
            const reservation = await bridge.acquire(GUEST_WORKSPACE)
            if (disposed) {
              void Promise.resolve(bridge.release(reservation.lease)).catch(() => {})
              return
            }
            lease = reservation.lease
            const guest = document.createElement('webview')
            guest.className = 'dy-webview'
            guest.setAttribute('name', reservation.lease)
            guest.setAttribute('partition', reservation.partition)
            guest.setAttribute('allowpopups', '')
            guest.setAttribute('useragent', browserAgent())
            guest.setAttribute('src', `about:blank#${reservation.lease}`)

            guest.addEventListener('dom-ready', () => {
              if (disposed) return
              if (!navigated) {
                navigated = true
                // Before the first Douyin request, so the site sees this agent.
                try {
                  guest.setUserAgent(browserAgent())
                } catch {
                  // A refused override still leaves a working, if plainer, guest.
                }
                try {
                  guest.clearHistory()
                } catch {
                  // Cosmetic only: the bootstrap document stays in history.
                }
                const previous = resumeAddress(resume.url)
                if (!previous) resume.url = null
                void navigate(previous ?? HOME_URL, Boolean(previous))
                // Read the video count once the page settles, to report it. The
                // page is never reloaded on the strength of that reading: this is
                // a browser, and a browser does not refresh itself.
                timers.push(setTimeout(() => {
                  probe()
                  probeIdentity()
                }, PROBE_MS))
                return
              }
              reloadableRef.current = true
              if (!activeLoad && !reloadingRef.current) setPhase((current) => (current === 'failed' ? current : 'ready'))
              tidy()
              probe()
              probeIdentity()
            })

            guest.addEventListener('did-stop-loading', () => {
              if (disposed || !reloadingRef.current) return
              reloadingRef.current = false
              setPhase((current) => (current === 'loading' ? 'ready' : current))
            })

            // did-navigate is main-frame only; in-page navigation also comes
            // from iframes, so only the latter needs the isMainFrame check.
            guest.addEventListener('did-navigate', ({ url, httpResponseCode }) => {
              if (disposed || !navigated || url?.startsWith('about:blank')) return
              if (httpResponseCode >= 400 || !douyinPageUrl(url)) {
                if (activeLoad?.restore) returnHome(activeLoad)
                else resume.url = null
                return
              }
              remember(url)
            })

            guest.addEventListener('did-navigate-in-page', (event) => {
              if (disposed || !event?.isMainFrame) return
              if (navigated && !event.url?.startsWith('about:blank')) remember(event.url)
              tidy()
            })

            guest.addEventListener('did-fail-load', (event) => {
              // loadURL also rejects on did-fail-load. Only its promise handles
              // explicit requests so their failure cannot start two fallbacks.
              if (!disposed && !activeLoad && event?.isMainFrame && event.errorCode !== -3) {
                fail()
              }
            })

            // The shell denies every popup and reports the URL back here. Without
            // this subscription a click on a video simply does nothing.
            if (typeof bridge.onOpenRequested === 'function') {
              const off = bridge.onOpenRequested(reservation.lease, (url) => {
                if (!disposed && typeof url === 'string' && url.startsWith('https://')) void navigate(url)
              })
              timers.push({ unref: () => { try { off?.() } catch { /* already gone */ } } })
            }

            element = guest
            guestRef.current = guest
            host.appendChild(guest)
          } catch {
            fail()
          }
        }

        void mount()

        return () => {
          disposed = true
          activeLoad = null
          reloadableRef.current = false
          reloadingRef.current = false
          guestRef.current = null
          for (const timer of timers) {
            if (typeof timer === 'number') clearTimeout(timer)
            else timer?.unref?.()
          }
          if (element?.parentNode) element.parentNode.removeChild(element)
          element = undefined
          if (lease !== undefined) {
            const released = lease
            lease = undefined
            void Promise.resolve(bridge.release(released)).catch(() => {})
          }
        }
        // resume has stable window scope. A URL update must never remount the guest.
      }, [attempt, probe, probeIdentity, run, resume])

      /**
       * Hand keyboard focus back to the guest.
       *
       * Douyin's own shortcuts (space to pause, arrows to switch) only work while
       * the guest holds focus. Every control in this bar takes focus away from it,
       * so without this a click on a button would leave space re-pressing it.
       */
      const focusGuest = useCallback(() => {
        const guest = guestRef.current
        if (!guest || typeof guest.focus !== 'function') return
        try {
          guest.focus()
        } catch {
          // A guest that refuses focus simply keeps the previous behaviour.
        }
      }, [])

      function reloadCurrent() {
        const guest = guestRef.current
        if (!guest || !reloadableRef.current || reloadingRef.current) return
        try {
          if (guest.isLoadingMainFrame()) return
          reloadingRef.current = true
          setPhase('loading')
          setVideos(null)
          guest.reload()
          focusGuest()
        } catch {
          reloadableRef.current = false
          reloadingRef.current = false
          setPhase('failed')
        }
      }

      /**
       * True when the guest still announces the application's own product
       * tokens: Douyin then parks the feed on 加载中 and the page never wires up
       * its own controls, which looks like "nothing responds".
       */
      const agentRefused = guestAgent !== '' && /Harness|Electron/i.test(guestAgent)
      const hintsRefused = guestHints !== '' && /Harness|Electron/i.test(guestHints)

      const state = agentRefused
        ? t('feedAgentRefused')
        : hintsRefused
          ? t('feedHintsRefused')
          : phase === 'ready' && videos !== null && videos > 0
            ? t('feedReadyCount').replace('{n}', String(videos))
            : phase === 'ready'
              ? videos === 0 ? t('feedNoVideo') : t('feedReady')
              : phase === 'loading'
                ? t('feedLoading')
                : phase === 'unsupported' ? t('feedUnsupported')
                : phase === 'failed'
                  ? t('feedFailed')
                  : t('feedOpening')

      const fallback = phase === 'unsupported' || phase === 'failed'
        ? h(
          'div',
          { className: 'dy-fallback' },
          h('h3', null, phase === 'unsupported' ? t('feedUnsupported') : t('feedFailed')),
          h('p', null, phase === 'unsupported' ? t('feedUnsupportedBody') : t('feedFailedBody')),
          h(DiagnosticCopy, { t, report: 'dsh-douyin / ' + VERSION + ' / ' + (phase === 'unsupported' ? 'UNSUPPORTED' : 'GUEST_FAILED') }),
          phase === 'failed'
            ? h('button', { className: 'dy-cta', type: 'button', onClick: () => setAttempt((n) => n + 1) }, t('feedRetry'))
            : null,
        )
        : null

      return h(
        'div',
        { className: 'dy-root' },
        h('style', null, CSS),
        h(
          'div',
          { className: 'dy-bar' },
          h('span', {
            className: 'dy-state',
            role: 'status',
            'aria-live': 'polite',
            'data-tone': phase === 'failed' || agentRefused || hintsRefused ? 'err' : undefined,
          }, state),
          h('span', { className: 'dy-spacer' }),
          window.dshDesktop?.browser && h(WorkTools, { t, work }),
          h('button', {
            className: 'dy-mini',
            type: 'button',
            disabled: phase !== 'ready',
            onClick: reloadCurrent,
          }, t('feedReload')),
        ),
        h(
          'div',
          { className: 'dy-stage', ref: hostRef },
          fallback,
        ),
      )
    }

    // Keep the native view across main-slot unmounts. The component supplies
    // Windows geometry or Linux independent-window visibility intent.
    const desktopPlatform = window.dshDesktop?.browser && (navigator.platform || '')
    const separateMode = /^Linux/i.test(desktopPlatform || '') ? 'linux'
      : /^Mac/i.test(desktopPlatform || '') ? 'darwin' : undefined
    const nativeDesktop = separateMode || /^Win/i.test(desktopPlatform || '')

    function button(label, onClick, props) {
      return h('button', { type: 'button', className: 'dy-mini', onClick, ...props }, label)
    }

    function iconButton(label, path, onClick, props) {
      return button(h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: path })), onClick, { className: 'dy-mini dy-icon', title: label, 'aria-label': label, ...props })
    }

    // Persist explicitly allowed preferences only. Never store session or request identifiers.
    function createPreferences() {
      const key = 'dsh-douyin:preferences:v1'
      const validMinutes = (n, limit) => Number.isInteger(n) && n >= 1 && n <= limit
      function normalize(value) {
        return {
          policy: ['keep', 'balanced', 'save'].includes(value?.policy) ? value.policy : 'keep',
          delay: validMinutes(value?.delay, 120) ? value.delay : 10,
          duration: validMinutes(value?.duration, 180) ? value.duration : 5,
          snooze: value?.snooze === 5 ? 5 : 1,
          autoFollow: value?.autoFollow === true,
        }
      }
      let current = normalize()
      let persistent = false
      try {
        current = normalize(JSON.parse(window.localStorage.getItem(key)))
        persistent = true
      } catch { /* A missing storage service must not disable browsing. */ }
      return {
        read: () => current,
        persistent: () => persistent,
        change(patch) {
          current = normalize({ ...current, ...patch })
          try {
            window.localStorage.setItem(key, JSON.stringify(current))
            persistent = true
          } catch { persistent = false }
          return current
        },
      }
    }

    // Optional Cordis services. Older desktops still get the timer and browser.
    function workServices(ctx) {
      const work = { listeners: new Set(), preferences: createPreferences() }
      function bind(names, key, read) {
        ctx.inject?.(names, scope => {
          scope.effect(() => {
            work[key] = read(scope)
            for (const notify of work.listeners) notify()
            return () => {
              delete work[key]
              for (const notify of work.listeners) notify()
            }
          }, 'dsh-douyin: ' + key)
        })
      }
      bind(['layout'], 'layout', scope => scope.layout)
      bind(['sessions', 'workspaces', 'uiSession:sessionStatus', 'uiWorkspace'], 'sessions', scope => ({
        list: scope.sessions.list, spaces: scope.workspaces.list,
        status: scope.get('uiSession:sessionStatus'), navigation: scope.uiWorkspace,
      }))
      return work
    }

    // One visit owns one opt-in watch. Keep only the id, status flags and
    // dismissed interaction keys. Never read conversation content or answer.
    function createWatch(work) {
      let id, running, completion, dismissed, unread, deferred
      let autoPending = work.preferences.read().autoFollow, initialSession
      const ignored = new Set()
      function read() {
        const api = work.sessions
        const back = typeof work.layout?.selectPanel === 'function'
        const fallback = { back, id, unavailable: id ? 'offline' : null }
        try {
          if (!api || typeof api.navigation?.openSession !== 'function' ||
              [api.list, api.spaces, api.status].some(store => typeof store?.subscribe !== 'function')) return fallback
          const list = api.list.getSnapshot()
          if (list.phase !== 'ready') return fallback
          const current = id || list.ids.find(key => list.byId[key]?.retainedBy?.mainView > 0)
          // The status and archive feeds can arrive after the session list.
          // Only the first main view of this visit may opt in automatically.
          if (autoPending) {
            initialSession ??= current
            if (!current || current !== initialSession) autoPending = false
          }
          const spaces = api.spaces.getSnapshot()
          const archived = spaces.archivedSessionIds
          // DSH retains phase=ready and the old archive list during a reconnect.
          // Older hosts may provide the archive list without phase or state.
          if (!Array.isArray(archived) || (spaces.phase !== undefined && spaces.phase !== 'ready') ||
              spaces.state === 'loading' || spaces.state === 'error') return fallback
          const row = list.byId[current]
          if (!row || !list.ids.includes(current) || archived.includes(current) || row.parentId) {
            autoPending = false
            return { back, id, supported: true, unavailable: id ? 'gone' : null }
          }
          const state = api.status.getSnapshot().get(current)
          if (!state) return fallback
          // Decide once per visit. Later session changes cannot silently retarget a watch.
          if (autoPending && typeof state.running === 'boolean') {
            autoPending = false
            if (state.running) id = current
          }
          const base = { back, supported: true, candidate: current, name: row.displayTitle || current, id }
          if (!id) return base
          if (state.running === true && running !== true) completion = dismissed = false
          if (running === true && state.running === false) completion = true
          else if (unread && !state.completionUnread) completion = false
          unread = state.completionUnread
          if (typeof state.running === 'boolean') running = state.running
          if (state.completionFailed && completion && dismissed === 'ended') dismissed = false
          const pending = state.pendingInteraction
          const request = pending && pending.sessionId === id && pending.key
          if (deferred && (request !== deferred.key || Date.now() >= deferred.until)) deferred = null
          let notice = completion && !dismissed ? (state.completionFailed ? 'taskFailed' : 'ended') : null
          if (request) {
            notice = pending.kind === 'approval' ? 'approval' : 'question'
            if (ignored.has(request) || deferred) notice = null
          }
          return { ...base, notice, request, running, wakeAt: deferred?.until }
        } catch { return fallback }
      }
      function follow(candidate) {
        autoPending = false
        if (candidate && candidate !== read().candidate) return
        id = candidate
        running = completion = dismissed = unread = deferred = undefined
        ignored.clear()
      }
      function go() {
        const target = read()
        if (id && target.candidate !== id) return false
        if (id) work.sessions.navigation.openSession(id)
        else if (target.back) work.layout.selectPanel(null)
        else return false
        return true
      }
      function subscribe(update) {
        let subscriptions = []
        function reconnect() {
          for (const off of subscriptions) off()
          subscriptions = []
          const api = work.sessions
          if (api) {
            for (const source of [api.list, api.spaces, api.status]) {
              if (typeof source?.subscribe === 'function') subscriptions.push(source.subscribe(update))
            }
          }
          update()
        }
        work.listeners.add(reconnect)
        reconnect()
        return () => {
          work.listeners.delete(reconnect)
          for (const off of subscriptions) off()
        }
      }
      return { read, follow, go, subscribe, dismiss(state, minutes) {
        if (!state.request) dismissed = state.notice
        else if (minutes) deferred = { key: state.request, until: Date.now() + minutes * 60000 }
        else ignored.add(state.request)
      } }
    }

    function Preferences({ t, prefs, change, persistent, panel, phase }) {
      const [delay, setDelay] = useState(String(prefs.delay))
      return h('div', { className: 'dy-row dy-preferences', role: 'group', 'aria-label': t('settings') },
        h('label', null, h('input', { type: 'checkbox', checked: prefs.autoFollow,
          onChange: e => change({ autoFollow: e.target.checked }) }), t('autoFollow')),
        h('label', null, t('remindAfter'), h('select', { value: prefs.snooze,
          onChange: e => change({ snooze: Number(e.target.value) }) },
          ...[1, 5].map(n => h('option', { key: n, value: n }, t('minutes').replace('{n}', n))))),
        panel && h('label', null, t('policy'), h('select', { value: prefs.policy,
          onChange: e => change({ policy: e.target.value }) },
          ...['keep', 'balanced', 'save'].map(key => h('option', { value: key, key }, t(key))))),
        panel && prefs.policy === 'balanced' && h('label', null, t('delay'),
          h('input', { type: 'number', min: 1, max: 120, value: delay,
            onChange(e) {
              setDelay(e.target.value)
              const n = Number(e.target.value)
              if (Number.isInteger(n) && n >= 1 && n <= 120) change({ delay: n })
            },
            onBlur: () => setDelay(String(prefs.delay)) })),
        panel && !['released', 'failed'].includes(phase) && button(t('release'), panel.release),
        h('small', null, panel && t('cost'), ' ', t(persistent ? 'savedLocal' : 'memoryOnly')))
    }

    function WorkTools({ t, work, panel, phase, error, hidden }) {
      const [watch] = useState(() => createWatch(work))
      const [state, setState] = useState(watch.read)
      const [prefs, setPrefs] = useState(work.preferences.read)
      const [menu, setMenu] = useState('')
      const [custom, setCustom] = useState(String(prefs.duration))
      const [deadline, setDeadline] = useState(null)
      const [now, setNow] = useState(Date.now)
      const [navFailed, setNavFailed] = useState(false)
      const update = () => setState(watch.read())
      const change = patch => setPrefs(work.preferences.change(patch))
      useEffect(() => watch.subscribe(() => {
        // A failed navigation is transient, not a property of the session.
        setNavFailed(false)
        update()
      }), [watch])
      // Re-read the live request on expiry instead of replaying a stale notice.
      useEffect(() => {
        if (!state.wakeAt) return
        const timer = setTimeout(update, Math.max(0, state.wakeAt - Date.now()))
        return () => clearTimeout(timer)
      }, [watch, state.wakeAt])
      useEffect(() => {
        if (deadline === 'turn' && state.running === false) setDeadline(0)
      }, [deadline, state.running])
      const seconds = typeof deadline === 'number' ? Math.max(0, Math.ceil((deadline - now) / 1000)) : null
      useEffect(() => {
        if (!seconds) return
        const timer = setTimeout(() => setNow(Date.now()), Math.min(1000, Math.max(0, deadline - Date.now())))
        return () => clearTimeout(timer)
      }, [deadline, now])
      function start(minutes, remember = false) {
        const time = Date.now()
        if (remember) {
          change({ duration: minutes })
          setCustom(String(minutes))
        }
        setNow(time)
        setDeadline(minutes === 'turn' ? 'turn' : minutes ? time + minutes * 60000 : null)
        setMenu('')
      }
      function choose(id) {
        watch.follow(id)
        setNavFailed(false)
        if (deadline === 'turn') start(0)
        setMenu('')
        update()
      }
      const toggle = key => () => setMenu(menu === key ? '' : key)
      const timedOut = seconds === 0 || (deadline === 'turn' && state.running === false)
      const clock = seconds ? String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
        : deadline === 'turn' && state.running ? t('untilEnd') : t('rest')
      const duration = Number(custom)
      const valid = Number.isInteger(duration) && duration >= 1 && duration <= 180
      const { id, name, notice, unavailable, request } = state
      const go = () => {
        setNavFailed(false)
        try { if (!watch.go()) update() }
        catch { setNavFailed(true); update() }
      }
      const primary = { className: 'dy-mini dy-primary' }
      const dismiss = minutes => { watch.dismiss(state, minutes); update() }
      const noticeRow = (message, ...actions) => h('div', { className: 'dy-row dy-notice' },
        h('span', { role: 'status' }, message), ...actions)
      const showCheck = panel && phase !== 'failed' && (menu === 'check' || error)
      return h('div', { className: 'dy-controls', onKeyDown(e) {
        if (e.key === 'Escape' && menu) { e.stopPropagation(); setMenu('') }
      } },
        (state.supported || id) && button(t(id ? 'following' : 'follow'), toggle('follow'), { 'aria-expanded': menu === 'follow', title: name }),
        button(clock, toggle('rest'), { className: 'dy-mini dy-clock', 'aria-expanded': menu === 'rest', title: t('rest') }),
        state.back && !notice && !unavailable && !timedOut && !navFailed && button(t('work'), go),
        panel && iconButton(t('check'), 'M3 12h4l3-8 4 16 3-8h4', toggle('check'), { 'aria-expanded': !!showCheck }),
        iconButton(t('settings'), 'M3 7h5m4 0h9M3 17h10m4 0h4M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
          toggle('settings'), { 'aria-expanded': menu === 'settings' }),
        unavailable && noticeRow(t(unavailable), button(t('unfollow'), () => choose(undefined))),
        navFailed && !unavailable && noticeRow(t('navFailed'), button(t('retryGo'), go),
          button(t('dismiss'), () => setNavFailed(false))),
        notice && noticeRow(name + ' · ' + t(notice),
          button(t(request ? 'handle' : 'result'), go, primary),
          request && button(t('snooze').replace('{n}', prefs.snooze), () => dismiss(prefs.snooze)),
          button(t(request ? 'ignore' : 'dismiss'), () => dismiss())),
        timedOut && noticeRow(t('timeUp'),
          !notice && !unavailable && (id || state.back) && button(t('work'), go, primary),
          button(t('extend'), () => start(5)), button(t('free'), () => start(0))),
        menu === 'follow' && !unavailable && h('div', { className: 'dy-row' },
          h('span', null, name || t('noSession')),
          id ? button(t('unfollow'), () => choose(undefined))
            : state.candidate && button(t('confirm'), () => choose(state.candidate), primary)),
        menu === 'rest' && h('div', { className: 'dy-row' },
          button(t('free'), () => start(0)),
          ...[5, 10].map(n => button(t('minutes').replace('{n}', n), () => start(n, true), { key: n })),
          h('label', null, t('custom'), ' ', h('input', { type: 'number', min: 1, max: 180, value: custom,
            onChange: event => setCustom(event.target.value) })),
          button(t('start'), () => start(duration, true), { disabled: !valid }),
          id && state.running && !unavailable && button(t('untilEnd'), () => start('turn'))),
        menu === 'settings' && h(Preferences, { t, prefs, change, persistent: work.preferences.persistent(), panel, phase }),
        showCheck && h(DiagnosticDetails, { t, panel, phase, error, hidden, prefs }))
    }

    function createNativePanel(preferences) {
      const opening = { phase: 'opening', error: '' }
      const loading = { phase: 'loading', error: '' }
      const ready = { phase: 'ready', error: '' }
      const readyHidden = { ...ready, hidden: true }
      const checkingVisibility = { ...ready, checking: true }
      let snapshot = opening
      let target = null
      let session = null
      let overlayObserver = null
      let overlayBlocked = false
      let resizeObserver
      let frame
      let recoveryTimer
      let recovered = false
      let observing = false
      let releaseTimer
      let arch = 'unknown'

      function publish(next) {
        if (next === snapshot) return
        snapshot = next
        target?.onState(next)
      }

      async function request(panel, action, bounds) {
        const response = await fetch('/douyin-plugin/api/panel', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-dsh-douyin': 'panel' },
          body: JSON.stringify({ id: panel.id, action, bounds, mode: separateMode }),
          keepalive: action === 'close',
          signal: AbortSignal.timeout(12000),
        })
        const data = await response.json()
        if (panel === session && ['x64', 'arm64'].includes(data.arch)) arch = data.arch
        if (!response.ok || !data.ok) {
          const code = data.code || ({ 410: 'EXPIRED', 409: 'BUSY', 501: 'UNSUPPORTED' })[response.status]
          throw Object.assign(new Error('Native panel request failed'), { code })
        }
        if (panel.state !== data.state) panel.changedAt = Date.now()
        panel.state = data.state
        panel.visible = data.visible
        if (data.loadError === 'WEB_PROCESS_TERMINATED') {
          throw Object.assign(new Error('Web process exited'), { code: 'WEB_PROCESS_TERMINATED' })
        }
        panel.loadError = data.loadError ? 'LOAD_FAILED' : ''
        if (action !== 'close' && panel.state !== 'ready' && Date.now() - panel.changedAt >= 30000) {
          const code = ['attached', 'loading'].includes(panel.state) ? 'LOAD_FAILED' : 'START_FAILED'
          throw Object.assign(new Error('Native view timed out'), { code })
        }
      }

      function claimTitle(panel) {
        panel.previousTitle = document.title
        document.title = panel.title
        // The shell can project a different title while a slow native startup
        // is still finding its owner window. Hold the handshake only until attach.
        const observer = new MutationObserver(() => {
          if (document.title === panel.title) return
          panel.previousTitle = document.title
          document.title = panel.title
        })
        observer.observe(document.head, { childList: true, subtree: true, characterData: true })
        panel.titleObserver = observer
      }

      function restoreTitle(panel) {
        if (!panel.titleObserver) return
        panel.titleObserver.disconnect()
        panel.titleObserver = null
        if (document.title === panel.title) document.title = panel.previousTitle
      }

      function stop() {
        clearTimeout(releaseTimer)
        clearTimeout(recoveryTimer)
        stopObservingStage()
        const panel = session
        if (!panel) return
        session = null
        clearTimeout(panel.timer)
        restoreTitle(panel)
        if (panel.openSent) void request(panel, 'close').catch(() => {})
      }

      function release() {
        stop()
        publish({ phase: 'released', error: '' })
      }

      const overlaySelector = '[role="dialog"], [role="alertdialog"], dialog[open], [role="menu"], [role="listbox"]'
        + (window.CSS?.supports('selector(:popover-open)') ? ', :popover-open' : '')

      function hasHostOverlay(rect) {
        // Only look at explicit popup semantics in the host document. The guest
        // is a separate window; DOM hit-testing cannot tell whether it is covered.
        for (const overlay of document.querySelectorAll(overlaySelector)) {
          if (overlay.closest('[hidden], [inert], [aria-hidden="true"], [data-state="closed"], dialog:not([open])')) continue
          if (!overlay.checkVisibility({ visibilityProperty: true })) continue
          if (overlay.matches('[aria-modal="true"], dialog:modal')) return true
          const box = overlay.getBoundingClientRect()
          if (box.right > Math.max(0, rect.left) && box.left < Math.min(window.innerWidth, rect.right)
            && box.bottom > Math.max(0, rect.top) && box.top < Math.min(window.innerHeight, rect.bottom)
            && box.right > box.left && box.bottom > box.top) return true
        }
        return false
      }

      function onOverlayChange() {
        const el = target?.element
        if (!el?.isConnected || document.hidden) return
        const blocked = hasHostOverlay(el.getBoundingClientRect())
        if (blocked === overlayBlocked) return
        overlayBlocked = blocked
        wake()
      }

      function scheduleLayout() {
        if (frame != null || !target || document.hidden) return
        frame = window.requestAnimationFrame(() => {
          frame = null
          if (target && session && geometry().join(',') !== session.lastGeometry) wake()
        })
      }

      function observeStage() {
        if (observing) return
        observing = true
        document.addEventListener('visibilitychange', wake)
        if (separateMode) return
        observeOverlays()
        if (window.ResizeObserver) {
          resizeObserver = new window.ResizeObserver(scheduleLayout)
          resizeObserver.observe(target.element)
          window.addEventListener('resize', scheduleLayout)
          document.addEventListener('scroll', scheduleLayout, true)
        }
      }

      function stopObservingStage() {
        if (!observing) return
        observing = false
        document.removeEventListener('visibilitychange', wake)
        if (resizeObserver) {
          resizeObserver.disconnect()
          resizeObserver = null
          window.removeEventListener('resize', scheduleLayout)
          document.removeEventListener('scroll', scheduleLayout, true)
          if (frame != null) window.cancelAnimationFrame(frame)
          frame = null
        }
        stopObservingOverlays()
      }

      function observeOverlays() {
        if (overlayObserver) return
        overlayObserver = new MutationObserver(onOverlayChange)
        overlayObserver.observe(document.documentElement, {
          subtree: true, childList: true, attributes: true,
          attributeFilter: ['role', 'open', 'popover', 'hidden', 'aria-hidden', 'aria-modal', 'inert', 'data-state', 'class', 'style'],
        })
        document.addEventListener('toggle', onOverlayChange, true)
      }

      function stopObservingOverlays() {
        if (!overlayObserver) return
        overlayObserver.disconnect()
        overlayObserver = null
        overlayBlocked = false
        document.removeEventListener('toggle', onOverlayChange, true)
      }

      function geometry() {
        const el = target?.element
        if (!el?.isConnected || document.hidden) return [0, 0, 0, 0]
        // CSS pixels, not device pixels: Windows virtualises the DPI-unaware
        // native process's coordinates.
        const rect = el.getBoundingClientRect()
        overlayBlocked = hasHostOverlay(rect)
        if (overlayBlocked) return [0, 0, 0, 0]
        const left = Math.max(0, rect.left), top = Math.max(0, rect.top)
        const right = Math.min(window.innerWidth, rect.right), bottom = Math.min(window.innerHeight, rect.bottom)
        if (right - left < 3 || bottom - top < 3) return [0, 0, 0, 0]
        return [left, top, right - left, bottom - top].map(n => Math.round(n))
      }

      async function tick(panel) {
        // Serialise layout writes so an older show cannot overtake a hide.
        if (panel !== session || panel.busy) return
        panel.busy = true
        panel.dirty = false
        let starting = !panel.started
        let polling = false
        let retryDelay = 0
        let visibilityChanged = false
        try {
          if (starting) {
            if (!target) { stop(); return }
            if (!separateMode) claimTitle(panel)
            panel.openSent = true
            await request(panel, 'open')
            if (panel !== session) return
            starting = false
            panel.started = true
          }
          if (target && panel.reload) {
            panel.reload = false
            await request(panel, 'reload')
          }
          if (panel !== session) return
          if (separateMode) {
            const desired = Boolean(target)
            polling = true
            if (panel.lastDesired !== desired || panel.show) {
              panel.show = false
              // A lost reply leaves the actual state unknown. Retry the latest
              // intent, even if it matches the state before this command.
              panel.lastDesired = undefined
              await request(panel, desired ? 'show' : 'hide')
              visibilityChanged = true
              panel.lastDesired = desired
            } else await request(panel, 'status')
          } else {
            const bounds = geometry()
            const key = bounds.join(',')
            if (panel.state !== 'ready' || key !== panel.lastGeometry || Date.now() - panel.lastUpdate >= 5000) {
              polling = true
              const desired = bounds[2] > 0
              visibilityChanged = panel.lastDesired !== desired
              panel.lastGeometry = ''
              panel.lastDesired = undefined
              await request(panel, 'layout', bounds)
              panel.lastDesired = desired
              panel.lastGeometry = key
              panel.lastUpdate = Date.now()
            } else if (target && panel.visible !== undefined) {
              // Older Hosts omit the field and do not recognize the status action.
              polling = true
              await request(panel, 'status')
            }
          }
          polling = false
          panel.pollRetry = 0
          if (panel !== session) return
          // A pipe write may be acknowledged before the helper reports visibility.
          // Keep the deadline across queued resizes, without extending it on each layout.
          const now = Date.now()
          if (!target || document.hidden || typeof panel.visible !== 'boolean' || panel.visible === panel.lastDesired) {
            panel.visibilityDue = 0
          } else if (visibilityChanged) panel.visibilityDue = now + 100
          if (panel.state !== 'opening') restoreTitle(panel)
          if (panel.reload || panel.state === 'loading' || panel.state === 'attached') publish(loading)
          else if (!panel.dirty) {
            if (panel.state !== 'ready') publish(opening)
            else if (panel.loadError) publish({ ...ready, hidden: panel.visible === false, error: panel.loadError })
            else if (panel.visibilityDue > now) {
              retryDelay = Math.min(100, panel.visibilityDue - now)
              publish(checkingVisibility)
            } else publish(panel.visible === false ? readyHidden : ready)
          }
        } catch (cause) {
          if (panel === session) {
            const retry = [250, 1000, 3000]
            if (polling && (cause instanceof TypeError || cause.name === 'TimeoutError') && panel.pollRetry < retry.length) {
              retryDelay = retry[panel.pollRetry++]
            } else {
              starting = false
              stop()
              const error = typeof cause.code === 'string' && Object.hasOwn(issues, cause.code) ? cause.code : 'HOST_FAILED'
              // Only a confirmed dead process can trigger an automatic new view.
              // Limit this to once per visit, and never steal focus from another panel.
              if (error === 'WEB_PROCESS_TERMINATED' && target && !document.hidden && !recovered && !snapshot.hidden) {
                recovered = true
                publish({ phase: 'recovering', error: '' })
                recoveryTimer = setTimeout(() => {
                  if (target && !document.hidden && !session) start()
                  else publish({ phase: 'failed', error })
                }, 750)
              } else publish({ phase: 'failed', error })
            }
          }
        } finally {
          panel.busy = false
          if (panel === session) {
            // Parked views still send zero-size heartbeats below the Host's
            // watchdog timeout, without the visible view's fast geometry poll.
            const active = target && !document.hidden
            const pollInterval = panel.state === 'ready' ? (active ? 2500 : 15000) : (active ? 300 : 1000)
            const delay = panel.dirty ? 0 : retryDelay || pollInterval
            panel.timer = setTimeout(() => { void tick(panel) }, delay)
          } else if (starting && panel.openSent) {
            // A close racing the first open can reach the Host first.
            void request(panel, 'close').catch(() => {})
          }
        }
      }

      function wake() {
        const panel = session
        if (!panel?.openSent) return
        clearTimeout(panel.timer)
        if (panel.busy) panel.dirty = true
        else void tick(panel)
      }

      function start() {
        observeStage()
        const id = crypto.randomUUID()
        const panel = { id, title: 'DSH Douyin ' + id, state: 'opening', pollRetry: 0, lastGeometry: '', lastUpdate: 0, changedAt: Date.now() }
        session = panel
        publish(opening)
        // Let the shell's title effect for this navigation commit before open.
        panel.timer = setTimeout(() => { void tick(panel) }, 0)
      }

      return {
        getState: () => snapshot,
        getArch: () => arch,
        getVisibility: () => snapshot.checking ? undefined : session?.visible,
        recheck: wake,
        release,
        attach(element, onState) {
          clearTimeout(releaseTimer)
          if (target) stopObservingStage()
          recovered = false
          const mounted = { element, onState }
          target = mounted
          if (session) observeStage()
          if (session && snapshot.hidden && !snapshot.error) publish(checkingVisibility)
          else onState(snapshot)
          if (session) wake()
          else if (!['failed', 'released', 'recovering'].includes(snapshot.phase)) start()
          return () => {
            if (target !== mounted) return
            target = null
            stopObservingStage()
            if (snapshot.phase === 'recovering') {
              stop()
              publish({ phase: 'failed', error: 'WEB_PROCESS_TERMINATED' })
            }
            if (session) session.reload = false
            wake()
            const { policy, delay } = preferences.read()
            if (session && policy !== 'keep') {
              // Defer even immediate release across a synchronous React remount.
              releaseTimer = setTimeout(() => {
                if (target || !session) return
                stop()
                publish(opening)
              }, policy === 'save' ? 0 : delay * 60000)
            }
          }
        },
        show() {
          if (!separateMode || !target || !session) return
          session.show = true
          wake()
        },
        activate() {
          if (!target) return
          if (['failed', 'released'].includes(snapshot.phase) && !session) {
            recovered = false
            start()
          }
          else if (snapshot.phase === 'ready' && session) {
            session.reload = true
            publish(loading)
            wake()
          }
        },
        pagehide() {
          stop()
          if (snapshot.phase !== 'released') publish(opening)
        },
        pageshow(event) {
          if (event.persisted && target) {
            if (session) observeStage()
            if (!session && snapshot.phase !== 'released') start()
          }
        },
        dispose() {
          target = null
          stop()
        },
      }
    }

    const issues = {
      UNSUPPORTED: ['hostStep', 'feedUnsupportedBody'],
      HOST_FAILED: ['hostStep', 'hostFailed'],
      MISSING_COMPONENT: ['componentStep', 'missing'],
      START_FAILED: ['startStep', 'startFailed'],
      BUSY: ['startStep', 'busy'],
      EXPIRED: ['startStep', 'expired'],
      LOAD_FAILED: ['loadStep', 'feedFailedBody'],
      WEB_PROCESS_TERMINATED: ['startStep', 'terminated'],
    }

    function DiagnosticCopy({ t, report }) {
      const [result, setResult] = useState('')
      async function copy() {
        try {
          await navigator.clipboard.writeText(report)
          setResult(t('copied'))
        } catch { setResult(t('copyFailed') + ' · ' + report) }
      }
      return h('div', null, button(t('copy'), copy, { title: report }),
        result && h('span', { role: 'status' }, ' ' + result))
    }

    function DiagnosticDetails({ t, panel, phase, error, prefs }) {
      const steps = ['hostStep', 'componentStep', 'startStep', 'loadStep']
      const [step, hint] = issues[error] || [phase === 'opening' || phase === 'recovering' ? 'startStep' : 'loadStep', 'playback']
      // Report only allowlisted fields, never a native message or a session identifier.
      const visible = panel.getVisibility()
      const visibility = visible === true ? 'visible' : visible === false ? 'invisible' : 'unknown'
      const platform = separateMode || 'win32'
      const report = ['dsh-douyin', VERSION, platform, panel.getArch(), step, phase, error,
        visibility, prefs.policy, prefs.policy === 'balanced' && prefs.delay + 'min'].filter(Boolean).join(' / ')
      return h('div', { className: phase === 'failed' ? 'dy-fallback' : 'dy-row dy-info' },
        phase !== 'released' && h('span', null, ...steps.map((key, index) =>
          h('span', { key }, index > 0 && ' › ', key === step ? h('strong', null, t(key)) : t(key)))),
        h('span', null, [VERSION, platform, panel.getArch(), t(visibility), t(prefs.policy)].join(' · ')),
        (error || phase === 'ready') && h('p', { style: { margin: 0 } }, t(hint)),
        h('p', { style: { margin: 0 } }, t('install')),
        phase === 'ready' && !error && button(t('recheck'), panel.recheck),
        h(DiagnosticCopy, { key: report, t, report }))
    }

    function NativeFeed({ t, panel, work }) {
      const stage = useRef(null)
      const [{ phase, error, hidden, checking }, setState] = useState(panel.getState)
      React.useLayoutEffect(() => panel.attach(stage.current, setState), [panel])
      const status = phase === 'released' ? t('released')
        : phase === 'recovering' ? t('recovering')
        : error ? t(issues[error][0]) + ' · ' + t('feedFailed')
        : checking ? t('checkingVisibility')
        : phase === 'ready' && separateMode ? t(hidden ? 'feedWindowHidden' : 'feedWindowReady')
          : t(phase === 'ready' ? (hidden ? 'feedReadyHidden' : 'feedReady') : phase === 'loading' ? 'feedLoading' : 'feedOpening')

      return h('div', { className: 'dy-root' },
        h('style', null, CSS),
        h('div', { className: 'dy-bar' },
          h('span', { className: phase === 'ready' && !error && !hidden && !checking ? 'dy-state dy-ok' : 'dy-state',
            role: 'status', title: status, 'data-tone': error ? 'err' : undefined }, status),
          h('span', { className: 'dy-spacer' }),
          h(WorkTools, { t, work, panel, phase, error, hidden }),
          separateMode && phase === 'ready' && h('button', { type: 'button', className: 'dy-mini', onClick: panel.show }, t('feedShowWindow')),
          error || phase === 'released' ? button(t(error ? 'feedRetry' : 'reopen'), panel.activate)
            : iconButton(t('feedReload'), 'M20 11a8 8 0 1 0-2 6M20 4v7h-7', panel.activate, { disabled: phase !== 'ready' })),
        h('div', { className: 'dy-stage', ref: stage },
          phase === 'failed' ? h(DiagnosticDetails, { t, panel, phase, error, prefs: work.preferences.read() })
            : (phase === 'released' || separateMode) &&
            h('div', { className: 'dy-fallback' }, h('h3', null, status),
              phase === 'released' && h('p', null, t('cost')),
              phase === 'ready' && !error && button(t('feedShowWindow'), panel.show),
              phase === 'released' && button(t('reopen'), panel.activate, { className: 'dy-cta' }))))
    }

    // ─── page ───────────────────────────────────────────────────────────────

    /**
     * The panel behind the sidebar entry.
     * @returns {any} the page.
     */
    function DouyinPage({ t, panel, resume, work }) {
      return nativeDesktop ? h(NativeFeed, { t, panel, work }) : h(FeedTab, { t, resume, work })
    }

    /**
     * The sidebar glyph: an outlined screen with a play mark.
     * @param {{ size?: number, selected?: boolean }} props - the sidebar's icon share.
     * @returns {any} the icon.
     */
    function DouyinIcon({ size }) {
      const edge = size ?? 16
      return h(
        'svg',
        { width: edge, height: edge, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false' },
        h('rect', { x: 1.9, y: 3.3, width: 12.2, height: 9.4, rx: 2.6, stroke: 'currentColor', strokeWidth: 1.25 }),
        h('path', { d: 'M6.6 6.2 10.1 8 6.6 9.8Z', fill: 'currentColor' }),
      )
    }

    // ─── plugin ─────────────────────────────────────────────────────────────

    return {
      inject: ['slots', 'locale'],

      /**
       * Register the sidebar entry and its main panel.
       * @param {any} ctx - the browser plugin context.
       */
      apply(ctx) {
        const work = workServices(ctx)
        const panel = createNativePanel(work.preferences)
        // Lives across main-slot unmounts, but only in this client plugin instance.
        const resume = { url: null }
        if (nativeDesktop) {
          ctx.effect(() => {
            window.addEventListener('pagehide', panel.pagehide)
            window.addEventListener('pageshow', panel.pageshow)
            return () => {
              window.removeEventListener('pagehide', panel.pagehide)
              window.removeEventListener('pageshow', panel.pageshow)
              panel.dispose()
            }
          }, 'dsh-douyin: native view lifecycle')
        }

        let translate = (key) => ZH[key] ?? key
        try {
          ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'dsh-douyin: dictionaries')
          const bound = ctx.locale.bind(NS)
          translate = (key) => {
            try {
              const value = bound(key)
              return typeof value === 'string' && value ? value : ZH[key] ?? key
            } catch {
              return ZH[key] ?? key
            }
          }
        } catch {
          // The inline Chinese dictionary keeps the page usable.
        }

        ctx.effect(
          () => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 6,
            label: () => translate('panel'),
          }, DouyinIcon)),
          'dsh-douyin: sidebar entry',
        )

        ctx.effect(
          () => ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main',
            key: PANEL_ID,
            inject: () => ({ t: translate, panel, resume, work }),
          }, DouyinPage)),
          'dsh-douyin: main panel',
        )
      },
    }
  },
})
