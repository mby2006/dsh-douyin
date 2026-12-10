// Exercise the patched desktop acquire method without loading the desktop app.
// This checks partition naming and lease issuance, not Chromium disk I/O.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { randomUUID } from 'node:crypto'

const patch = readFileSync(new URL('../docs/dsh-desktop-douyin-session.patch', import.meta.url), 'utf8')
const desktopMethods = patch.trimEnd().split(/\r?\n/).slice(3)
  .filter(line => line.startsWith(' ') || line.startsWith('+')).map(line => line.slice(1)).join('\n')

function newDesktop(profile) {
  const configured = []
  const Guests = runInNewContext(`(class {
    partitions = new Map();
    leases = new Map();
    configureSession(value) { configured.push(value); }
    ${desktopMethods}
  })`, {
    process: { env: { DSH_DESKTOP_DOUYIN_PROFILE: profile } },
    configured, randomUUID, session: { fromPartition: value => value },
  })
  return { guests: new Guests(() => undefined), configured }
}

const identity = 'dsh-douyin-feed'
const owner = {}
const first = newDesktop('work')
const a = first.guests.acquire(owner, identity)
const b = first.guests.acquire(owner, identity)
assert.equal(a.partition, 'persist:dsh-douyin-feed-v1-work')
assert.equal(a.partition, b.partition)
assert.notEqual(a.lease, b.lease)
assert.equal(first.guests.leases.get(a.lease).owner, owner)
assert.equal(first.guests.leases.get(a.lease).partition, a.partition)
assert.equal(first.guests.leases.get(a.lease).attached, false)
assert.deepEqual(first.configured, [a.partition])
assert.equal(newDesktop('work').guests.acquire({}, identity).partition, a.partition)
assert.notEqual(newDesktop('personal').guests.acquire({}, identity).partition, a.partition)

const other = first.guests.acquire(owner, 'persist:dsh-douyin-feed-v1-work').partition
assert.match(other, /^dsh-sidebar-browser-/)
assert.equal(first.guests.acquire(owner, 'persist:dsh-douyin-feed-v1-work').partition, other)
assert.notEqual(newDesktop('work').guests.acquire(owner, 'persist:dsh-douyin-feed-v1-work').partition, other)
for (const profile of [undefined, '', '../work', 'Work', 'a'.repeat(65), 'work\n']) {
  assert.match(newDesktop(profile).guests.acquire(owner, identity).partition, /^dsh-sidebar-browser-/)
}
console.log('Electron desktop patch: stable profile partitions, memory fallback and owner-bound leases OK')
