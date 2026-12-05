// Smoke test for the Host half: mount the routes against a stub context and
// drive them with the douyin-open-cli installed on this machine.
//
//   node test/smoke-host.mjs
//
// Without the CLI it stops after the route and guard checks and says why.
import { pathToFileURL, fileURLToPath } from 'node:url'

const file = fileURLToPath(new URL('../index.js', import.meta.url))
const mod = await import(pathToFileURL(file).href)

let route = null
const ctx = {
  effect(fn) { const dispose = fn(); return () => dispose?.() },
  webServer: {
    register(candidate) { route = candidate; return () => { route = null } },
  },
}
if (typeof mod.apply !== 'function') throw new Error('apply missing')
mod.apply(ctx)
if (!route) throw new Error('route not registered')
if (route.kind !== 'prefix' || route.path !== '/douyin-plugin') throw new Error(`unexpected route ${JSON.stringify({ kind: route.kind, path: route.path })}`)
if (!Array.isArray(mod.inject) || !mod.inject.includes('webServer')) throw new Error('inject missing webServer')
console.log('route OK')

async function call(path, headers = {}) {
  const response = {
    status: 0,
    body: '',
    writableEnded: false,
    writeHead(status) { this.status = status },
    end(text) { this.body = text ?? ''; this.writableEnded = true },
  }
  await route.handler({ url: path, method: 'GET', headers }, response)
  return response
}

const foreign = await call('/douyin-plugin/api/status', { 'sec-fetch-site': 'cross-site' })
if (foreign.status !== 403) throw new Error(`foreign request allowed: ${foreign.status}`)
console.log('cross-site guard OK')

const sameOrigin = await call('/douyin-plugin/api/status', { 'sec-fetch-site': 'same-origin' })
if (sameOrigin.status !== 200) throw new Error('same-origin request rejected')
const status = JSON.parse(sameOrigin.body)
if (!status.ok) throw new Error(`status failed: ${sameOrigin.body.slice(0, 300)}`)
if (!status.runtime || typeof status.runtime.type !== 'string') throw new Error('status has no runtime report')
if (typeof status.shellUa !== 'string') throw new Error('status has no request user agent')
console.log('diagnostics OK:', status.runtime.type)
if (!status.cli?.found) {
  console.log('SKIP: douyin-open-cli is not installed; CLI-dependent checks were not run')
  process.exit(0)
}
console.log('status OK:', status.cli.version, '| logged_in =', status.auth?.logged_in)

// The CLI reports a lazily expired token that renews on the next call. The Host
// has to probe before reporting it, otherwise a healthy credential looks dead.
if (!['skipped', 'refreshed', 'failed'].includes(status.authProbe)) {
  throw new Error(`status has no auth probe report: ${status.authProbe}`)
}
if (status.authProbe === 'refreshed') {
  if (status.auth?.credential_status !== 'valid') {
    throw new Error(`probe reported a refresh but the credential is ${status.auth?.credential_status}`)
  }
  if (status.auth?.reauthorization_required === true) throw new Error('a refreshed credential still asks for reauthorization')
}
if (status.authProbe === 'skipped' && status.auth?.credential_status === 'expired') {
  throw new Error('an expired credential was reported without a probe')
}
console.log('auth probe OK:', status.authProbe)

const missing = await call('/douyin-plugin/api/nope')
if (missing.status !== 404) throw new Error(`unknown action answered ${missing.status}`)
console.log('404 OK')

// Every route behind a removed control must be gone, not left answering with no
// UI to drive it: the sign-in flow, the favourites list and the text lookup.
for (const gone of ['login-begin', 'login-complete', 'qr', 'favorites', 'works', 'text']) {
  const removed = await call(`/douyin-plugin/api/${gone}`)
  if (removed.status !== 404) throw new Error(`${gone} is still routed: ${removed.status}`)
}
console.log('removed routes OK')

// The system-browser route must refuse everything that is not a Douyin https URL,
// so a crafted page cannot make the Host launch arbitrary programs.
for (const target of ['https://evil.example/x', 'file:///C:/Windows/System32/cmd.exe', 'https://douyin.com.evil.example/', '']) {
  const refused = await call(`/douyin-plugin/api/open-external?url=${encodeURIComponent(target)}`)
  if (refused.status !== 400) throw new Error(`open-external accepted ${JSON.stringify(target)}: ${refused.status}`)
}
console.log('open-external guard OK')

// 19-digit ids must survive as strings; counters must stay numeric.
const raw = '{"ok":true,"data":{"item_list":[{"item_id":7300000000000000001,"digg_count":12345}]}}'
const rewrite = /("(?:item_id|aweme_id|itemId|video_id)"\s*:\s*)(\d{15,})/g
const fixed = JSON.parse(raw.replace(rewrite, '$1"$2"'))
if (fixed.data.item_list[0].item_id !== '7300000000000000001') throw new Error('id rewrite failed')
if (fixed.data.item_list[0].digg_count !== 12345) throw new Error('id rewrite touched a counter')
console.log('big-id rewrite OK')

console.log('OK')
