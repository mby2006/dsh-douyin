import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { createHash } from 'node:crypto'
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

function requireComponent(path) {
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
    throw Object.assign(new Error('Native component missing.'), { code: 'MISSING_COMPONENT' })
  }
}

/**
 * Re-checks freshness on every call, not once per Host process: editing the exe and
 * reopening the panel has to pick the new build up without restarting the app.
 * @returns {string} absolute path to the staged executable.
 */
export function stageWindowsRuntime(sourceDir, targetDir) {
  mkdirSync(targetDir, { recursive: true })
  for (const name of binaries) {
    const from = join(sourceDir, name)
    const to = join(targetDir, name)
    requireComponent(from)
    // npm restores archive timestamps. Equal sizes and newer staged mtimes
    // can still point at a different helper with an older launch policy.
    if (existsSync(to) && readFileSync(from).equals(readFileSync(to))) continue
    copyFileSync(from, to)
  }
  return join(targetDir, 'DouyinView.exe')
}

function launchNativeView(id) {
  return spawn(stageWindowsRuntime(source, runtime), [id], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
}

function launchLinuxView() {
  const home = homedir()
  const data = process.env.XDG_DATA_HOME
  const cache = process.env.XDG_CACHE_HOME
  // DSH_HOME distinguishes local installations where configured; no renderer input.
  const identity = createHash('sha256').update(process.env.DSH_DOUYIN_LINUX_PROFILE || process.env.DSH_HOME || home).digest('hex').slice(0, 32)
  const dataRoot = join(data && isAbsolute(data) ? data : join(home, '.local', 'share'), 'dsh-douyin')
  const cacheRoot = join(cache && isAbsolute(cache) ? cache : join(home, '.cache'), 'dsh-douyin')
  const packaged = fileURLToPath(new URL(`./native/linux/${process.arch}/DouyinView`, import.meta.url))
  const helper = existsSync(packaged) ? packaged : fileURLToPath(new URL('./native/linux/DouyinView', import.meta.url))
  requireComponent(helper)
  return spawn(helper, [join(dataRoot, identity), join(cacheRoot, identity)], { stdio: ['pipe', 'pipe', 'ignore'] })
}

export function macProfile(home = homedir(), env = process.env) {
  const identity = env.DSH_DOUYIN_MACOS_PROFILE || env.DSH_HOME || home
  const hash = createHash('sha256').update('dsh-douyin/wk-profile/v1\0').update(identity).digest('hex')
  const variant = ((parseInt(hash[16], 16) & 3) | 8).toString(16)
  const uuid = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`
  return [uuid, join(home, 'Library', 'Application Support', 'dsh-douyin', uuid)]
}

function launchMacView() {
  const helper = fileURLToPath(new URL('./native/macos/DouyinView.app/Contents/MacOS/DouyinView', import.meta.url))
  requireComponent(helper)
  return spawn(helper, macProfile(), { stdio: ['pipe', 'pipe', 'ignore'] })
}

export function nativePanels(launchView, { platform = process.platform, arch = process.arch } = {}) {
  const separate = platform === 'linux' || platform === 'darwin'
  launchView ??= platform === 'darwin' ? launchMacView : separate ? launchLinuxView : launchNativeView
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
    const fail = (message, code = 'START_FAILED') => {
      if (panel.state === 'failed') return
      panel.state = 'failed'
      panel.error = message
      panel.code = code
    }
    const exited = () => fail('Desktop view closed.', panel.initialized ? 'WEB_PROCESS_TERMINATED' : 'START_FAILED')
    child.stdin.on('error', exited)
    child.once('error', () => fail('Cannot start native view.'))
    child.once('close', exited)
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (panel.state === 'failed') return
      // AppKit/GTK helpers announce window readiness before navigation finishes.
      if (line === 'ready') panel.initialized = true
      if (line === 'attached' || line === 'ready') panel.state = separate && line === 'ready' ? 'loading' : line
      else if (line === 'visibility shown' || line === 'visibility hidden') panel.visible = line === 'visibility shown'
      else if (separate && line === 'loaded') { panel.state = 'ready'; panel.loadError = '' }
      else if (separate && line.startsWith('load-error ')) {
        panel.state = 'ready'
        panel.loadError = line === 'load-error WEB_PROCESS_TERMINATED' ? 'WEB_PROCESS_TERMINATED' : 'LOAD_FAILED'
      } else if (line.startsWith('error ')) {
        const reason = line.slice(6)
        // Never forward exception text, local paths or navigation URLs.
        if (reason === 'NO_DISPLAY') fail('No desktop session.', 'UNSUPPORTED')
        else if (reason === 'RenderProcessExited' || reason === 'BrowserProcessExited') fail('Web process exited.', 'WEB_PROCESS_TERMINATED')
        else if (reason === 'PROFILE_IN_USE') fail('Profile busy.', 'BUSY')
        else if (panel.state === 'loading' || /^(?:Connection|CannotConnect|HostName|Certificate|Timeout|Disconnected|Server|Redirect|WebError|Navigation)/.test(reason)) {
          fail('Page load failed.', 'LOAD_FAILED')
        } else fail('Native view failed.')
      }
    })
    return panel
  }

  return {
    dispose() {
      clearInterval(watchdog)
      for (const id of panels.keys()) close(id)
    },
    async handle(req, res, send) {
      const reject = (status, code, error) => send(res, status, { ok: false, code, error, platform, arch })
      if (!['win32', 'linux', 'darwin'].includes(platform) || !['x64', 'arm64'].includes(arch)) return reject(501, 'UNSUPPORTED', 'Unsupported native panel platform.')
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
      const { id, action, bounds, mode } = payload ?? {}
      if (['linux', 'darwin'].includes(mode) && mode !== platform) {
        return reject(501, 'UNSUPPORTED', 'The native window requires a matching local Desktop Host.')
      }
      if (separate && (mode !== platform || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress))) {
        return reject(403, 'UNSUPPORTED', 'The native window requires a local Desktop connection.')
      }
      if (typeof id !== 'string' || !validId.test(id)) return send(res, 400, { error: 'Invalid panel ID.' })
      let panel = panels.get(id)
      if (action === 'close') {
        close(id)
        return send(res, 200, { ok: true })
      }
      if (action === 'open' && !panel) {
        if (panels.size >= 4 || (separate && panels.size)) return reject(409, 'BUSY', 'Another Douyin view is active.')
        try { panel = start(id) } catch (error) {
          if (platform === 'win32' && ['EBUSY', 'EPERM'].includes(error.code)) {
            return reject(409, 'BUSY', 'Close the previous native view and retry.')
          }
          return reject(503, error.code === 'MISSING_COMPONENT' ? error.code : 'START_FAILED', 'Cannot start native view.')
        }
      }
      if (!panel) return reject(410, 'EXPIRED', 'Desktop view expired. Reopen the panel.')
      panel.lastSeen = Date.now()
      if (action === 'layout') {
        if (!Array.isArray(bounds) || bounds.length !== 4 || bounds.some(n => !Number.isInteger(n) || n < 0 || n > 65535)) return send(res, 400, { error: 'Invalid panel bounds.' })
        if (separate) return send(res, 400, { error: 'Independent native windows do not accept layout.' })
        if (panel.state !== 'failed') panel.child.stdin.write(bounds.join(' ') + '\n')
      } else if (separate && (action === 'show' || action === 'hide')) {
        if (panel.state !== 'failed') panel.child.stdin.write(action + '\n')
      } else if (action === 'reload') {
        if (panel.state === 'ready') {
          // An acknowledgement is not a completed reload. Wait for native ready/error.
          panel.state = 'loading'
          panel.loadError = ''
          panel.child.stdin.write('reload\n')
        }
      } else if (action !== 'open' && action !== 'status') return send(res, 400, { error: 'Unknown panel action.' })
      send(res, 200, { ok: panel.state !== 'failed', state: panel.state, visible: panel.visible ?? null, error: panel.error,
        ...(action === 'open' || panel.code ? { platform, arch, code: panel.code } : {}),
        ...(separate ? { loadError: panel.loadError || '' } : {}) })
    },
  }
}
