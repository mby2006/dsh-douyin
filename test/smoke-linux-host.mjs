import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { nativePanels } from '../native-panel.js'

const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const other = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const cmds = []
const child = new EventEmitter()
child.exitCode = null
child.stdin = new PassThrough()
child.stdout = new PassThrough()
child.stdin.on('data', chunk => cmds.push(String(chunk)))
child.stdin.on('end', () => { child.exitCode = 0; child.emit('close', 0) })
let launchError
const panels = nativePanels(() => {
  if (launchError) throw launchError
  return child
}, { platform: 'linux', arch: 'x64' })
async function request(action, payload = {}, remoteAddress = '127.0.0.1') {
  const req = {
    method: 'POST', headers: { 'x-dsh-douyin': 'panel', 'content-type': 'application/json' }, socket: { remoteAddress },
    async *[Symbol.asyncIterator]() { yield JSON.stringify({ id, mode: 'linux', action, ...payload }) },
  }
  let result
  await panels.handle(req, {}, (_, status, body) => { result = { status, ...body } })
  return result
}
try {
  assert.equal((await request('open', {}, '192.0.2.10')).status, 403)
  assert.equal((await request('open', { mode: undefined })).status, 403)
  assert.equal((await request('open')).state, 'opening')
  assert.equal((await request('open', { id: other })).status, 409)
  child.stdout.write('ready\n')
  assert.equal((await request('show')).state, 'loading')
  child.stdout.write('loaded\n')
  assert.equal((await request('status')).state, 'ready')
  child.stdout.write('visibility shown\n')
  assert.equal((await request('status')).visible, true)
  assert.equal((await request('layout', { bounds: [0, 0, 0, 0] })).status, 400)
  assert.equal((await request('reload')).state, 'loading')
  child.stdout.write('load-error LOAD_FAILED\n')
  assert.equal((await request('status')).loadError, 'LOAD_FAILED')
  assert.equal((await request('reload')).state, 'loading')
  child.stdout.write('loaded\n')
  assert.equal((await request('hide')).loadError, '')
  child.stdout.write('load-error WEB_PROCESS_TERMINATED\n')
  assert.equal((await request('status')).loadError, 'WEB_PROCESS_TERMINATED')
  assert.equal((await request('close')).status, 200)
  assert.equal((await request('status')).status, 410)
  assert.deepEqual(cmds, ['show\n', 'reload\n', 'reload\n', 'hide\n', 'close\n'])
  for (const [code, expected] of [['MISSING_COMPONENT', 'MISSING_COMPONENT'], ['EACCES', 'START_FAILED']]) {
    launchError = Object.assign(new Error('/home/private/name'), { code })
    const result = await request('open')
    assert.equal(result.code, expected)
    assert.equal(result.status, 503)
    assert.equal(result.arch, 'x64')
    assert.doesNotMatch(JSON.stringify(result), /private/)
  }
} finally {
  panels.dispose()
}
console.log('Linux native Host smoke passed')
