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

    const ZH = {
      panel: '抖音',
      feedOpening: '正在打开抖音…',
      feedLoading: '加载中…',
      feedReady: '已就绪',
      feedShowWindow: '显示抖音窗口',
      feedWindowReady: '抖音在独立窗口中打开',
      feedWindowHidden: '抖音窗口已隐藏',
      feedReadyHidden: '页面已加载，窗口暂时隐藏',
      feedReadyCount: '已就绪 · {n} 个视频',
      feedNoVideo: '页面已打开，但暂时没检测到视频',
      feedAgentRefused: 'UA 没改掉，抖音可能会卡在「加载中」',
      feedHintsRefused: '客户端特征没改掉，抖音可能拒绝出流',
      feedFailed: '没加载起来',
      feedReload: '刷新',
      feedRetry: '重试',
      feedUnsupported: '这个环境不能内嵌抖音',
      feedUnsupportedBody: '请在 DeepSeek Harness 桌面版主窗口打开抖音面板。',
      feedFailedBody: '请检查网络连接后重试。',
    }

    const EN = {
      panel: 'Douyin',
      feedOpening: 'Opening Douyin…',
      feedLoading: 'Loading…',
      feedReady: 'Ready',
      feedShowWindow: 'Show Douyin window',
      feedWindowReady: 'Douyin opens in a separate window',
      feedWindowHidden: 'Douyin window hidden',
      feedReadyHidden: 'Page loaded, window temporarily hidden',
      feedReadyCount: 'Ready · {n} videos',
      feedNoVideo: 'The page opened, but no video was detected yet',
      feedAgentRefused: 'The user agent was not replaced; Douyin may stay on 加载中',
      feedHintsRefused: 'Client hints were not replaced; Douyin may refuse the feed',
      feedFailed: 'Did not load',
      feedReload: 'Reload',
      feedRetry: 'Retry',
      feedUnsupported: 'This environment cannot embed Douyin',
      feedUnsupportedBody: 'Open the Douyin panel in the DeepSeek Harness desktop window.',
      feedFailedBody: 'Check your network connection and try again.',
    }

    const CSS = `
.dy-root { display: flex; flex-direction: column; height: 100%; min-height: 0; color: var(--dsw-alias-label-primary); font-size: var(--dsh-content-font-size, 14px); }
.dy-bar { flex: none; display: flex; align-items: center; gap: 6px; box-sizing: border-box;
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
.dy-mini:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
@media (hover: hover) {
  .dy-mini:not([disabled]):hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
}
.dy-stage { position: relative; flex: 1; min-height: 0; background: #000; }
.dy-stage > webview { position: absolute; inset: 0; display: flex; width: 100%; height: 100%; border: 0; }
.dy-fallback { position: absolute; inset: 0; z-index: 2; display: flex; flex-direction: column; align-items: center;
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
    function FeedTab({ t, resume }) {
      const hostRef = useRef(null)
      const guestRef = useRef(null)
      const reloadableRef = useRef(false)
      const reloadingRef = useRef(false)
      const [phase, setPhase] = useState('opening')
      const [detail, setDetail] = useState('')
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

        const fail = (message) => {
          if (disposed) return
          reloadableRef.current = false
          reloadingRef.current = false
          setDetail(message)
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
              fail(String(error?.message ?? error))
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
                fail(`${event.errorCode} ${event.errorDescription ?? ''}`.trim())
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
          } catch (error) {
            fail(String(error?.message ?? error))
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
        } catch (error) {
          reloadableRef.current = false
          reloadingRef.current = false
          setDetail(String(error?.message ?? error))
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
                : phase === 'failed'
                  ? t('feedFailed')
                  : t('feedOpening')

      const fallback = phase === 'unsupported' || phase === 'failed'
        ? h(
          'div',
          { className: 'dy-fallback' },
          h('h3', null, phase === 'unsupported' ? t('feedUnsupported') : t('feedFailed')),
          h('p', null, phase === 'unsupported' ? t('feedUnsupportedBody') : t('feedFailedBody')),
          detail ? h('p', null, detail) : null,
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

    function createNativePanel() {
      const opening = { phase: 'opening', error: '' }
      const loading = { phase: 'loading', error: '' }
      const ready = { phase: 'ready', error: '' }
      const readyHidden = { ...ready, hidden: true }
      let snapshot = opening
      let target = null
      let session = null
      let overlayObserver = null
      let overlayBlocked = false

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
        })
        const data = await response.json()
        if (!response.ok || !data.ok) throw new Error(data.error || response.statusText)
        panel.state = data.state
        panel.visible = data.visible
        panel.loadError = data.loadError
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
        const panel = session
        if (!panel) return
        session = null
        clearTimeout(panel.timer)
        restoreTitle(panel)
        if (panel.openSent) void request(panel, 'close').catch(() => {})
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
              await request(panel, desired ? 'show' : 'hide')
              panel.lastDesired = desired
            } else await request(panel, 'status')
            polling = false
            panel.pollRetry = false
            if (panel === session && !panel.dirty) {
              if (panel.state === 'ready') publish(panel.loadError ? { ...ready, hidden: panel.visible === false, error: panel.loadError } : panel.visible === false ? readyHidden : ready)
              else if (panel.state === 'loading') publish(loading)
              else if (Date.now() - panel.openedAt > 30000) throw new Error('Native WebView initialization timed out.')
            }
            return
          }
          const bounds = geometry()
          const key = bounds.join(',')
          if (panel.state !== 'ready' || key !== panel.lastGeometry || Date.now() - panel.lastUpdate >= 5000) {
            polling = true
            await request(panel, 'layout', bounds)
            polling = false
            panel.lastGeometry = key
            panel.lastUpdate = Date.now()
          } else if (target && panel.visible !== undefined) {
            // Older Hosts omit the field and do not recognize the status action.
            polling = true
            await request(panel, 'status')
            polling = false
          }
          panel.pollRetry = false
          if (panel !== session) return
          if (panel.state !== 'opening') restoreTitle(panel)
          if (panel.reload || panel.state === 'loading') publish(loading)
          else if (!panel.dirty) publish(panel.state === 'ready' ? (panel.visible === false ? readyHidden : ready) : opening)
        } catch (cause) {
          if (panel === session) {
            // Retry one transient transport failure without throwing away the
            // view. An explicit Host rejection (e.g. 410) still requires retry.
            if (polling && cause instanceof TypeError && !panel.pollRetry) {
              panel.pollRetry = true
              retryDelay = 250
            } else {
              starting = false
              stop()
              publish({ phase: 'failed', error: String(cause.message || cause) })
            }
          }
        } finally {
          panel.busy = false
          if (panel === session) {
            // Parked views still send zero-size heartbeats below the Host's
            // watchdog timeout, without the visible view's fast geometry poll.
            const pollInterval = target ? (separateMode ? 750 : 180) : panel.state === 'ready' ? 15000 : 1000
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
        const id = crypto.randomUUID()
        const panel = { id, title: 'DSH Douyin ' + id, state: 'opening', lastGeometry: '', lastUpdate: 0, openedAt: Date.now() }
        session = panel
        publish(opening)
        // Let the shell's title effect for this navigation commit before open.
        panel.timer = setTimeout(() => { void tick(panel) }, 0)
      }

      return {
        getState: () => snapshot,
        attach(element, onState) {
          const mounted = { element, onState }
          target = mounted
          if (!separateMode) observeOverlays()
          onState(snapshot)
          if (session) wake()
          else if (snapshot.phase !== 'failed') start()
          return () => {
            if (target !== mounted) return
            target = null
            stopObservingOverlays()
            if (session) session.reload = false
            wake()
          }
        },
        show() {
          if (!separateMode || !target || !session) return
          session.show = true
          wake()
        },
        activate() {
          if (!target) return
          if (snapshot.phase === 'failed' && !session) start()
          else if (snapshot.phase === 'ready' && session) {
            session.reload = true
            publish(loading)
            wake()
          }
        },
        pagehide() {
          stopObservingOverlays()
          stop()
          publish(opening)
        },
        pageshow(event) {
          if (event.persisted && target) {
            if (!separateMode) observeOverlays()
            if (!session) start()
          }
        },
        dispose() {
          target = null
          stopObservingOverlays()
          stop()
        },
      }
    }

    function NativeFeed({ t, panel }) {
      const stage = useRef(null)
      const [{ phase, error, hidden }, setState] = useState(panel.getState)
      React.useLayoutEffect(() => panel.attach(stage.current, setState), [panel])
      const status = phase === 'failed' ? t('feedFailed') + ' · ' + error
        : phase === 'ready' && separateMode ? t(hidden ? 'feedWindowHidden' : 'feedWindowReady') + (error ? ' · ' + error : '')
          : t(phase === 'ready' ? (hidden ? 'feedReadyHidden' : 'feedReady') : phase === 'loading' ? 'feedLoading' : 'feedOpening')

      return h('div', { className: 'dy-root' },
        h('style', null, CSS),
        h('div', { className: 'dy-bar' },
          h('span', { className: 'dy-state', role: 'status', title: error }, status),
          h('span', { className: 'dy-spacer' }),
          separateMode && phase === 'ready' && h('button', { type: 'button', className: 'dy-mini', onClick: panel.show }, t('feedShowWindow')),
          h('button', { type: 'button', className: 'dy-mini', disabled: phase === 'opening' || phase === 'loading',
            onClick: panel.activate },
            t(phase === 'failed' ? 'feedRetry' : 'feedReload'))),
        h('div', { className: 'dy-stage', ref: stage }))
    }

    // ─── page ───────────────────────────────────────────────────────────────

    /**
     * The panel behind the sidebar entry.
     * @returns {any} the page.
     */
    function DouyinPage({ t, panel, resume }) {
      return nativeDesktop ? h(NativeFeed, { t, panel }) : h(FeedTab, { t, resume })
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
        const panel = createNativePanel()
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
            inject: () => ({ t: translate, panel, resume }),
          }, DouyinPage)),
          'dsh-douyin: main panel',
        )
      },
    }
  },
})
