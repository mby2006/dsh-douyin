// Drive the registered Windows panel with a fake clock and a recording Host.
// This tests the client/Host contract, not actual WebView2 playback or HWNDs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const flush = () => new Promise(resolve => setImmediate(resolve))
const zero = [0, 0, 0, 0]

function fixture({ legacyHost = false, platform = 'Win32', delayedVisibility = false } = {}) {
  const mode = { 'Linux x86_64': 'linux', MacIntel: 'darwin' }[platform]
  const requests = []
  const host = new Map()
  const listeners = new Map()
  const timers = new Map()
  const effects = []
  const observers = new Map()
  const overlays = new Set()
  const documentListeners = new Map()
  let resize
  let hooks, definition, page, mounted, nextTimer = 0, nextId = 0, now = 0, held, failure
  const document = {
    title: 'Harness', hidden: false, head: {}, documentElement: {},
    querySelectorAll(selector) {
      return [...overlays].filter(overlay => selector.includes(`[role="${overlay.role}"]`))
    },
    addEventListener(name, callback) { documentListeners.set(name, callback) },
    removeEventListener(name, callback) {
      assert.equal(documentListeners.get(name), callback)
      documentListeners.delete(name)
    },
  }
  function notify(root) {
    for (const [callback, observed] of observers) if (observed === root) callback()
  }
  const window = {
    __ModuleLoader__: { load(value) { definition = value } },
    dshDesktop: { browser: {} }, innerWidth: 1600, innerHeight: 900,
    ResizeObserver: class {
      constructor(callback) { resize = callback }
      observe() {}
      disconnect() { resize = null }
    },
    requestAnimationFrame(callback) { timers.set(++nextTimer, { callback, at: now + 16 }); return nextTimer },
    cancelAnimationFrame(id) { timers.delete(id) },
    addEventListener(name, callback) { listeners.set(name, callback) },
    removeEventListener(name, callback) {
      assert.equal(listeners.get(name), callback)
      listeners.delete(name)
    },
  }
  const react = {
    createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
    useRef() { return { current: hooks.element } },
    useState(init) {
      const owner = hooks
      if (!owner.state) owner.state = init()
      return [owner.state, state => { owner.state = state }]
    },
    useLayoutEffect(callback) { hooks.attach = callback },
  }
  const require = name => { assert.equal(name, 'react'); return react }
  class MutationObserver {
    constructor(callback) { this.callback = callback }
    observe(root) { observers.set(this.callback, root) }
    disconnect() { observers.delete(this.callback) }
  }
  const response = (status, body) => ({ ok: status === 200, json: async () => body })
  async function fetch(url, options) {
    assert.equal(url, '/douyin-plugin/api/panel')
    const payload = JSON.parse(options.body)
    const { id, action, bounds } = payload
    assert.equal(options.keepalive, action === 'close')
    requests.push(payload)
    const failed = failure?.action === action ? failure : null
    if (failed) failure = undefined
    if (failed && !failed.afterWrite) {
      throw new TypeError('Network disconnected')
    }
    if (held?.match(payload)) {
      const pause = held
      held = null
      await pause.promise
    }
    if (action === 'close') { host.delete(id); return response(200, { ok: true }) }
    if (action === 'open') host.set(id, { lastSeen: now, state: 'opening' })
    const panel = host.get(id)
    if (!panel || now - panel.lastSeen > 120000) {
      host.delete(id)
      return response(410, { error: 'Desktop view expired. Reopen the panel.' })
    }
    panel.lastSeen = now
    if (action === 'layout') {
      panel.bounds = bounds
      if (panel.state === 'opening') panel.state = 'ready'
    }
    if (mode && ['show', 'hide'].includes(action)) {
      assert.equal(payload.mode, mode)
      if (!delayedVisibility) panel.visible = action === 'show'
      if (panel.state === 'opening') panel.state = 'ready'
    }
    if (action === 'reload' && panel.state === 'ready') panel.state = 'loading'
    if (failed) throw new TypeError('Response lost after Host applied the command')
    if (legacyHost && action === 'status') return response(400, { error: 'Unknown panel action.' })
    if (panel.code) return response(200, { ok: false, code: panel.code })
    return response(200, { ok: true, state: panel.state, loadError: panel.loadError, ...(legacyHost ? {} : { visible: panel.visible ?? null }) })
  }
  new Function('window', 'document', 'navigator', 'crypto', 'MutationObserver', 'Date', 'fetch', 'setTimeout', 'clearTimeout', source)(
    window, document, { platform }, { randomUUID: () => `panel-${++nextId}` }, MutationObserver,
    { now: () => now }, fetch,
    (callback, delay) => { timers.set(++nextTimer, { callback, at: now + delay }); return nextTimer },
    id => timers.delete(id),
  )
  definition.factory(require).apply({
    effect(setup) { effects.push(setup()) },
    locale: { register() {}, bind: () => key => key },
    slots: {
      inject(slot, register) { return register() },
      register(options, component) { if (options.name === 'main') page = { options, component } },
    },
  })
  const render = (entry) => {
    const view = page.component(page.options.inject())
    hooks = entry
    return view.type(view.props)
  }
  return {
    host, requests, document, timers, listeners, panel: page.options.inject().panel,
    preferences: page.options.inject().work.preferences,
    setHidden(value) {
      document.hidden = value
      documentListeners.get('visibilitychange')()
    },
    resize(x) {
      mounted.element.getBoundingClientRect = () => ({ left: x, right: 1500, top: 80, bottom: 800 })
      resize()
    },
    mount(x = 250) {
      const entry = { element: { isConnected: true, getBoundingClientRect: () => ({ left: x, right: 1500, top: 80, bottom: 800 }) } }
      render(entry)
      const cleanup = entry.attach()
      mounted = entry
      return () => { entry.element.isConnected = false; cleanup() }
    },
    projectTitle(title) { document.title = title; notify(document.head) },
    documentListeners, observers,
    openOverlay(role, { left = 400, modal = false, visible = true } = {}) {
      const overlay = {
        role, visible, closed: false,
        closest(selector) { assert.match(selector, /data-state="closed"/); return this.closed ? this : null },
        checkVisibility() { return this.visible },
        matches(selector) { assert.match(selector, /aria-modal/); return modal },
        getBoundingClientRect() { return { left, right: left + 100, top: 100, bottom: 200 } },
      }
      overlays.add(overlay)
      notify(document.documentElement)
      return { close({ keepMounted = false } = {}) {
        if (keepMounted) overlay.closed = true
        else overlays.delete(overlay)
        notify(document.documentElement)
      } }
    },
    get state() { return mounted.state },
    get statusLabel() { return render(mounted).children[1].children[0].children[0] },
    click() { render(mounted).children[1].children.at(-1).props.onClick() },
    showWindow() { render(mounted).children[1].children.at(-2).props.onClick() },
    failNext(action, { afterWrite = false } = {}) { failure = { action, afterWrite } },
    get resizing() { return !!resize },
    hold(match) {
      let release
      const promise = new Promise(resolve => { release = resolve })
      held = { promise, match }
      return release
    },
    async advance(ms) {
      const until = now + ms
      for (;;) {
        const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0]
        if (!next || next[1].at > until) break
        const [id, event] = next
        now = event.at
        timers.delete(id)
        event.callback()
        await flush()
      }
      now = until
      await flush()
    },
    dispose() { for (const cleanup of effects.reverse()) cleanup?.() },
  }
}

