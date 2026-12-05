/**
 * Douyin bundle, Host half.
 *
 * Serves the small JSON API the sidebar panel calls:
 *
 *   GET /douyin-plugin/api/status              CLI presence + `auth status`
 *   GET /douyin-plugin/api/open-external?url=   the desktop's default browser
 *
 * Everything is read-only over the official CLI: this plugin never writes to a
 * session, never posts, comments or publishes, and never touches the running
 * agent. `auth logout` is deliberately not exposed.
 */
import { spawn } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Route prefix; deliberately outside `/api`, which the API carrier owns. */
const PREFIX = '/douyin-plugin'

/** Longest a single CLI call may take before it is killed. */
const TIMEOUT_MS = { status: 20000, probe: 15000 }

/**
 * Places the official installer puts the binary, then the usual Unix one.
 * @returns {string[]} candidate absolute paths, most specific first.
 */
function candidatePaths() {
  const out = []
  const configured = process.env.DOUYIN_OPEN_CLI_PATH
  if (configured) out.push(configured)
  if (process.env.LOCALAPPDATA) out.push(join(process.env.LOCALAPPDATA, 'douyin-open-cli', 'bin', 'douyin-open-cli.exe'))
  if (process.env.APPDATA) out.push(join(process.env.APPDATA, 'douyin-open-cli', 'bin', 'douyin-open-cli.exe'))
  out.push(join(homedir(), '.local', 'bin', 'douyin-open-cli'))
  return out
}

/**
 * Resolve the installed CLI once per call, so a fresh manual install is picked
 * up without restarting the Host.
 * @returns {string | null} the executable path, or null when none exists.
 */
function resolveCli() {
  for (const candidate of candidatePaths()) {
    try {
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
    } catch {
      // An unreadable candidate is simply not this one.
    }
  }
  return null
}

/**
 * Douyin item ids are 19 digits, past `Number.MAX_SAFE_INTEGER`, so a plain
 * `JSON.parse` would silently round them and every "open on Douyin" link would
 * point at the wrong work. Quote those literals in the raw text first; every
 * other number keeps its type.
 * @param {string} text - CLI stdout.
 * @returns {string} the same JSON with id fields as strings.
 */
function preserveBigIds(text) {
  return text.replace(/("(?:item_id|aweme_id|itemId|video_id|Id|GroupId)"\s*:\s*)(\d{15,})/g, '$1"$2"')
}

/**
 * Run the CLI and decode its JSON envelope.
 * @param {string[]} args - command line after the executable.
 * @param {number} timeoutMs - kill the child after this long.
 * @returns {Promise<{ ok: boolean, data?: unknown, error?: unknown, raw?: string, stderr?: string }>}
 */
function runCli(args, timeoutMs) {
  return new Promise((resolve) => {
    const bin = resolveCli()
    if (!bin) {
      resolve({ ok: false, error: { code: 'CLI_NOT_FOUND', message: '找不到 douyin-open-cli，请先安装官方 CLI。' } })
      return
    }
    let child
    let settled = false
    let stdout = ''
    let stderr = ''
    const finish = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      try {
        child?.kill()
      } catch {
        // Already gone.
      }
      finish({ ok: false, error: { code: 'TIMEOUT', message: `douyin-open-cli ${args[0]} 超时（${timeoutMs} ms）。` }, stderr })
    }, timeoutMs)
    try {
      child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env } })
    } catch (error) {
      finish({ ok: false, error: { code: 'SPAWN_FAILED', message: String(error?.message ?? error) } })
      return
    }
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk) => {
      stdout += chunk
      if (stdout.length > 4 * 1024 * 1024) stdout = stdout.slice(-1024 * 1024)
    })
    child.stderr?.on('data', (chunk) => {
      stderr += chunk
      if (stderr.length > 256 * 1024) stderr = stderr.slice(-64 * 1024)
    })
    child.on('error', (error) => {
      finish({ ok: false, error: { code: 'SPAWN_FAILED', message: String(error?.message ?? error) }, stderr })
    })
    child.on('close', (code) => {
      const text = stdout.trim()
      if (!text) {
        finish({ ok: false, error: { code: 'EMPTY_OUTPUT', message: `douyin-open-cli 没有输出（exit ${code}）。`, stderr } , stderr })
        return
      }
      try {
        const parsed = JSON.parse(preserveBigIds(text))
        finish({ ...parsed, raw: text, stderr })
      } catch {
        // `--version` and friends print plain text.
        finish({ ok: code === 0, raw: text, stderr })
      }
    })
  })
}

/**
 * Write one JSON response.
 * @param {import('node:http').ServerResponse} res - response to own.
 * @param {number} status - HTTP status.
 * @param {unknown} body - JSON body.
 */
function sendJson(res, status, body) {
  if (res.writableEnded) return
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(text)
}

/**
 * Answer one plugin API request.
 * @param {import('node:http').IncomingMessage} req - the request.
 * @param {import('node:http').ServerResponse} res - the response.
 */
