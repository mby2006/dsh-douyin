import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const source = fileURLToPath(new URL('./native/win-x64/', import.meta.url))
const validId = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i

/**
 * Where the binaries are actually run from.
 *
 * The desktop host sandboxes processes launched from inside the workspace, and a
 * WebView2 browser process started from there never comes up: controller creation
 * fails with E_UNEXPECTED or ERROR_BUSY. The very same files run fine outside the
 * workspace, so they are staged into the local app data folder first.
 * @returns {string} absolute path to the staged executable.
 */
const runtime = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'),
  'DeepSeekHarness', 'dsh-douyin', 'bin')
const binaries = ['DouyinView.exe', 'Microsoft.Web.WebView2.Core.dll', 'WebView2Loader.dll']

/**
 * Re-checks freshness on every call, not once per Host process: editing the exe and
 * reopening the panel has to pick the new build up without restarting the app.
 * @returns {string} absolute path to the staged executable.
 */
function executable() {
  mkdirSync(runtime, { recursive: true })
  for (const name of binaries) {
    const from = join(source, name)
    const to = join(runtime, name)
    try {
      const current = existsSync(to) && statSync(to).size === statSync(from).size &&
        statSync(to).mtimeMs >= statSync(from).mtimeMs
      if (!current) copyFileSync(from, to)
    } catch (error) {
      // A panel that is still shutting down keeps the executable locked; the copy
      // already on disk stays in use and is refreshed on a later open.
    }
  }
  return join(runtime, 'DouyinView.exe')
}

function launchNativeView(id) {
  return spawn(executable(), [id], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
}

export function nativePanels(launchView = launchNativeView) {
  const panels = new Map()

  function close(id) {
    const panel = panels.get(id)
    if (!panel) return
    panels.delete(id)
    if (panel.child.exitCode === null && !panel.child.stdin.destroyed) {
      panel.child.stdin.end('close\n')
      const timer = setTimeout(() => panel.child.kill(), 5000)
      timer.unref()
      panel.child.once('close', () => clearTimeout(timer))
    }
  }

  const watchdog = setInterval(() => {
    for (const [id, panel] of panels) {
      if (Date.now() - panel.lastSeen > 120000) close(id)
    }
  }, 15000)
  watchdog.unref()

  function start(id) {
    const child = launchView(id)
    const panel = { child, state: 'opening', error: '', lastSeen: Date.now() }
    panels.set(id, panel)
    const fail = (message) => {
      panel.state = 'failed'
      panel.error ||= message
    }
    child.stdin.on('error', () => fail('Desktop view closed.'))
    child.once('error', (error) => fail(error.message))
    child.once('close', () => fail('Desktop view closed.'))
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (panel.state === 'failed') return
      if (line === 'attached' || line === 'ready') panel.state = line
      else if (line === 'visibility shown' || line === 'visibility hidden') panel.visible = line === 'visibility shown'
      else if (line.startsWith('error ')) fail(line.slice(6, 512))
    })
    return panel
  }

  return {
    dispose() {
      clearInterval(watchdog)
      for (const id of panels.keys()) close(id)
    },
    async handle(req, res, send) {
      if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch)) return send(res, 501, { error: 'Windows x64 or ARM64 with x64 emulation required.' })
      if (req.method !== 'POST' || req.headers['x-dsh-douyin'] !== 'panel' || req.headers['content-type'] !== 'application/json') {
        return send(res, 403, { error: 'Invalid panel request.' })
      }
      let payload
      try {
        let input = ''
        for await (const chunk of req) {
          input += chunk
          if (input.length > 1024) return send(res, 413, { error: 'Request too large.' })
        }
        payload = JSON.parse(input)
      } catch { return send(res, 400, { error: 'Invalid JSON.' }) }
      const { id, action, bounds } = payload ?? {}
      if (typeof id !== 'string' || !validId.test(id)) return send(res, 400, { error: 'Invalid panel ID.' })
      let panel = panels.get(id)
      if (action === 'close') {
        close(id)
        return send(res, 200, { ok: true })
      }
      if (action === 'open' && !panel) {
        if (panels.size >= 4) return send(res, 409, { error: 'Too many active panels.' })
        panel = start(id)
      }
      if (!panel) return send(res, 410, { error: 'Desktop view expired. Reopen the panel.' })
      panel.lastSeen = Date.now()
      if (action === 'layout') {
        if (!Array.isArray(bounds) || bounds.length !== 4 || bounds.some(n => !Number.isInteger(n) || n < 0 || n > 65535)) return send(res, 400, { error: 'Invalid panel bounds.' })
        if (panel.state !== 'failed') panel.child.stdin.write(bounds.join(' ') + '\n')
      } else if (action === 'reload') {
        if (panel.state === 'ready') {
          // An acknowledgement is not a completed reload. Wait for native ready/error.
          panel.state = 'loading'
          panel.child.stdin.write('reload\n')
        }
      } else if (action !== 'open' && action !== 'status') return send(res, 400, { error: 'Unknown panel action.' })
      send(res, 200, { ok: panel.state !== 'failed', state: panel.state, visible: panel.visible ?? null, error: panel.error })
    },
  }
}