for (const platform of ['Linux x86_64', 'MacIntel']) {
  const env = fixture({ platform })
  const leave = env.mount()
  await env.advance(0)
  assert.equal(env.document.title, 'Harness')
  assert.deepEqual(env.requests.map(r => r.action), ['open', 'show'])
  assert.equal(env.state.phase, 'ready')
  env.host.get('panel-1').visible = false // User pressed the native close button.
  await env.advance(2500)
  assert.equal(env.state.hidden, true)
  assert.equal(env.requests.at(-1).action, 'status', 'the heartbeat must not reopen the window')
  env.showWindow()
  await flush()
  assert.equal(env.host.get('panel-1').visible, true)
  leave()
  await flush()
  assert.equal(env.host.get('panel-1').visible, false)
  await env.advance(135000)
  env.mount()
  await flush()
  assert.equal(env.host.get('panel-1').visible, true)
  assert.equal(env.requests.some(r => r.action === 'layout'), false)
  env.dispose()
  await flush()
  assert.equal(env.host.size, 0)
}

for (const platform of ['MacIntel', 'Linux x86_64']) {
  const env = fixture({ platform })
  const leave = env.mount()
  await env.advance(0)
  const panel = env.host.get('panel-1')
  panel.visible = false
  env.failNext('status')
  await env.advance(2750)
  assert.equal(panel.visible, false, 'a lost heartbeat must not reopen a user-hidden window')
  env.failNext('show')
  env.showWindow()
  await flush()
  await env.advance(250)
  assert.equal(panel.visible, true, 'a lost explicit show must be retried')
  panel.visible = false
  env.failNext('show')
  env.showWindow()
  await flush()
  leave()
  await env.advance(500)
  assert.equal(env.requests.at(-1).action, 'hide', 'leaving supersedes a pending show retry')
  assert.equal(panel.visible, false)
  env.dispose()
}

