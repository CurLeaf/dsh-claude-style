/**
 * The account row's DSH update control (D43, D75). The host owns the npm
 * check and the updater script; this entry is always present on a host that
 * can update, checks the stable release on load and every few hours, and lets
 * the reader check at once by pressing it. The footer takeover seats it at the
 * end of the row (footer-seats.ts); with the takeover off it stays in the
 * host's footer actions.
 */
import * as React from 'react'
import * as primitives from '@deepseek-ai/dsh-client-ui-primitives'
import { DSH_UPDATE_CHECK_PATH, DSH_UPDATE_START_PATH, DSH_UPDATE_STATUS_PATH } from '@dsh-claude-style/contracts/routes'
import { registerSlotEntries } from '@dsh-claude-style/engine/host'
import type { HostContext, HostFiber } from '@dsh-claude-style/engine/host'
import { copy } from './copy'

/** How often the button refreshes its answer without a press. */
const AUTO_CHECK_MS = 6 * 60 * 60_000
/** How long a started update may take before the button gives up polling. */
const UPDATE_WAIT_MS = 15 * 60_000

interface DshUpdateCheck {
  current?: string
  latest?: string
  updateAvailable?: boolean
  autoUpdate?: boolean
}

interface RouteAnswer {
  ok?: boolean
  error?: string
  status?: unknown
}

async function readRoute<Value>(path: string, init?: RequestInit): Promise<Value> {
  const response = await fetch(path, { credentials: 'same-origin', ...init })
  const body = await response.json() as Value & RouteAnswer
  if (!response.ok || body.ok !== true) throw new Error(body.error ?? `HTTP ${response.status}`)
  return body
}

function RefreshGlyph() {
  return React.createElement('svg', {
    width: 12,
    height: 12,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.4,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
  },
  React.createElement('path', { d: 'M13 8a5 5 0 1 1-1.46-3.54' }),
  React.createElement('path', { d: 'M13 2.5V5h-2.5' }))
}

function statusPhase(status: unknown): string {
  if (status === null || typeof status !== 'object') return ''
  const phase = (status as { phase?: unknown }).phase
  return typeof phase === 'string' ? phase : ''
}