async function handle(req, res) {
  // Only same-origin page code may drive this API: a cross-site request from a
  // random tab carries `cross-site` here and is refused.
  const site = req.headers['sec-fetch-site']
  if (typeof site === 'string' && site !== 'same-origin' && site !== 'none') {
    sendJson(res, 403, { ok: false, error: { code: 'FOREIGN_ORIGIN', message: '只接受本应用页面发起的请求。' } })
    return
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const action = url.pathname.slice(PREFIX.length).replace(/^\/api\//, '')

  switch (action) {
    case 'status': {
      const bin = resolveCli()
      const shellUa = String(req.headers['user-agent'] ?? '')
      if (!bin) {
        sendJson(res, 200, {
          ok: true,
          cli: { found: false, path: null, version: null },
          auth: null,
          runtime,
          shellUa,
        })
        return
      }
      const [version, auth] = await Promise.all([
        runCli(['--version'], TIMEOUT_MS.status),
        runCli(['auth', 'status'], TIMEOUT_MS.status),
      ])
      let authData = auth.data ?? null
      /**
       * `auth status` reports a *lazily* expired token: the CLI renews it on the
       * next authenticated call and only then reports it valid again. Reporting
       * that raw state told the user "authorization expired" about a credential
       * that renews itself on use. One cheap call settles it — and if the token
       * genuinely needs a re-scan, that call fails and the expired state stands.
       */
      let authProbe = 'skipped'
      if (authData && (authData.credential_status === 'expired' || authData.reauthorization_required === true)) {
        const probe = await runCli(['user', 'favorites', '--count', '1'], TIMEOUT_MS.probe)
        authProbe = probe.ok !== false ? 'refreshed' : 'failed'
        if (probe.ok !== false) {
          const again = await runCli(['auth', 'status'], TIMEOUT_MS.status)
          if (again.data) authData = again.data
        }
      }
      sendJson(res, 200, {
        ok: true,
        cli: { found: true, path: bin, version: firstLine(version.raw) },
        auth: authData,
        authError: auth.error ?? null,
        authProbe,
        runtime,
        shellUa,
      })
      return
    }
    case 'open-external': {
      const target = url.searchParams.get('url') ?? ''
      if (!isDouyinUrl(target)) {
        sendJson(res, 400, { ok: false, error: { code: 'BAD_URL', message: '只允许在系统浏览器打开 douyin.com 的 https 地址。' } })
        return
      }
      const result = await openInBrowser(target)
      sendJson(res, 200, result.ok ? { ok: true } : { ok: false, error: { code: 'LAUNCH_FAILED', message: result.error } })
      return
    }
    default:
      sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: `未知接口 ${action}` } })
  }
}

/**
 * @param {string | undefined} text - command output.
 * @returns {string | null} its first non-empty line.
 */
function firstLine(text) {
  if (!text) return null
  const line = text.split(/\r?\n/).find((entry) => entry.trim())
  return line ? line.trim().slice(0, 120) : null
}

/**
 * Facts about the process this Host runs in, reported by `/status`.
 *
 * The desktop app runs this Host in a child Node process (`DeepSeek Harness.exe
 * --expose-internals …/dsh-desktop-host/lib/index.js`), not inside the Electron
 * main process that owns the embedded browser. So `process.versions.electron`
 * is set while `require('electron')` is not the API: a plugin cannot reach
 * `app.userAgentFallback` or a webContents from here.
 * @type {{ type: string, electron: string | null, node: string | null }}
 */
const runtime = {
  type: typeof process.type === 'string' ? process.type : 'node-child',
  electron: process.versions.electron ?? null,
  node: process.versions.node ?? null,
}

/**
 * Open a URL in the desktop's default browser.
 *
 * The embedded browser is off-limits to a plugin, and the application window
 * denies `window.open`, so this is the only working route to a full Douyin
 * page. No shell is involved: each platform gets an executable plus the URL as
 * one argument.
 * @param {string} target - an https URL on a douyin.com host.
 * @returns {Promise<{ ok: boolean, error?: string }>} whether the launcher started.
 */
function openInBrowser(target) {
  return new Promise((resolve) => {
    let command
    let args
    if (process.platform === 'win32') {
      command = 'rundll32.exe'
      args = ['url.dll,FileProtocolHandler', target]
    } else if (process.platform === 'darwin') {
      command = 'open'
      args = [target]
    } else {
      command = 'xdg-open'
      args = [target]
    }
    try {
      const child = spawn(command, args, { windowsHide: false, detached: true, stdio: 'ignore' })
      child.on('error', (error) => resolve({ ok: false, error: String(error?.message ?? error) }))
      child.unref()
      resolve({ ok: true })
    } catch (error) {
      resolve({ ok: false, error: String(error?.message ?? error) })
    }
  })
}

/**
 * @param {string} value - a candidate URL from the page.
 * @returns {boolean} whether it is a plain https URL on a douyin.com host.
 */
function isDouyinUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && (url.hostname === 'douyin.com' || url.hostname.endsWith('.douyin.com'))
  } catch {
    return false
  }
}

/** @type {string[]} */
export const inject = ['webServer']

/**
 * Mount the Douyin API on the Host's own HTTP server.
 * @param {import('@deepseek-ai/cordis').Context} ctx - the Host plugin context.
 */
export function apply(ctx) {
  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: PREFIX, handler: handle }),
    'dsh-douyin: /douyin-plugin routes',
  )
}