// A successful write can lose its reply. A fast switch back must still send
// the opposite command, even if it matches the last acknowledged geometry.
for (const platform of ['Win32', 'MacIntel', 'Linux x86_64']) {
  const env = fixture({ platform })
  const leave = env.mount()
  await env.advance(0)
  const panel = env.host.get('panel-1')
  const visible = () => platform === 'Win32' ? panel.bounds[2] > 0 : panel.visible
  env.failNext(platform === 'Win32' ? 'layout' : 'hide', { afterWrite: true })
  leave()
  await flush()
  assert.equal(visible(), false)
  const detach = env.mount()
  await flush()
  assert.equal(visible(), true, 'must show immediately after an unacknowledged hide')
  detach()
  await flush()
  env.failNext(platform === 'Win32' ? 'layout' : 'show', { afterWrite: true })
  const leaveAgain = env.mount()
  await flush()
  assert.equal(visible(), true)
  leaveAgain()
  await flush()
  assert.equal(visible(), false, 'must hide immediately after an unacknowledged show')
  await env.advance(15000)
  assert.equal(visible(), false)
  env.dispose()
}

function assertStageDetached(env) {
  assert.equal(env.observers.size, 0)
  assert.equal(env.documentListeners.size, 0)
  assert.equal(env.resizing, false)
  assert.deepEqual([...env.listeners.keys()].sort(), ['pagehide', 'pageshow'])
}

for (const platform of ['Win32', 'MacIntel', 'Linux x86_64']) {
  const env = fixture({ platform })
  let leave = env.mount()
  await env.advance(0)
  for (let i = 0; i < 100; i++) {
    env.preferences.change({ policy: i % 2 ? 'save' : 'balanced', delay: 1 })
    if (platform === 'Win32') env.resize(300) // Leave while a frame is pending.
    leave()
    assertStageDetached(env)
    leave = env.mount()
    await flush()
    await env.advance(0)
    assert.equal(env.timers.size, 1, 'only the heartbeat survives a remount')
  }
  env.preferences.change({ policy: 'keep' })
  leave()
  await flush()
  const before = env.requests.length
  await env.advance(8 * 3600000)
  assert.equal(env.requests.length - before, 8 * 60 * 4, 'a single overnight heartbeat chain')
  assert.ok(env.host.has('panel-1'))
  assert.equal(env.requests.filter(r => r.action === 'open').length, 1)
  assertStageDetached(env)
  env.dispose()
  await flush()
  assert.equal(env.host.size + env.timers.size + env.listeners.size, 0)
}

{
  const env = fixture()
  assert.deepEqual(env.requests, [], 'registration must not open Douyin')
  const leave = env.mount()
  env.projectTitle('Harness: Douyin')
  await env.advance(0)
  const panel = env.host.get('panel-1')
  assert.equal(env.document.title, 'Harness: Douyin')
  assert.equal(env.state.phase, 'ready')
  assert.deepEqual(panel.bounds, [250, 80, 1250, 720])
  leave()
  await flush()
  assert.deepEqual(panel.bounds, zero, 'unmount must immediately hide the native overlay')
  await env.advance(135000)
  assert.ok(panel.lastSeen >= 120000, 'zero-size heartbeats must preserve the view past the watchdog')
  const leaveAgain = env.mount(320)
  assert.equal(env.state.phase, 'ready', 'reuse should not display a fresh loading state')
  await flush()
  assert.equal(env.host.get('panel-1'), panel)
  assert.deepEqual(panel.bounds, [320, 80, 1180, 720])
  assert.deepEqual(env.requests.filter(r => r.action !== 'layout' && r.action !== 'status').map(r => r.action), ['open'])
  const releaseLayout = env.hold(r => r.action === 'layout')
  await env.advance(5200) // Hold a heartbeat that started before the click.
  env.click()
  assert.equal(env.state.phase, 'loading')
  env.click()
  releaseLayout()
  await flush()
  assert.equal(env.state.phase, 'loading', 'older ready response must not clear queued reload')
  await env.advance(0)
  env.click()
  await flush()
  assert.deepEqual(env.requests.filter(r => r.action !== 'layout' && r.action !== 'status').map(r => r.action), ['open', 'reload'])
  assert.equal(env.state.phase, 'loading', 'Host accepting the command is not completion')
  panel.state = 'ready'
  await env.advance(300)
  assert.equal(env.state.phase, 'ready', 'native completion must re-enable reload')
  assert.equal(env.host.get('panel-1'), panel, 'refresh must not replace the view')
  env.failNext('layout')
  leaveAgain()
  await flush()
  await env.advance(250)
  assert.deepEqual(panel.bounds, zero, 'a transient hide failure must be retried')
  assert.equal(env.host.get('panel-1'), panel, 'a retry must not replace the view')
  env.dispose()
  await flush()
  assert.equal(env.host.size, 0, 'plugin dispose must close a parked view')
  assert.equal(env.listeners.size, 0)
  assert.equal(env.timers.size, 0)
}

