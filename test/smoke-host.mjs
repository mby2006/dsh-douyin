// Smoke test for the Host half: mount the routes against a stub context.
//
//   node test/smoke-host.mjs
//
// The real cookie-authenticated browser path cannot be reproduced in this Node
// stub. Verify only rejection paths here, including 404 after simulated admission.
import assert from 'node:assert/strict'
import { apply, inject } from '../index.js'

function mount(connection) {
  let route
  apply({
    connection,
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

assert.deepEqual(inject, ['webServer', 'connection'])
const anonymous = mount({
  requestRejection(req) {
    return req.headers['sec-fetch-site'] === 'cross-site' ? 403 : 401
  },
})
const admitted = mount({ requestRejection: () => undefined })
const fallback = mount()
const loopback = { host: '127.0.0.1:12345' }
console.log('route OK')

const crossSite = { ...loopback, 'sec-fetch-site': 'cross-site' }
expectRejection('cross-site (host admission)', await anonymous('status', crossSite), 403, 'NOT_ADMITTED')
expectRejection('cross-site (fallback)', await fallback('status', crossSite), 403, 'FOREIGN_ORIGIN')
expectRejection('same-origin without credentials', await anonymous('status', { ...loopback, 'sec-fetch-site': 'same-origin' }), 401, 'NOT_ADMITTED')
expectRejection('loopback without credentials', await anonymous('status', loopback), 401, 'NOT_ADMITTED')

// A permissive host and a host without admission must both hit the local guard.
for (const [mode, call] of [['after admission', admitted], ['fallback', fallback]]) {
  expectRejection(`Host: evil.com (${mode})`, await call('status', { host: 'evil.com' }), 403, 'INVALID_HOST')
  expectRejection(`missing Host (${mode})`, await call('status'), 403, 'INVALID_HOST')
}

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

console.log('OK')
