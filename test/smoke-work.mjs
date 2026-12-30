// Drive the actual toolbar with observable DSH service doubles and a fake clock.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

let definition, page, now = 0, timeout, cursor, tree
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
    addEventListener() {}, removeEventListener() {} },
  { platform: 'Win32' }, { now: () => now },
  fn => { timeout = fn; return fn }, fn => { if (fn === timeout) timeout = null },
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
const status = observable(new Map([['a', a], ['b', b]]))
const ctx = {
  inject: (names, attach) => attach(ctx),
  get(key) { assert.equal(key, 'uiSession:sessionStatus'); return status },
  layout: { selectPanel: panel => opened.push(panel) },
  sessions: { list: observable(sessions) },
  workspaces: { list: observable({ archivedSessionIds }) },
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
  const button = nodes().find(el => el.type === 'button' && el.children[0] === text)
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
b.pendingInteraction = { sessionId: 'b', kind: 'approval', key: 'one' }
notify()
assert.match(labels(), /B · 正在等待你的授权/)
click('稍后')
notify()
assert.doesNotMatch(labels(), /授权/)
b.pendingInteraction = { sessionId: 'b', kind: 'question', key: 'two' }
notify()
assert.match(labels(), /回答/)
click('休息到本轮结束')
click('5 分钟')
assert.match(labels(), /05:00/)
now = 301000
timeout()
render()
assert.match(labels(), /回答 · 休息时间到了/)
assert.deepEqual(opened, [])
click('再休息 5 分钟')
assert.match(labels(), /05:00/)
assert.doesNotMatch(labels(), /休息时间到了/)
sessions.byId.b.retainedBy = {}
sessions.byId.a.retainedBy.mainView = 1
click('前往处理')
assert.deepEqual(opened, ['b'])
Object.assign(b, { running: false, completionUnread: true, completionFailed: true })
notify()
assert.doesNotMatch(labels(), /出错/)
delete b.pendingInteraction
notify()
assert.match(labels(), /执行出错/)
click('稍后')
notify()
assert.doesNotMatch(labels(), /执行出错/)
Object.assign(b, { running: true, completionUnread: false, completionFailed: false })
notify()
click('05:00')
click('休息到本轮结束')
b.running = false
notify()
assert.match(labels(), /本轮已结束 · 休息时间到了/)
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
assert.equal(timeout, null)
click('返回工作')
assert.deepEqual(opened, ['b', null])
for (const slot of hooks) slot?.off?.()
for (const cleanup of cleanups.reverse()) cleanup?.()
assert.equal(subscriptions.size, 0)
console.log('Work toolbar: opt-in, priorities, deduplication, navigation, archive race, timer and cleanup OK')