{
  const env = fixture()
  const releaseOpen = env.hold(r => r.action === 'open')
  const leave = env.mount()
  await env.advance(0)
  env.projectTitle('Workspace session')
  assert.equal(env.document.title, 'DSH Douyin panel-1', 'slow open must keep its window handshake')
  leave()
  releaseOpen()
  await env.advance(0)
  await env.advance(0)
  assert.equal(env.document.title, 'Workspace session')
  assert.deepEqual(env.host.get('panel-1').bounds, zero, 'slow open must not show over the workspace')

  const releaseShow = env.hold(r => r.action === 'layout' && r.bounds[2] !== 0)
  const leaveSecond = env.mount(330)
  leaveSecond()
  const leaveThird = env.mount(360)
  leaveSecond() // Simulate stale cleanup; it must not detach the latest stage.
  releaseShow()
  await env.advance(0)
  await env.advance(0)
  assert.deepEqual(env.host.get('panel-1').bounds, [360, 80, 1140, 720])
  assert.equal(env.requests.filter(r => r.action === 'open').length, 1)
  leaveThird()
  await flush()

  env.host.delete('panel-1')
  env.mount()
  await flush()
  assert.equal(env.state.phase, 'failed', 'expired view must offer retry, not silently navigate home')
  assert.equal(env.requests.filter(r => r.action === 'open').length, 1)
  env.click()
  await env.advance(0)
  assert.equal(env.state.phase, 'ready')
  assert.ok(env.host.has('panel-2'))
  env.listeners.get('pagehide')()
  await flush()
  assert.equal(env.host.size, 0, 'document exit must close the native view')
  assert.equal(env.timers.size, 0)
  env.dispose()
}

{
  const env = fixture()
  const release = env.hold(r => r.action === 'open')
  env.mount()
  await env.advance(0)
  env.listeners.get('pagehide')()
  release()
  await flush()
  assert.equal(env.host.size, 0, 'open that completes after pagehide must not leak a process')
  assert.deepEqual(env.requests.map(r => r.action), ['open', 'close', 'close'])
  assert.equal(env.timers.size, 0)
  env.dispose()
}

{
  const env = fixture()
  env.mount()
  await env.advance(0)
  const panel = env.host.get('panel-1')
  assert.equal(env.statusLabel, 'feedReady', 'an older helper should retain the normal label')

  // Native owner minimization can hide the view even with unchanged bounds.
  const layoutCount = env.requests.filter(r => r.action === 'layout').length
  panel.visible = false
  await env.advance(2500)
  assert.equal(env.state.phase, 'ready')
  assert.equal(env.statusLabel, 'feedReadyHidden')
  assert.equal(env.requests.filter(r => r.action === 'layout').length, layoutCount)
  panel.visible = true
  await env.advance(2500)
  assert.equal(env.statusLabel, 'feedReady')

  env.setHidden(true)
  await flush()
  assert.deepEqual(panel.bounds, zero)
  panel.visible = false
  await env.advance(15000)
  assert.equal(env.statusLabel, 'feedReadyHidden')
  env.click()
  await flush()
  assert.equal(env.statusLabel, 'feedLoading', 'visibility must not override loading')
  panel.visible = true
  panel.state = 'ready'
  env.setHidden(false)
  await flush()
  assert.equal(env.statusLabel, 'feedReady')
  env.dispose()
  await flush()
}

