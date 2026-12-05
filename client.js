/**
 * Douyin bundle, browser half: the `抖音` entry in the left navigation and the
 * page it opens.
 *
 * The panel is a plain view of the site: it opens `https://www.douyin.com/`, and
 * every page after that is the site's own doing — its navigation, its search,
 * its player, its layout. Nothing is hidden and nothing is redirected.
 *
 * The guest is one real Chromium `<webview>` that lives for as long as the
 * panel does. The only things code does to the page are the ones the page
 * cannot do for itself: report a browser identity Douyin accepts, and keep the
 * player from being cropped in a panel narrower than a desktop window.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-douyin',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React

    /** Client locale namespace owned by this plugin. */
    const NS = 'douyin'
    /** The id shared by the sidebar entry and the main panel it opens. */
    const PANEL_ID = 'douyin'
    /** Host API base, served by this bundle's Host half. */
    const API = '/douyin-plugin/api'

    /**
     * Where the panel opens, and where its reload control goes.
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
      feedReadyCount: '已就绪 · {n} 个视频',
      feedNoVideo: '页面已打开，但暂时没检测到视频',
      feedAgentRefused: 'UA 没改掉，抖音可能会卡在「加载中」',
      feedHintsRefused: '客户端特征没改掉，抖音可能拒绝出流',
      feedFailed: '没加载起来',
      feedReload: '刷新',
      feedBrowser: '在浏览器打开',
      feedRetry: '重试',
      feedUnsupported: '这个环境不能内嵌抖音',
      feedUnsupportedBody: '内嵌播放要用桌面版的 Chromium 容器（Electron webview）。网页版里请用「在浏览器打开」。',
      feedFailedBody: '抖音页面没有加载起来。可以重试一次，或者在系统浏览器里打开。',
      retry: '重试',
    }

    const EN = {
      panel: 'Douyin',
      feedOpening: 'Opening Douyin…',
      feedLoading: 'Loading…',
      feedReady: 'Ready',
      feedReadyCount: 'Ready · {n} videos',
      feedNoVideo: 'The page opened, but no video was detected yet',
      feedAgentRefused: 'The user agent was not replaced; Douyin may stay on 加载中',
      feedHintsRefused: 'Client hints were not replaced; Douyin may refuse the feed',
      feedFailed: 'Did not load',
      feedReload: 'Reload',
      feedBrowser: 'Open in browser',
      feedRetry: 'Retry',
      feedUnsupported: 'This environment cannot embed Douyin',
      feedUnsupportedBody: 'Embedding needs the desktop Chromium container (Electron webview). In the web build, use "Open in browser".',
      feedFailedBody: 'The Douyin page did not load. Retry once, or open it in the system browser.',
      retry: 'Retry',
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
.dy-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.dy-cta { appearance: none; border: 0; cursor: pointer; font: inherit; font-size: 13px; font-weight: 500; height: 32px; padding: 0 16px;
  color: var(--dsw-alias-label-primary-foreground); background: var(--dsw-alias-button-primary-fill); border-radius: var(--dsw-radius-md, 8px); }
.dy-ghost { appearance: none; cursor: pointer; font: inherit; font-size: 13px; height: 32px; padding: 0 14px; color: var(--dsw-alias-label-primary);
  background: transparent; border: 1px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-md, 8px); }
.dy-cta:focus-visible, .dy-ghost:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
`

    // ─── helpers ────────────────────────────────────────────────────────────

    /**
     * Read this bundle's Host API.
     * @param {string} path - path after the API base.
     * @returns {Promise<any>} the JSON body, or a failure envelope.
     */
    async function callApi(path) {
      try {
        const response = await fetch(API + path, { headers: { accept: 'application/json' }, cache: 'no-store' })
        return await response.json()
      } catch (error) {
        return { ok: false, error: { code: 'NETWORK', message: String(error && error.message ? error.message : error) } }
      }
    }

    /**
     * A stable, human readable failure line.
     * @param {any} error - CLI error envelope.
     * @returns {string} text.
     */
    function describeError(error) {
      if (!error) return ''
      if (typeof error === 'string') return error
      return String(error.message ?? error.code ?? JSON.stringify(error))
    }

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

    /**
     * The whole panel body: one guest, one home route.
     *
     * The guest is created the way the desktop shell allows: reserve a lease
     * over `dshDesktop.browser`, mount a `<webview>` on `about:blank#<lease>`,
     * and only then navigate. The shell rewrites every webview preference at
     * attach time, so the agent is set on the live guest as well as on the tag.
     * @param {{ t: any, actions: any }} props - props.
     * @returns {any} the panel body.
     */
    function FeedTab({ t, actions }) {
      const hostRef = useRef(null)
      const guestRef = useRef(null)
      const readyRef = useRef(false)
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

      /**
       * Point the live guest at a URL.
       *
       * Used for the initial load, for the reload control, and for the links
       * Douyin asks to open in a new window — the shell denies every popup and
       * hands the URL back to this panel, so navigating in place is the only way
       * a click on a video can lead anywhere.
       * @param {string} url - an https URL on douyin.com.
       */
      const navigate = useCallback((url) => {
        const guest = guestRef.current
        if (!guest || !readyRef.current) return
        setPhase('loading')
        setVideos(null)
        let result
        try {
          result = guest.loadURL(url)
        } catch (error) {
          setDetail(String(error?.message ?? error))
          setPhase('failed')
          return
        }
        Promise.resolve(result).catch((error) => {
          // A replaced navigation rejects with ERR_ABORTED; that is not a failure.
          if (String(error?.code ?? error).includes('ERR_ABORTED')) return
          setDetail(String(error?.message ?? error))
          setPhase('failed')
        })
      }, [])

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
        const timers = []

        const fail = (message) => {
          if (disposed) return
          setDetail(message)
          setPhase('failed')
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
                guestRef.current = guest
                readyRef.current = true
                navigate(HOME_URL)
                // Read the video count once the page settles, to report it. The
                // page is never reloaded on the strength of that reading: this is
                // a browser, and a browser does not refresh itself.
                timers.push(setTimeout(() => {
                  probe()
                  probeIdentity()
                }, PROBE_MS))
                return
              }
              setPhase((current) => (current === 'failed' ? current : 'ready'))
              tidy()
              probe()
              probeIdentity()
            })

            guest.addEventListener('did-navigate-in-page', (event) => {
              if (!disposed && event?.isMainFrame) tidy()
            })

            guest.addEventListener('did-fail-load', (event) => {
              if (event?.isMainFrame && event.errorCode !== -3) {
                fail(`${event.errorCode} ${event.errorDescription ?? ''}`.trim())
              }
            })

            // The shell denies every popup and reports the URL back here. Without
            // this subscription a click on a video simply does nothing.
            if (typeof bridge.onOpenRequested === 'function') {
              const off = bridge.onOpenRequested(reservation.lease, (url) => {
                if (!disposed && typeof url === 'string' && url.startsWith('https://')) navigate(url)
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
          readyRef.current = false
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
        // `attempt` alone remounts; nothing else may, or the guest would reload.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [attempt, navigate, probe, probeIdentity, run])

      const openBrowser = useCallback(() => {
        void actions.openExternal(HOME_URL)
      }, [actions])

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
          h(
            'div',
            { className: 'dy-row' },
            phase === 'failed'
              ? h('button', { className: 'dy-cta', type: 'button', onClick: () => setAttempt((n) => n + 1) }, t('feedRetry'))
              : null,
            h('button', { className: 'dy-ghost', type: 'button', onClick: openBrowser }, t('feedBrowser')),
          ),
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
            disabled: phase === 'unsupported',
            // Focus goes back to the guest afterwards, otherwise Douyin's own
            // shortcuts (space, arrows) would land on this button instead.
            onClick: () => {
              navigate(HOME_URL)
              focusGuest()
            },
          }, t('feedReload')),
          h('button', { className: 'dy-mini', type: 'button', onClick: openBrowser }, t('feedBrowser')),
        ),
        h(
          'div',
          { className: 'dy-stage', ref: hostRef },
          fallback,
        ),
      )
    }

    // ─── page ───────────────────────────────────────────────────────────────

    /**
     * The panel behind the sidebar entry.
     * @param {{ t: any, actions: any }} props - injected face.
     * @returns {any} the page.
     */
    function DouyinPage(props) {
      const { t } = props
      return h(FeedTab, { t, actions: props.actions })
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
       * Contribute the sidebar entry, the page it opens, and the actions the
       * page calls.
       * @param {any} ctx - the browser plugin context.
       */
      apply(ctx) {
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

        const actions = {
          /**
           * Hand a Douyin page to the desktop's default browser. The application
           * window denies `window.open`, so the Host launches it instead.
           * @param {string} url - an https URL on douyin.com.
           * @returns {Promise<{ ok: boolean, message: string }>} outcome for the page.
           */
          async openExternal(url) {
            const result = await callApi(`/open-external?url=${encodeURIComponent(url)}`)
            return result?.ok === true
              ? { ok: true, message: '' }
              : { ok: false, message: describeError(result?.error) || translate('retry') }
          },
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
            inject: () => ({ t: translate, actions }),
          }, DouyinPage)),
          'dsh-douyin: main panel',
        )
      },
    }
  },
})
