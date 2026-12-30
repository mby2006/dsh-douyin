import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { join } from 'node:path'
import { macProfile, nativePanels } from '../native-panel.js'

const home = '/Users/test'
const [uuid, directory] = macProfile(home, { DSH_HOME: '/profile-a' })
assert.match(uuid, /^[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
assert.equal(directory, join(home, 'Library', 'Application Support', 'dsh-douyin', uuid))
assert.deepEqual(macProfile(home, { DSH_HOME: '/profile-a' }), [uuid, directory])
assert.notEqual(macProfile(home, { DSH_HOME: '/profile-b' })[0], uuid)
assert.notEqual(macProfile(home, { DSH_HOME: '/profile-a', DSH_DOUYIN_MACOS_PROFILE: 'dedicated' })[0], uuid)

const child = new EventEmitter()
child.exitCode = null
child.stdin = new PassThrough()
child.stdout = new PassThrough()
const commands = []
child.stdin.on('data', chunk => commands.push(String(chunk)))
child.stdin.on('end', () => { child.exitCode = 0; child.emit('close') })
const panels = nativePanels(() => child, { platform: 'darwin', arch: 'arm64' })
async function request(action, { mode = 'darwin', remoteAddress = '::1' } = {}) {
  const req = {
    method: 'POST', headers: { 'x-dsh-douyin': 'panel', 'content-type': 'application/json' }, socket: { remoteAddress },
    async *[Symbol.asyncIterator]() { yield JSON.stringify({ id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', mode, action }) },
  }
  let result
  await panels.handle(req, {}, (_, status, body) => { result = { status, ...body } })
  return result
}
try {
  assert.equal((await request('open', { remoteAddress: '192.0.2.50' })).status, 403)
  assert.equal((await request('open', { mode: 'linux' })).status, 501)
  assert.equal((await request('open')).state, 'opening')
  child.stdout.write('ready\n')
  assert.equal((await request('show')).state, 'loading')
  child.stdout.write('loaded\n')
  assert.equal((await request('status')).state, 'ready')
  child.stdout.write('visibility shown\n')
  assert.equal((await request('status')).visible, true)
  assert.equal((await request('reload')).state, 'loading')
  child.stdout.write('loaded\n')
  assert.equal((await request('hide')).state, 'ready')
  child.stdout.write('visibility hidden\n')
  assert.equal((await request('status')).visible, false)
  assert.equal((await request('close')).status, 200)
  assert.deepEqual(commands, ['show\n', 'reload\n', 'hide\n', 'close\n'])
} finally {
  panels.dispose()
}
console.log('macOS native Host and stable profile smoke passed')