{
  const env = fixture({ legacyHost: true })
  env.mount()
  await env.advance(5400)
  assert.equal(env.statusLabel, 'feedReady')
  assert.equal(env.requests.some(r => r.action === 'status'), false, 'older Hosts must not receive an unknown action')
  env.dispose()
  await flush()
}

{
  const env = fixture()
  const leave = env.mount()
  await env.advance(0)
  const panel = env.host.get('panel-1')
  const original = panel.bounds
  env.openOverlay('status') // Ordinary content is not an overlay.
  env.openOverlay('menu', { left: 10 }) // Sidebar menu outside the guest.
  env.openOverlay('dialog', { visible: false })
  await flush()
  assert.deepEqual(panel.bounds, original)

  const outer = env.openOverlay('dialog', { modal: true })
  await flush()
  assert.deepEqual(panel.bounds, zero)
  const inner = env.openOverlay('listbox')
  outer.close()
  await flush()
  assert.deepEqual(panel.bounds, zero, 'closing the outer layer must not reveal the view over the remaining dropdown')
  inner.close({ keepMounted: true })
  await flush()
  assert.deepEqual(panel.bounds, original, 'a mounted but closed layer must not keep the view hidden')

  const menu = env.openOverlay('menu')
  await flush()
  assert.deepEqual(panel.bounds, zero)
  env.setHidden(true)
  menu.close()
  await env.advance(180)
  assert.deepEqual(panel.bounds, zero, 'closing the menu while minimized must not show the view')
  env.setHidden(false)
  await flush()
  assert.deepEqual(panel.bounds, original)
  assert.equal(env.host.get('panel-1'), panel, 'the last close must restore the same native view')

  const last = env.openOverlay('dialog', { modal: true })
  leave()
  last.close()
  await env.advance(0)
  assert.deepEqual(panel.bounds, zero, 'closing an overlay must not reveal a detached view')
  assert.equal(env.observers.size, 0)
  assert.equal(env.documentListeners.size, 0)
  env.dispose()
  await flush()
}

{
  const env = fixture()
  const leave = env.mount()
  await env.advance(0)
  env.panel.release()
  await env.advance(0)
  assert.equal(env.host.size, 0)
  assert.equal(env.state.phase, 'released')
  assertStageDetached(env)
  leave()
  env.mount()
  await env.advance(1000)
  assert.equal(env.host.size, 0, 'manual release waits for explicit reopen')
  assertStageDetached(env)
  env.click()
  await env.advance(0)
  assert.ok(env.host.has('panel-2'))
  assert.equal(env.resizing, true, 'reopen must reattach layout observers')
  env.host.get('panel-2').state = 'loading'
  await env.advance(32500) // 2.5s to observe the change, then 30s without progress.
  assert.equal(env.state.error, 'LOAD_FAILED')
  assert.equal(env.host.size, 0)
  assertStageDetached(env)
  env.dispose()
}

// The Host writes to a pipe and replies before the helper reports visibility.
// A stale reply must not stay on screen for an entire 2.5 s heartbeat.
for (const platform of ['Win32', 'MacIntel', 'Linux x86_64']) {
  const env = fixture({ platform, delayedVisibility: true })
  const leave = env.mount()
  await env.advance(0)
  const panel = env.host.get('panel-1')
  panel.visible = true
  leave()
  await flush()
  panel.visible = false
  await env.advance(15000)
  env.mount()
  await flush()
  assert.equal(env.statusLabel, 'checkingVisibility')
  const before = env.requests.length
  panel.visible = true
  await env.advance(100)
  assert.equal(env.requests.length, before + 1)
  assert.equal(env.requests.at(-1).action, 'status')
  assert.equal(env.state.hidden, undefined)
  assert.equal(env.state.phase, 'ready')
  assert.equal(env.panel.getVisibility(), true)
  await env.advance(2499)
  assert.equal(env.requests.length, before + 1, 'normal polling resumes after one check')
  const overlay = platform === 'Win32' ? env.openOverlay('menu') : null
  if (!overlay) {
    panel.visible = false
    env.showWindow()
  }
  await flush()
  assert.equal(env.statusLabel, 'checkingVisibility')
  env.panel.release()
  await env.advance(500)
  assert.equal(env.requests.at(-1).action, 'close', 'release cancels a pending visibility check')
  assert.equal(env.state.phase, 'released')
  env.dispose()
  assert.equal(env.timers.size, 0)
}

