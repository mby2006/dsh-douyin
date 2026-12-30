// Smoke test for the Host half: mount the routes against a stub context.
//
//   node test/smoke-host.mjs
//
// The real cookie-authenticated browser path cannot be reproduced in this Node
// stub. Rejection paths are covered here, plus the admitted happy path through
// `/status` (which drives the real CLI when it is installed).
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { apply, inject } from '../index.js'
import { nativePanels, stageWindowsRuntime } from '../native-panel.js'

// Exercise a same-size upgrade even when the previously staged executable
// appears newer than the npm package. Never launch the helper in this test.
{
  const source = fileURLToPath(new URL('../native/win-x64/', import.meta.url))
  const dir = mkdtempSync(join(tmpdir(), 'douyin-stage-'))
  try {
    const exe = stageWindowsRuntime(source, dir)
    const expected = readFileSync(join(source, 'DouyinView.exe'))
    for (const flag of ['--no-sandbox', '--disable-gpu']) {
      assert.ok(!expected.includes(Buffer.from(flag, 'utf16le')), 'unexpected WebView2 override ' + flag)
    }
    writeFileSync(exe, Buffer.alloc(expected.length))
    const future = new Date(Date.now() + 86400000)
    utimesSync(exe, future, future)
    assert.deepEqual(readFileSync(stageWindowsRuntime(source, dir)), expected)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function mount(connection) {
  let route
  apply({
    // The plugin reads the service through `ctx.get('connection')`, never
    // `ctx.connection`, so a composition without the service still loads.
    get(name) { return name === 'connection' ? connection : undefined },
    effect(fn) { const dispose = fn(); return () => dispose?.() },
    webServer: {
      register(candidate) { route = candidate; return () => { route = null } },
    },
  })
  assert.equal(route?.kind, 'prefix', 'expected a prefix route')
  assert.equal(route.path, '/douyin-plugin')

  return async (path, headers = {}) => {
    const response = {
      status: 0,
      body: '',
      writableEnded: false,
      writeHead(status) { this.status = status },
      end(text) { this.body = text ?? ''; this.writableEnded = true },
    }
    await route.handler({ url: `/douyin-plugin/api/${path}`, method: 'GET', headers }, response)
    return response
  }
}

function expectRejection(label, response, status, code) {
  assert.equal(response.status, status, label)
  const body = JSON.parse(response.body)
  assert.equal(body.ok, false, label)
  assert.equal(body.error?.code, code, label)
  console.log(`${label}: ${response.status}`)
}

assert.deepEqual(inject, ['webServer'], 'connection must not be injected: a host without it would drop the plugin')
const anonymous = mount({
  requestRejection(req) {
    return req.headers['sec-fetch-site'] === 'cross-site' ? 403 : 401
  },
})
const admitted = mount({ requestRejection: () => undefined })
const throwing = mount({ requestRejection() { throw new Error('admission exploded') } })
const fallback = mount()
const loopback = { host: '127.0.0.1:12345' }
console.log('route OK')

const crossSite = { ...loopback, 'sec-fetch-site': 'cross-site' }
expectRejection('cross-site (host admission)', await anonymous('status', crossSite), 403, 'NOT_ADMITTED')
expectRejection('cross-site (fallback)', await fallback('status', crossSite), 403, 'FOREIGN_ORIGIN')
expectRejection('same-origin without credentials', await anonymous('status', { ...loopback, 'sec-fetch-site': 'same-origin' }), 401, 'NOT_ADMITTED')
expectRejection('loopback without credentials', await anonymous('status', loopback), 401, 'NOT_ADMITTED')
expectRejection('admission threw', await throwing('status', loopback), 403, 'NOT_ADMITTED')

// Without an admission service the plugin's own Host rule is the only fence, so
// both a foreign Host and a missing one must stop here.
for (const [label, headers] of [['Host: evil.com', { host: 'evil.com' }], ['missing Host', {}]]) {
  expectRejection(`${label} (fallback)`, await fallback('status', headers), 403, 'INVALID_HOST')
}

// With admission answering, the host's fence has already judged the Host — and
// it accepts authorities this plugin deliberately does not (a LAN bind, the
// configured trusted hosts). Re-checking loopback here would refuse those, so
// the request reaches the router: an unknown action answers 404.
assert.equal((await admitted('nope', { host: 'evil.com' })).status, 404, 'admitted request should reach the router')
console.log('admission owns the Host judgement: 404 past it')

// The admitted happy path — the assertion the old test had and this one lost.
const ok = await admitted('status', { ...loopback, 'sec-fetch-site': 'same-origin' })
assert.equal(ok.status, 200, `admitted /status must answer 200: ${ok.status} ${ok.body.slice(0, 200)}`)
const okBody = JSON.parse(ok.body)
assert.equal(okBody.ok, true, 'admitted /status must report ok')
assert.equal(typeof okBody.runtime?.type, 'string', 'status has no runtime report')
assert.equal(typeof okBody.shellUa, 'string', 'status has no request user agent')
console.log(`admitted /status: 200 (cli found=${okBody.cli?.found})`)

for (const host of ['127.0.0.1', '127.0.0.1:12345', 'localhost', 'localhost:12345', '[::1]', '[::1]:12345']) {
  assert.equal((await admitted('nope', { host })).status, 404, `unknown route on ${host}`)
}
console.log('unknown route: 404')

// Every route behind a removed control must still be gone after admission.
for (const gone of ['open-external', 'login-begin', 'login-complete', 'qr', 'favorites', 'works', 'text']) {
  assert.equal((await admitted(gone, loopback)).status, 404, `removed route ${gone}`)
}
console.log('removed routes: 404')

// 19-digit ids must survive as strings; counters must stay numeric.
const raw = '{"ok":true,"data":{"item_list":[{"item_id":7300000000000000001,"digg_count":12345}]}}'
const rewrite = /("(?:item_id|aweme_id|itemId|video_id)"\s*:\s*)(\d{15,})/g
const fixed = JSON.parse(raw.replace(rewrite, '$1"$2"'))
if (fixed.data.item_list[0].item_id !== '7300000000000000001') throw new Error('id rewrite failed')
if (fixed.data.item_list[0].digg_count !== 12345) throw new Error('id rewrite touched a counter')
console.log('big-id rewrite OK')

// Drive the Windows protocol in Linux CI too. The streams replace the helper.
{
  const id = '00000000-0000-4000-8000-000000000001'
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null })
  const commands = []
  child.stdin.on('data', chunk => commands.push(String(chunk)))
  child.stdin.once('finish', () => {
    child.exitCode = 0
    child.stdout.end()
    child.emit('close')
  })
  const panels = nativePanels(viewId => { assert.equal(viewId, id); return child },
    { platform: 'win32', arch: 'x64' })
  const call = async (action, bounds) => {
    const req = {
      method: 'POST', headers: { 'x-dsh-douyin': 'panel', 'content-type': 'application/json' },
      *[Symbol.asyncIterator]() { yield JSON.stringify({ id, action, bounds }) },
    }
    let response
    await panels.handle(req, null, (_, status, body) => { response = { status, ...body } })
    assert.ok(response, 'panel request must send a response')
    return response
  }
  try {
    assert.equal((await call('open')).state, 'opening')
    assert.equal((await call('reload')).state, 'opening', 'startup must not reload')
    assert.deepEqual(commands, [])
    assert.equal((await call('status')).visible, null, 'older helpers may not report visibility')
    child.stdout.write('attached\nvisibility hidden\nready\n')
    assert.deepEqual(await call('status'), { status: 200, ok: true, state: 'ready', visible: false, error: '' })
    child.stdout.write('visibility shown\n')
    assert.equal((await call('status')).visible, true)
    assert.deepEqual(commands, [], 'status polls must not write to native stdin')
    assert.equal((await call('layout', [0, 0, 0, 0])).visible, true, 'layout only acknowledges the command')
    child.stdout.write('visibility hidden\n')
    assert.equal((await call('status')).visible, false)
    assert.equal((await call('layout', [0, 0, 600, 400])).visible, false, 'show can still report hidden')
    child.stdout.write('visibility shown\n')
    assert.equal((await call('status')).visible, true)
    assert.deepEqual(commands.splice(0), ['0 0 0 0\n', '0 0 600 400\n'])
    assert.equal((await call('reload')).state, 'loading')
    assert.equal((await call('reload')).state, 'loading')
    assert.equal((await call('layout', [0, 0, 0, 0])).state, 'loading')
    assert.deepEqual(commands, ['reload\n', '0 0 0 0\n'])
    child.stdout.write('ready\n')
    assert.equal((await call('reload')).state, 'loading', 'completion should allow another reload')
    child.stdout.write('error Navigation failed https://example.invalid/?token=secret\n')
    child.stdout.write('visibility hidden\nready\n')
    assert.deepEqual(await call('reload'), { status: 200, state: 'failed', visible: true, ok: false,
      platform: 'win32', arch: 'x64', code: 'LOAD_FAILED', error: 'Page load failed.' })
    assert.deepEqual(commands, ['reload\n', '0 0 0 0\n', 'reload\n'])
    console.log('Windows Host gates reload until native completion and preserves failure state')
  } finally {
    panels.dispose()
    await new Promise(resolve => setImmediate(resolve))
  }
}

console.log('OK')
