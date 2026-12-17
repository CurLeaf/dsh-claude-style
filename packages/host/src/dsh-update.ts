/**
 * The host half of the account row's DSH update control (D43): the check runs
 * npm's `latest` tag through the shipped updater script, and the start hands
 * the same script to a systemd transient unit so stopping `dsh-web` cannot
 * kill the updater that is replacing it. The browser never names a package,
 * tag or service: the script and the host derive all of them.
 */
import { execFile, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { packageRoot } from './paths.js'

/** One answer of the npm check, shaped for the route and the footer button. */
export interface DshUpdateCheck {
  current: string
  latest: string
  updateAvailable: boolean
  autoUpdate: boolean
  error?: string
}

/** Phases the updater script leaves while it is still running. */
const ACTIVE_PHASES = new Set([
  'preparing', 'checking', 'stopping', 'installing', 'verifying', 'updating-plugins', 'starting', 'health-check', 'rolling-back',
])

/** After this the status file is a leftover, not proof that an update is running. */
const ACTIVE_WINDOW_MS = 35 * 60_000
/** The check spawns npm; a page load should not reach npm more often than this. */
const CHECK_TTL_MS = 5 * 60_000
/** A check or start is a short, bounded operation. */
const CHECK_TIMEOUT_MS = 60_000

interface ScriptAnswer {
  current?: unknown
  latest?: unknown
  updateAvailable?: unknown
  error?: unknown
}

function scriptPath() {
  return join(packageRoot(), 'scripts', 'dsh-update.sh')
}

function dshHome() {
  return process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : join(process.env.HOME ?? '/', '.dsh')
}

function statusFile() {
  return join(dshHome(), 'state', 'update-status.json')
}

function logFile() {
  return join(dshHome(), 'logs', 'dsh-update.log')
}

/** The path that makes the script's own `command -v node` resolve the running DSH prefix. */
function scriptEnv(): NodeJS.ProcessEnv {
  const node = dirname(process.execPath)
  return {
    ...process.env,
    PATH: [node, '/usr/local/bin', '/usr/bin', '/bin'].join(':'),
    HOME: process.env.HOME ?? '/',
    DSH_HOME: dshHome(),
  }
}

/** The systemd user unit this process runs under, when there is one. */
function serviceName(): string {
  try {
    const cgroup = readFileSync('/proc/self/cgroup', 'utf8')
    for (const line of cgroup.split('\n')) {
      if (line === '') continue
      const unit = line.slice(line.lastIndexOf(':') + 1).split('/').filter(Boolean).pop() ?? ''
      if (unit.endsWith('.service')) return unit.slice(0, -'.service'.length)
    }
  } catch {
    // A host without /proc has no systemd unit to restart.
  }
  return ''
}

/** The port `dsh web` was started with; the updater's health probe needs it. */
function webPort(): string {
  const args = process.argv
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--port' && i + 1 < args.length && /^\d+$/.test(args[i + 1] ?? '')) return args[i + 1]!
    if (args[i]?.startsWith('--port=') === true) {
      const value = args[i]!.slice('--port='.length)
      if (/^\d+$/.test(value)) return value
    }
  }
  return '3080'
}

function parseScriptAnswer(stdout: string): ScriptAnswer | null {
  const lines = stdout.trim().split(/\r?\n/).filter(line => line.trim() !== '')
  const last = lines.at(-1)
  if (last === undefined) return null
  try {
    const parsed: unknown = JSON.parse(last)
    return parsed !== null && typeof parsed === 'object' ? parsed as ScriptAnswer : null
  } catch {
    return null
  }
}

function runScript(args: string[]): Promise<{ ok: boolean, stdout: string, stderr: string }> {
  return new Promise((resolve) => {
    execFile('/bin/bash', [scriptPath(), ...args], {
      env: scriptEnv(),
      timeout: CHECK_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
    }, (error, stdout, stderr) => {
      resolve({
        ok: error === null,
        stdout: String(stdout),
        stderr: String(stderr),
      })
    })
  })
}

