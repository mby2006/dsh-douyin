// Smoke test for the browser half: load the module exactly as the client module
// table does, run apply() against a stub context, then render the registered
// page with a tiny hook runner so component bodies actually execute.
//
//   node test/smoke-client.mjs
//
// In the packaged Desktop build, run it with the app executable instead:
//   ELECTRON_RUN_AS_NODE=1 "<install>/DeepSeek Harness.exe" test/smoke-client.mjs
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const file = fileURLToPath(new URL('../client.js', import.meta.url))
const source = readFileSync(file, 'utf8')

/** The renderer agent this app sends: both product tokens must disappear. */
const APP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) '
  + 'DeepSeek Harness/0.2.2-rc.5 Chrome/144.0.7559.132 Electron/44.7.0 Safari/537.36'

let definition = null
const fakeWindow = { __ModuleLoader__: { load: (def) => { definition = def } } }

/** Effects run after the tree is rendered, the way React commits them. */
let pendingEffects = []
let cleanups = []
let currentHooks = { list: [], cursor: 0 }

const React = {
  createElement(type, props, ...children) {
    const merged = { ...(props ?? {}) }
    if (children.length === 1) merged.children = children[0]
    else if (children.length > 1) merged.children = children
    return { type, props: merged }
  },
  useState(init) {
    const store = currentHooks
    const index = store.cursor++
    if (!(index in store.list)) store.list[index] = typeof init === 'function' ? init() : init
    return [store.list[index], (next) => {
      store.list[index] = typeof next === 'function' ? next(store.list[index]) : next
    }]
  },
  useEffect(fn) { pendingEffects.push(fn) },
  useRef(init) { return { current: init } },
  useCallback(fn) { return fn },
  useMemo(fn) { return fn() },
}

const requireStub = (id) => {
  if (id === 'react') return React
  throw new Error(`unexpected require(${id})`)
}

/** A container that behaves like the panel's stage element. */
function createHost() {
  return {
    children: [],
    appendChild(child) {
      child.parentNode = this
      this.children.push(child)
      return child
    },
    removeChild(child) {
      const index = this.children.indexOf(child)
      if (index >= 0) this.children.splice(index, 1)
      child.parentNode = null
    },
  }
}

/** A stand-in for the desktop's `<webview>` guest. */
function createWebview() {
  const handlers = {}
  return {
    attrs: {},
    parentNode: null,
    agent: undefined,
    loaded: [],
    cleared: false,
    focused: false,
    scripts: [],
    setAttribute(name, value) { this.attrs[name] = value },
    addEventListener(type, fn) { (handlers[type] ??= []).push(fn) },
    dispatch(type, event) { for (const fn of handlers[type] ?? []) fn(event) },
    setUserAgent(agent) { this.agent = agent },
    loadURL(url) { this.loaded.push(url); return Promise.resolve() },
    clearHistory() { this.cleared = true },
    focus() { this.focused = true },
    executeJavaScript(code) { this.scripts.push(code); return Promise.resolve(1) },
  }
}

const created = []
const fakeDocument = {
  createElement(tag) {
    if (tag !== 'webview') throw new Error(`unexpected createElement(${tag})`)
    const guest = createWebview()
    created.push(guest)
    return guest
  },
}

// eslint-disable-next-line no-new-func
new Function('window', 'document', 'navigator', 'require', 'fetch', 'setTimeout', 'clearTimeout', source)(
  fakeWindow,
  fakeDocument,
  { userAgent: APP_UA },
  requireStub,
  async () => ({ json: async () => ({ ok: false, error: { code: 'OFFLINE' } }) }),
  // Timers are inert here: the probe would otherwise re-navigate during the test.
  () => 0,
  () => {},
)

if (!definition) throw new Error('module did not register a factory')
if (definition.id !== '@local/dsh-douyin') throw new Error(`unexpected module id ${definition.id}`)

const mod = definition.factory(requireStub)
const registrations = []
const ctx = {
  effect(fn) { const dispose = fn(); return () => dispose?.() },
  get() { return undefined },
  // A real binding resolves keys to text; returning the key itself would count
  // as a non-empty hit and hide the plugin's own Chinese fallback.
  locale: { register() {}, bind() { return () => '' } },
  slots: {
    inject(target, callback) { const dispose = callback(); return () => dispose?.() },
    register(options, component) { registrations.push({ options, component }); return () => {} },
  },
}