function DshUpdateEntry() {
  const [check, setCheck] = React.useState<DshUpdateCheck | null>(null)
  const [confirming, setConfirming] = React.useState(false)
  const [latestOpen, setLatestOpen] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [checking, setChecking] = React.useState(false)
  const [error, setError] = React.useState('')
  const mounted = React.useRef(true)
  const running = React.useRef<Promise<DshUpdateCheck | null> | null>(null)

  const refresh = React.useCallback((force: boolean) => {
    if (!force && running.current !== null) return running.current
    const request = (async () => {
      try {
        const path = force ? `${DSH_UPDATE_CHECK_PATH}?fresh=1` : DSH_UPDATE_CHECK_PATH
        const answer = await readRoute<DshUpdateCheck>(path)
        if (mounted.current) {
          setCheck(answer)
          setError('')
        }
        return answer
      } catch (reason) {
        if (mounted.current) setError(String((reason as { message?: unknown } | null)?.message ?? reason))
        return null
      }
    })()
    running.current = request
    void request.finally(() => {
      if (running.current === request) running.current = null
    })
    return request
  }, [])

  React.useEffect(() => {
    mounted.current = true
    void refresh(false)
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh(false)
    }, AUTO_CHECK_MS)
    return () => {
      mounted.current = false
      window.clearInterval(timer)
    }
  }, [refresh])

  async function press() {
    if (busy || checking) return
    if (check?.updateAvailable === true) {
      setConfirming(true)
      return
    }
    setChecking(true)
    setError('')
    const answer = await refresh(true)
    if (!mounted.current) return
    setChecking(false)
    if (answer === null) return
    if (answer.updateAvailable === true) setConfirming(true)
    else setLatestOpen(true)
  }

  async function start() {
    setConfirming(false)
    setBusy(true)
    setError('')
    const baseline = check?.current ?? ''
    try {
      await readRoute(DSH_UPDATE_START_PATH, { method: 'POST' })
    } catch (reason) {
      if (!mounted.current) return
      setBusy(false)
      setError(String((reason as { message?: unknown } | null)?.message ?? reason))
      return
    }
    const began = Date.now()
    const poll = async () => {
      if (!mounted.current) return
      try {
        const answer = await readRoute<{ status?: unknown }>(DSH_UPDATE_STATUS_PATH)
        const phase = statusPhase(answer.status)
        if (phase === 'done') {
          window.location.reload()
          return
        }
        if (phase === 'failed') {
          setBusy(false)
          setError(copy('dshUpdateFailed'))
          return
        }
      } catch {
        // The service is between its stop and its start; ask again.
      }
      try {
        // The updater's status file can stop at its health check before the
        // restarted service writes the final record. A check that reports the
        // new installed version has the same answer.
        const answer = await readRoute<DshUpdateCheck>(DSH_UPDATE_CHECK_PATH)
        if (answer.updateAvailable !== true && answer.current !== undefined && answer.current !== '' && answer.current !== baseline) {
          window.location.reload()
          return
        }
      } catch {
        // The service is still down; the next poll asks again.
      }
      if (Date.now() - began > UPDATE_WAIT_MS) {
        setBusy(false)
        setError(copy('dshUpdateFailed'))
        return
      }
      window.setTimeout(() => { void poll() }, 2000)
    }
    void poll()
  }

  if (check === null || check.autoUpdate !== true) return null
  const available = check.updateAvailable === true
  const latest = check.latest ?? ''
  const label = error !== ''
    ? copy('dshUpdateRetry')
    : busy
      ? copy('dshUpdateBusy')
      : checking
        ? copy('dshUpdateChecking')
        : available ? copy('dshUpdateEntry') : copy('dshUpdateCheck')
  const title = error !== ''
    ? error
    : busy
      ? copy('dshUpdateBusy')
      : checking
        ? copy('dshUpdateChecking')
        : available ? copy('dshUpdateAvailable', { version: latest }) : copy('dshUpdateCheck')
  const seat = { 'data-dsh-plugin': 'update', 'data-dsh-part': 'entry' } as unknown as React.ButtonHTMLAttributes<HTMLButtonElement>
  const button = React.createElement(primitives.Button, {
    variant: 'ghost',
    size: 'sm',
    disabled: busy || checking,
    title,
    'aria-label': title,
    onClick: () => { void press() },
    ...seat,
  }, RefreshGlyph(), React.createElement('span', null, label))
  const confirmDialog = confirming
    ? React.createElement(primitives.Modal, {
      open: true,
      onClose: () => { setConfirming(false) },
      title: copy('dshUpdateTitle'),
      closeLabel: copy('dshUpdateCancel'),
      description: copy('dshUpdateDesc', { current: check.current ?? '', latest }),
      footer: React.createElement(React.Fragment, null,
        React.createElement(primitives.Button, { variant: 'outline', onClick: () => { setConfirming(false) } }, copy('dshUpdateCancel')),
        React.createElement(primitives.Button, { variant: 'primary', onClick: () => { void start() } }, copy('dshUpdateConfirm'))),
    })
    : null
  const latestDialog = latestOpen
    ? React.createElement(primitives.Modal, {
      open: true,
      onClose: () => { setLatestOpen(false) },
      title: copy('dshUpdateLatestTitle'),
      closeLabel: copy('dshUpdateClose'),
      description: copy('dshUpdateLatestDesc', { version: check.current || latest }),
      footer: React.createElement(primitives.Button, { variant: 'primary', onClick: () => { setLatestOpen(false) } }, copy('dshUpdateClose')),
    })
    : null
  return React.createElement(React.Fragment, null, button, confirmDialog, latestDialog)
}

/** Register the DSH update control in the host's footer actions, where the account takeover seats it. */
export function registerDshUpdateEntry(ctx: HostContext): HostFiber | null {
  return registerSlotEntries(ctx, [{
    options: {
      name: 'sidebar.footer.action',
      id: 'claude-style-dsh-update',
      order: 1000,
      label: () => copy('dshUpdateEntry'),
    },
    component: DshUpdateEntry,
  }], 'dsh-claude-style: dsh update entry')
}