function readStatus(): unknown {
  try {
    const parsed: unknown = JSON.parse(readFileSync(statusFile(), 'utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function statusIsActive(status: unknown) {
  if (status === null || typeof status !== 'object') return false
  const record = status as { phase?: unknown, updatedAt?: unknown }
  if (typeof record.phase !== 'string' || !ACTIVE_PHASES.has(record.phase)) return false
  const updated = Date.parse(String(record.updatedAt ?? ''))
  return !Number.isNaN(updated) && Date.now() - updated < ACTIVE_WINDOW_MS
}

/**
 * Create the update control's host operations. One instance per route
 * registration; its check answer is cached for a few minutes, and a started
 * update clears the cache because the service is about to restart.
 */
export function createDshUpdate() {
  let checked: { at: number, value: Promise<DshUpdateCheck> } | null = null

  async function check(): Promise<DshUpdateCheck> {
    const autoUpdate = serviceName() !== ''
    if (!existsSync(scriptPath())) {
      return { current: '', latest: '', updateAvailable: false, autoUpdate, error: 'update script is missing' }
    }
    const answer = await runScript(['--check', '--tag', 'latest'])
    const parsed = parseScriptAnswer(answer.stdout)
    if (!answer.ok || parsed === null) {
      return {
        current: '',
        latest: '',
        updateAvailable: false,
        autoUpdate,
        error: parsed?.error !== undefined ? String(parsed.error) : answer.stderr.trim().slice(0, 200) || 'update check failed',
      }
    }
    return {
      current: String(parsed.current ?? ''),
      latest: String(parsed.latest ?? ''),
      updateAvailable: parsed.updateAvailable === true && autoUpdate,
      autoUpdate,
    }
  }

  function readCheck(force = false): Promise<DshUpdateCheck> {
    if (!force && checked !== null && Date.now() - checked.at < CHECK_TTL_MS) return checked.value
    const value = check()
    checked = { at: Date.now(), value }
    value.catch(() => {
      if (checked?.value === value) checked = null
      // The route answers the caught failure; this handler only drops the cache.
    })
    return value
  }

  function start(): { ok: boolean, started?: boolean, error?: string } {
    const script = scriptPath()
    const service = serviceName()
    if (!existsSync(script)) return { ok: false, error: 'update script is missing' }
    if (service === '') return { ok: false, error: 'automatic update needs the dsh-web systemd user service' }
    if (statusIsActive(readStatus())) return { ok: false, error: 'another update is running' }

    // A finished or failed status from an earlier attempt is not this
    // attempt's answer; the client polls the file for the new one.
    try {
      if (existsSync(statusFile())) rmSync(statusFile(), { force: true })
    } catch (error) {
      return { ok: false, error: `cannot clear the old update status: ${String(error)}` }
    }

    const unit = `dsh-update-${process.pid}-${Date.now()}`
    const answer = spawnSync('systemd-run', [
      '--user',
      '--collect',
      `--unit=${unit}`,
      '--description=DSH update (dsh-claude-style)',
      `--setenv=PATH=${dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin`,
      `--setenv=HOME=${process.env.HOME ?? '/'}`,
      `--setenv=DSH_HOME=${dshHome()}`,
      '/bin/bash',
      script,
      '--status-file', statusFile(),
      '--log-file', logFile(),
      '--tag', 'latest',
      '--service', service,
      '--port', webPort(),
    ], { encoding: 'utf8', timeout: 10_000 })
    if (answer.error !== undefined || answer.status !== 0) {
      const detail = (answer.stderr ?? '').trim().slice(0, 200)
      return { ok: false, error: detail === '' ? 'systemd-run refused the update' : detail }
    }
    checked = null
    return { ok: true, started: true }
  }

  function status(): unknown {
    return readStatus()
  }

  return { check: (force = false) => readCheck(force), start, status }
}