mod.apply(ctx)

const names = registrations.map((entry) => `${entry.options.name}:${entry.options.key ?? entry.options.id}`)
console.log('registrations:', names.join(', '))
if (names.length !== 2) throw new Error(`expected 2 registrations, got ${names.length}`)
if (!names.includes('sidebar.panellist:douyin')) throw new Error('missing sidebar entry')
if (!names.includes('main:douyin')) throw new Error('missing main panel')

const page = registrations.find((entry) => entry.options.name === 'main')
const face = page.options.inject()
if (typeof face.t !== 'function' || typeof face.actions.openExternal !== 'function') throw new Error('inject face incomplete')

/** Tab props seen by the most recent render, in document order. */
let lastTabs = []

/** Text of every host element the most recent render produced. */
let lastLabels = []
/** Props of every button the most recent render produced. */
let lastButtons = []

/** Render one element tree, running function components with the hook shim. */
function render(node, depth = 0) {
  if (node == null || typeof node !== 'object') return 0
  if (Array.isArray(node)) return node.reduce((sum, child) => sum + render(child, depth), 0)
  if (depth > 24) throw new Error('render depth exceeded (cycle?)')
  const { type, props } = node
  if (typeof type === 'function') {
    const previous = currentHooks
    currentHooks = { list: [], cursor: 0 }
    let output
    try {
      output = type(props)
    } catch (error) {
      throw new Error(`component ${type.name || 'anonymous'} threw: ${error.message}`)
    } finally {
      currentHooks = previous
    }
    return 1 + render(output, depth + 1)
  }
  if (typeof type === 'string') {
    if (props.role === 'tab') lastTabs.push(props)
    if (type === 'button') lastButtons.push(props)
    if (typeof props.children === 'string') lastLabels.push(props.children)
    // React attaches refs to host nodes before effects run.
    if (type === 'div' && props.ref && typeof props.ref === 'object') props.ref.current = createHost()
    return 1 + render(props.children, depth + 1)
  }
  throw new Error(`element type is ${String(type)}: ${JSON.stringify(node).slice(0, 300)}`)
}

/** Render the page and commit its effects. */
async function mountPage() {
  pendingEffects = []
  cleanups = []
  lastTabs = []
  lastLabels = []
  lastButtons = []
  const mounted = render(React.createElement(page.component, face))
  for (const effect of pendingEffects) {
    const cleanup = effect()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  }
  pendingEffects = []
  // Let the async lease request settle.
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
  return mounted
}

const icon = registrations.find((entry) => entry.options.name === 'sidebar.panellist')
const glyph = icon.component({ size: 18 })
if (!glyph || glyph.type !== 'svg' || glyph.props.width !== 18) throw new Error('icon did not honour size')

// ─── plain Web build: no desktop bridge, so no guest and no crash ──────────
const mountedOffline = await mountPage()
console.log('elements rendered without a desktop bridge:', mountedOffline)
if (created.length !== 0) throw new Error('created a guest without the desktop bridge')
for (const cleanup of cleanups) cleanup()
console.log('no-bridge render OK')

// ─── Desktop: lease → mount → agent → navigate → release ──────────────────
const calls = { acquire: [], release: [], open: [] }
const openHandlers = []
fakeWindow.dshDesktop = {
  browser: {
    acquire(workspace) {
      calls.acquire.push(workspace)
      return Promise.resolve({ lease: 'lease-1', partition: 'dsh-sidebar-browser-test' })
    },
    release(lease) {
      calls.release.push(lease)
      return Promise.resolve()
    },
    onOpenRequested(lease, listener) {
      calls.open.push(lease)
      openHandlers.push(listener)
      return () => {}
    },
  },
}

const mountedOnline = await mountPage()
console.log('elements rendered with a desktop bridge:', mountedOnline)
if (calls.acquire.length !== 1) throw new Error(`expected one lease, got ${calls.acquire.length}`)
if (calls.acquire[0] !== 'dsh-douyin-feed') throw new Error(`unexpected workspace identity: ${calls.acquire[0]}`)

