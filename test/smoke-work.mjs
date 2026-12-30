// Drive the actual toolbar with observable DSH service doubles and a fake clock.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

let definition, page, now = 0, cursor, tree
const timers = new Map()
const storage = new Map()
const hooks = [], effects = [], cleanups = []
const react = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useRef: () => ({}),
  useLayoutEffect() {},
  useState(initial) {
    const i = cursor++
    if (!(i in hooks)) hooks[i] = typeof initial === 'function' ? initial() : initial
    return [hooks[i], value => { hooks[i] = value }]
  },
  useEffect(fn, deps) {
    const i = cursor++
    if (hooks[i]?.deps.every((v, j) => v === deps[j])) return
    effects.push(() => {
      hooks[i]?.off?.()
      hooks[i] = { deps, off: fn() }
    })
  },
}
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
new Function('window', 'navigator', 'Date', 'setTimeout', 'clearTimeout', source)(
  { dshDesktop: { browser: {} }, __ModuleLoader__: { load: d => { definition = d } },
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    addEventListener() {}, removeEventListener() {} },
  { platform: 'Win32' }, { now: () => now },
  (fn, ms) => { timers.set(fn, now + ms); return fn }, fn => timers.delete(fn),
)

const subscriptions = new Set()
function observable(value) {
  return { getSnapshot: () => value, subscribe(fn) {
    const listener = () => fn()
    subscriptions.add(listener)
    return () => subscriptions.delete(listener)
  } }
}
const a = { running: true }, b = { running: false, completionUnread: true }
const sessions = {
  phase: 'ready', ids: ['a', 'b'], byId: {
    a: { retainedBy: {}, displayTitle: 'A' },
    b: { retainedBy: { mainView: 1 }, displayTitle: 'B' },
  },
}
const archivedSessionIds = [], opened = []
const workspace = { phase: 'ready', state: 'idle', archivedSessionIds }
const status = observable(new Map([['a', a], ['b', b]]))
const ctx = {
  inject: (names, attach) => attach(ctx),
  get(key) { assert.equal(key, 'uiSession:sessionStatus'); return status },
  layout: { selectPanel: panel => opened.push(panel) },
  sessions: { list: observable(sessions) },
  workspaces: { list: observable(workspace) },
  uiWorkspace: { openSession: id => opened.push(id) },
  effect: setup => cleanups.push(setup()),
  slots: {
    inject: (name, fn) => fn(),
    register(options, component) {
      if (options.name === 'main') page = component(options.inject())
    },
  },
}
definition.factory(() => react).apply(ctx)
cursor = 0
const toolbar = page.type(page.props).children[1].children.find(el => el?.type?.name === 'WorkTools')
hooks.length = 0
function render() {
  cursor = 0
  tree = toolbar.type(toolbar.props)
  for (const commit of effects.splice(0)) commit()
}
function nodes(element = tree) {
  return [element, ...element.children.filter(Boolean).filter(c => c.type).flatMap(nodes)]
}
function click(text) {
  const button = nodes().find(el => el.type === 'button' && (el.children[0] === text || el.props['aria-label'] === text))
  assert.ok(button && !button.props.disabled, 'expected enabled ' + text)
  button.props.onClick()
  render()
}
function labels() {
  return nodes().flatMap(el => el.children.filter(c => typeof c === 'string')).join(' ')
}
function notify() {
  for (const listener of subscriptions) listener()
  render()
}
function advance(ms) {
  now += ms
  for (const [fn, at] of timers) if (now >= at) { timers.delete(fn); fn() }
  render()
}
render()
click('关注会话')
assert.match(labels(), /B/)
click('确认关注')
assert.doesNotMatch(labels(), /本轮已结束/)
a.pendingInteraction = { sessionId: 'a', kind: 'approval', key: 'other' }
notify()
assert.doesNotMatch(labels(), /授权/)
b.running = true
b.completionUnread = false
notify()
click('休息计时')
click('休息到本轮结束')
advance(3 * 60 * 60000)
assert.doesNotMatch(labels(), /本轮已结束|休息时间到了/)
// DSH keeps its last ready baseline on carrier loss. Until a new baseline
// arrives its archivedSessionIds may be stale, even between render and click.
workspace.state = 'loading'
click('返回工作')
assert.deepEqual(opened, [], 'do not navigate with a stale workspace baseline')
assert.match(labels(), /正在等待会话服务恢复/)
workspace.state = 'error'
notify()
assert.match(labels(), /正在等待会话服务恢复/)
workspace.state = 'idle'
notify()
assert.match(labels(), /休息到本轮结束/)
b.pendingInteraction = { sessionId: 'b', kind: 'approval', key: 'one' }
notify()
assert.match(labels(), /B · 正在等待你的授权/)
click('1 分钟后提醒')
notify()
assert.doesNotMatch(labels(), /授权/)
advance(59999)
assert.doesNotMatch(labels(), /授权/)
advance(1)
assert.match(labels(), /授权/)
click('1 分钟后提醒')
b.pendingInteraction = { sessionId: 'b', kind: 'question', key: 'two' }
notify()
assert.match(labels(), /回答/)
assert.equal(timers.size, 0, 'new request cancels stale snooze')
click('休息到本轮结束')
click('5 分钟')
assert.match(labels(), /05:00/)
advance(301000)
assert.match(labels(), /回答.*休息时间到了/)
assert.deepEqual(opened, [])
click('1 分钟后提醒')
assert.doesNotMatch(labels(), /回答/)
assert.match(labels(), /休息时间到了/)
advance(60000)
assert.match(labels(), /回答/)
click('再休息 5 分钟')
assert.match(labels(), /05:00/)
assert.doesNotMatch(labels(), /休息时间到了/)
sessions.byId.b.retainedBy = {}
sessions.byId.a.retainedBy.mainView = 1
const original = ctx.uiWorkspace.openSession
ctx.uiWorkspace.openSession = () => { throw new Error('transient host error') }
click('前往处理')
assert.match(labels(), /重试跳转/)
ctx.uiWorkspace.openSession = original
click('重试跳转')
assert.deepEqual(opened, ['b'])
Object.assign(b, { running: false, completionUnread: true, completionFailed: true })
notify()
assert.doesNotMatch(labels(), /出错/)
delete b.pendingInteraction
notify()
assert.match(labels(), /执行出错/)
click('知道了')
// Repeated updates from another live session must not re-arm the dismissed notice.
for (let i = 0; i < 1000; i++) {
  a.running = i % 2 === 1
  notify()
  assert.doesNotMatch(labels(), /执行出错|本轮已结束|正在等待你的授权/)
}
Object.assign(b, { running: true, completionUnread: false, completionFailed: false })
notify()
click('05:00')
click('休息到本轮结束')
b.running = false
notify()
assert.match(labels(), /本轮已结束.*休息时间到了/)
click('自由浏览')
assert.match(labels(), /本轮已结束/)
archivedSessionIds.push('b') // Disappears between drawing and clicking.
click('查看结果')
assert.deepEqual(opened, ['b'])
assert.match(labels(), /未跳转/)
click('取消关注')
click('休息计时')
const field = nodes().find(el => el.type === 'input')
field.props.onChange({ target: { value: '1.5' } })
render()
assert.ok(nodes().find(el => el.children[0] === '开始计时').props.disabled)
field.props.onChange({ target: { value: '7' } })
render()
click('开始计时')
assert.match(labels(), /07:00/)
click('07:00')
click('自由浏览')
assert.equal(timers.size, 0)
click('返回工作')
assert.deepEqual(opened, ['b', null])
const prefs = page.props.work.preferences
prefs.change({ autoFollow: true, snooze: 5, policy: 'balanced', delay: 2, id: 'secret' })
assert.deepEqual(JSON.parse([...storage.values()][0]), { autoFollow: true, snooze: 5, policy: 'balanced', delay: 2, duration: 7 })
for (const slot of hooks) slot?.off?.()
hooks.length = 0
definition.factory(() => react).apply(ctx)
toolbar.props.work = page.props.work
render()
assert.match(labels(), /已关注/)
a.pendingInteraction = { sessionId: 'a', kind: 'approval', key: 'new' }
notify()
click('5 分钟后提醒')
workspace.state = 'loading'
notify()
assert.match(labels(), /正在等待会话服务恢复/)
assert.equal(timers.size, 0, 'disconnect detaches the snooze timer')
advance(120000)
workspace.state = 'idle'
notify()
advance(179999)
assert.doesNotMatch(labels(), /授权/)
advance(1)
assert.match(labels(), /授权/, 'reconnect preserves the original snooze deadline')
click('5 分钟后提醒')
delete a.pendingInteraction
notify()
advance(300000)
assert.doesNotMatch(labels(), /授权/)
a.pendingInteraction = { sessionId: 'a', kind: 'approval', key: 'another' }
notify()
click('本次不再提醒')
advance(300000)
notify()
assert.doesNotMatch(labels(), /授权/)
click('已关注')
click('取消关注')
notify()
assert.doesNotMatch(labels(), /已关注/)
// Status can lag the session list on mount. Do not auto-follow whoever
// happens to be active later when the status stream catches up.
for (const slot of hooks) slot?.off?.()
hooks.length = 0
status.getSnapshot().delete('a')
render()
sessions.byId.a.retainedBy = {}
sessions.byId.b.retainedBy.mainView = 1
archivedSessionIds.length = 0
b.running = true
notify()
assert.doesNotMatch(labels(), /已关注/, 'a later session cannot inherit auto-follow')
click('关注会话')
workspace.phase = 'pending'
click('确认关注')
assert.doesNotMatch(labels(), /已关注/, 'pending archive list cannot authorize a follow')
workspace.phase = 'ready'
notify()
click('关注会话')
click('确认关注')
assert.match(labels(), /已关注/)
for (const slot of hooks) slot?.off?.()
for (const cleanup of cleanups.reverse()) cleanup?.()
assert.equal(subscriptions.size, 0)
console.log('Work toolbar: opt-in, priorities, deduplication, navigation, archive race, timer and cleanup OK')