{
  const env = fixture()
  env.mount()
  await env.advance(0)
  const panel = env.host.get('panel-1')
  panel.visible = true
  const menu = env.openOverlay('menu')
  await flush()
  panel.visible = false
  await env.advance(100)
  assert.equal(env.statusLabel, 'feedReadyHidden')
  menu.close()
  await flush()
  const count = env.requests.length
  await env.advance(2000)
  assert.equal(env.statusLabel, 'feedReadyHidden', 'respect a genuinely hidden window')
  assert.equal(env.requests.length, count + 1, 'no repeated probes if still hidden')
  assert.equal(env.requests.at(-1).action, 'status')
  env.dispose()
}

{
  const env = fixture({ delayedVisibility: true })
  const leave = env.mount()
  await env.advance(0)
  const panel = env.host.get('panel-1')
  panel.visible = true
  leave()
  await flush()
  panel.visible = false
  await env.advance(15000)
  const finishShow = env.hold(r => r.action === 'layout' && r.bounds[2] > 0)
  env.mount()
  env.resize(300)
  await env.advance(16)
  finishShow()
  await flush()
  await env.advance(0)
  assert.equal(env.statusLabel, 'checkingVisibility', 'a queued resize must preserve the visibility check')
  env.resize(350)
  await env.advance(16)
  panel.visible = true
  await env.advance(84)
  assert.equal(env.statusLabel, 'feedReady', 'a second resize must not postpone the original deadline')
  assert.equal(env.requests.at(-1).action, 'status')
  env.dispose()
}

for (const [policy, delay] of [['save', 0], ['balanced', 600000]]) {
  const env = fixture()
  const leave = env.mount()
  await env.advance(0)
  env.preferences.change({ policy })
  leave()
  const again = env.mount()
  await flush()
  await env.advance(delay)
  assert.ok(env.host.has('panel-1'), 'reattach cancels pending release')
  again()
  await flush()
  if (delay) {
    await env.advance(delay - 1)
    assert.ok(env.host.has('panel-1'))
  }
  await env.advance(1)
  assert.equal(env.host.size, 0)
  env.mount()
  await env.advance(0)
  assert.ok(env.host.has('panel-2'), 'automatic release allows automatic reopen')
  env.dispose()
}

for (const platform of ['Win32', 'MacIntel', 'Linux x86_64']) {
  const env = fixture({ platform })
  const leave = env.mount()
  await env.advance(0)
  const count = async () => {
    const before = env.requests.length
    await env.advance(60000)
    return env.requests.length - before
  }
  const active = await count()
  assert.equal(active, 24)
  if (platform === 'Win32') {
    const before = env.requests.length
    env.resize(300)
    env.resize(350)
    await env.advance(16)
    assert.deepEqual(env.host.get('panel-1').bounds, [350, 80, 1150, 720])
    assert.equal(env.requests.length, before + 1, 'coalesce changes in a frame')
  }
  env.setHidden(true)
  await flush()
  const minimized = await count()
  assert.equal(minimized, 4)
  env.setHidden(false)
  await flush()
  leave()
  await flush()
  const parked = await count()
  assert.equal(parked, 4)
  assert.equal(env.documentListeners.size, 0)
  console.log(platform, 'simulated requests/min', { active, minimized, parked })
  env.dispose()
}

for (const platform of ['Win32', 'MacIntel', 'Linux x86_64']) {
  const env = fixture({ platform })
  env.mount()
  await env.advance(0)
  const crash = () => {
    const panel = [...env.host.values()][0]
    panel[platform === 'Win32' ? 'code' : 'loadError'] = 'WEB_PROCESS_TERMINATED'
  }
  crash()
  await env.advance(2500)
  assert.equal(env.state.phase, 'recovering')
  await env.advance(750)
  assert.ok(env.host.has('panel-2'))
  crash()
  await env.advance(5000)
  assert.equal(env.state.error, 'WEB_PROCESS_TERMINATED')
  assert.equal(env.host.size, 0, 'do not loop on persistent crashes')
  env.click()
  await env.advance(0)
  crash()
  await env.advance(2500)
  env.panel.release()
  await env.advance(1000)
  assert.equal(env.state.phase, 'released')
  assert.equal(env.host.size, 0, 'manual release cancels automatic recovery')
  env.dispose()
}

console.log('Native views: park, reuse, visibility, overlays, legacy Host, race, timeout, recovery and release OK')