const guest = created[0]
if (!guest) throw new Error('no webview was created')
if (guest.attrs.src !== 'about:blank#lease-1') throw new Error(`unexpected bootstrap src: ${guest.attrs.src}`)
if (guest.attrs.partition !== 'dsh-sidebar-browser-test') throw new Error('lease partition was not applied')
if (guest.attrs.name !== 'lease-1') throw new Error('lease name was not applied')
if (guest.loaded.length !== 0) throw new Error('navigated before the guest was ready')
// The popup bridge must be subscribed: without it a click on a video does nothing.
if (calls.open.length !== 1 || calls.open[0] !== 'lease-1') throw new Error(`open-request bridge not subscribed: ${JSON.stringify(calls.open)}`)

guest.dispatch('dom-ready', {})
await new Promise((resolve) => setImmediate(resolve))

// The panel is a plain browser view, so it opens the site's own address — no
// forcing, no landing page of its own.
const HOME = 'https://www.douyin.com/'
if (guest.loaded[0] !== HOME) throw new Error(`unexpected navigation: ${guest.loaded[0]}`)
if (!guest.cleared) throw new Error('bootstrap document was left in history')
if (typeof guest.agent !== 'string' || !/Chrome\//.test(guest.agent)) throw new Error(`no Chrome agent: ${guest.agent}`)
if (/Harness|Electron/i.test(guest.agent)) throw new Error(`app tokens survived in the agent: ${guest.agent}`)
if (typeof guest.attrs.useragent !== 'string' || /Harness|Electron/i.test(guest.attrs.useragent)) {
  throw new Error(`tag agent is not a clean Chrome agent: ${guest.attrs.useragent}`)
}
console.log('guest agent:', guest.agent)

// A second document (the Douyin page itself) must inject the identity + fit script.
guest.dispatch('dom-ready', {})
await new Promise((resolve) => setImmediate(resolve))
const injected = guest.scripts.find((code) => code.includes('userAgentData'))
if (!injected) throw new Error('identity/layout script was not injected into the guest document')
if (!injected.includes('object-fit')) throw new Error('the player fit no longer addresses the cropped player')
// A browser view must not rewrite the page: no navigation, search or layout is
// hidden, and nothing is clicked for the user.
for (const forbidden of ['AI抖音', '探索', '隐藏', 'MutationObserver', 'display', 'querySelectorAll("input")', 'jingxuan']) {
  if (injected.includes(forbidden)) throw new Error(`the injected script still rewrites the page: ${forbidden}`)
}
for (const forbidden of ['feedScript', 'FEED_RETRY_MS', 'recommend=1']) {
  if (source.includes(forbidden)) throw new Error(`the panel still forces a landing page: ${forbidden}`)
}
// The script is assembled as a template literal; a stray backtick or brace
// would only fail inside the guest, so parse it here.
try {
  // eslint-disable-next-line no-new-func
  new Function(injected)
} catch (error) {
  throw new Error(`injected script does not parse: ${error.message}`)
}
if (/Harness|Electron/i.test(injected.split('var UA = ')[1]?.split(';')[0] ?? '')) throw new Error('injected agent kept app tokens')
console.log('identity + player fit injected, page left alone')

// A popup request from the page navigates the live guest in place.
const before = guest.loaded.length
openHandlers[0]('https://www.douyin.com/video/7626344394804120686')
await new Promise((resolve) => setImmediate(resolve))
if (guest.loaded.length !== before + 1) throw new Error('popup request did not navigate the guest')
if (guest.loaded.at(-1) !== 'https://www.douyin.com/video/7626344394804120686') {
  throw new Error(`popup navigated somewhere else: ${guest.loaded.at(-1)}`)
}
console.log('popup request navigates in place')

// A navigation Douyin makes on its own must never trigger a second navigation:
// with one page there is nothing to sync, so these events only re-run the sweep.
const afterPopup = guest.loaded.length
guest.dispatch('did-navigate', { isMainFrame: true, url: 'https://www.douyin.com/jingxuan?from=nav' })
await new Promise((resolve) => setImmediate(resolve))
if (guest.loaded.length !== afterPopup) throw new Error('a guest-driven navigation re-navigated the guest')

guest.dispatch('did-navigate-in-page', { isMainFrame: true, url: 'https://www.douyin.com/video/7626344394804120686' })
await new Promise((resolve) => setImmediate(resolve))
if (guest.loaded.length !== afterPopup) throw new Error('an in-page navigation re-navigated the guest')
console.log('guest-driven navigation never reloads')

// There is no tab strip: the panel shows the site, not a set of routes.
if (lastTabs.length !== 0) throw new Error(`expected no tabs, got ${lastTabs.length}`)
if (!source.includes(`const HOME_URL = '${HOME}'`)) throw new Error('the home route constant is missing')
if (source.includes('ROUTES')) throw new Error('the multi-route table is still referenced')
console.log('no tab strip, one home route')

// Reload is the browser's reload: back to the site's own address, then focus
// returns to the guest so the site's shortcuts keep working.
const beforeReload = guest.loaded.length
const reloadButton = lastButtons.find((props) => props.children === '刷新')
if (!reloadButton) throw new Error('no reload control')
reloadButton.onClick()
await new Promise((resolve) => setImmediate(resolve))
if (guest.loaded.at(-1) !== HOME) throw new Error(`reload navigated to ${guest.loaded.at(-1)}`)
if (guest.loaded.length !== beforeReload + 1) throw new Error('reload navigated more than once')
if (guest.focused !== true) throw new Error('reload did not hand focus back to the guest')
console.log('reload returns home and refocuses the guest')

// ─── the toolbar is deliberately two controls ─────────────────────────────
// 刷新 and 在浏览器打开 are all this panel offers; everything else was removed
// on request, so none of it may come back.
for (const label of ['刷新', '在浏览器打开']) {
  if (!lastLabels.includes(label)) throw new Error(`toolbar is missing the ${label} control`)
}
for (const gone of ['收藏', '账号', '影院']) {
  if (lastLabels.includes(gone)) throw new Error(`the ${gone} control is still rendered`)
}
for (const gone of ['AccountDrawer', 'FavoritesDrawer', 'pageLoginScript', 'readList', 'shortCount', 'shortDate', "t('account')", "t('favorites')", "t('cinema')", 'drawer', 'login-begin']) {
  if (source.includes(gone)) throw new Error(`a removed feature is still present: ${gone}`)
}
console.log('toolbar is reload + open-in-browser only')

// A dictionary key nothing reads is a string that will drift out of sync with
// every other locale, so the panel keeps none.
{
  const zhStart = source.indexOf('const ZH')
  const zhEnd = source.indexOf('const EN')
  const zhBlock = source.slice(zhStart, zhEnd)
  const keys = [...zhBlock.matchAll(/^\s{6}(\w+):/gm)].map((match) => match[1])
  const afterDictionary = source.slice(zhEnd)
  const unused = keys.filter((key) => !afterDictionary.includes(`'${key}'`))
  if (unused.length) throw new Error(`unused locale keys: ${unused.join(', ')}`)
}

// No drawer may be open on first render.
const drawerTree = []
function findDrawer(node, depth = 0) {
  if (node == null || typeof node !== 'object') return
  if (Array.isArray(node)) { node.forEach((child) => findDrawer(child, depth)); return }
  if (depth > 24) return
  if (node.props?.role === 'dialog') drawerTree.push(node)
  findDrawer(node.props?.children, depth + 1)
}
findDrawer(React.createElement(page.component, face))
if (drawerTree.length !== 0) throw new Error('a drawer is open when it should not be')
console.log('no drawer is open by default')

for (const cleanup of cleanups) cleanup()
await new Promise((resolve) => setImmediate(resolve))
if (calls.release.length !== 1 || calls.release[0] !== 'lease-1') throw new Error(`lease not released: ${JSON.stringify(calls.release)}`)
if (guest.parentNode !== null) throw new Error('guest left in the DOM')
console.log('lease + navigation OK')

console.log('OK')
