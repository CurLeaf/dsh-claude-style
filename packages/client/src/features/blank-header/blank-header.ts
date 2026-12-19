import * as React from 'react'
import { hostLocale, hostUiSession, withSlots } from '@dsh-claude-style/engine/host'
import type { HostContext, HostFiber, HostText } from '@dsh-claude-style/engine/host'
import type {
  HostSessionListSnapshot, HostSlotRegistration, HostSlotsService, HostSnapshotSource,
} from '@dsh-claude-style/contracts/services'

const OVERLAY_SLOT = 'shell.overlay'
const OVERLAY_ID = 'dsh-claude-style.blank-header'
const ACTION_SLOT = 'dsh-claude-style.blank-header.action'
const SESSION_PANEL_UTILITY_ID = 'session-panel'
const SESSION_PANEL_LOCALE = 'sessionPanel'

interface HeaderActionProps {
  useSessions: (select: (snapshot: HostSessionListSnapshot) => boolean) => boolean
  useMediaQuery: (query: string) => boolean
  renderSlot: (name: string, owner?: Record<string, unknown>) => React.ReactNode
}

interface PanelToggleFace {
  hooks?: {
    visibility?: HostSnapshotSource<unknown>
    dockable?: HostSnapshotSource<unknown>
    island?: HostSnapshotSource<unknown>
  }
  toggle?: (sessionId: string) => void
  watchIsland?: (sessionId: string) => () => void
}

/** Read the selected Session from the host's own selection source. */
function useSelectedSessionId(ctx: HostContext): string | null {
  const subscribe = React.useCallback((listener: () => void) => {
    const source = hostUiSession(ctx)?.current
    return typeof source?.subscribe === 'function' ? source.subscribe(listener) : () => {}
  }, [ctx])
  return React.useSyncExternalStore(subscribe, () => {
    const key = hostUiSession(ctx)?.current?.value?.key
    return typeof key === 'string' && key !== '' ? key : null
  })
}

/**
 * The host's own Session panel switch, rendered outside the utility slot the
 * Chat View omits on an empty Session. Its business face is the registration's
 * inject face, the same face the utility seat would hand the component.
 */
function HostSessionPanelToggle({ entry, sessionId, t, useMediaQuery }: {
  entry: HostSlotRegistration
  sessionId: string
  t: HostText
  useMediaQuery: (query: string) => boolean
}): React.ReactNode {
  const face = entry.inject?.(sessionId) as PanelToggleFace | undefined
  const hooks = face?.hooks
  if (face === undefined || entry.component === undefined || hooks === undefined
    || hooks.visibility === undefined || hooks.dockable === undefined || hooks.island === undefined
    || typeof face.toggle !== 'function') return null
  const useSnapshot = (source: HostSnapshotSource<unknown>) =>
    (select: (value: unknown) => unknown) =>
      React.useSyncExternalStore(source.subscribe, () => select(source.getSnapshot()))
  return React.createElement(entry.component as React.ComponentType<Record<string, unknown>>, {
    sessionId,
    t,
    useMediaQuery,
    renderSlot: () => null,
    useVisibility: useSnapshot(hooks.visibility),
    useDockable: useSnapshot(hooks.dockable),
    useIsland: useSnapshot(hooks.island),
    watchIsland: face.watchIsland,
    toggle: face.toggle,
  })
}

function createBlankHeaderActions(ctx: HostContext, slots: () => HostSlotsService | null): React.ComponentType<HeaderActionProps> {
  function sessionPanelEntry(): HostSlotRegistration | null {
    const registry = slots()
    if (registry === null) return null
    for (const entry of registry.entriesOfSlot('conversation.session.header.utilities')) {
      if (entry.options.id === SESSION_PANEL_UTILITY_ID) return entry
    }
    return null
  }

  return function BlankHeaderActions(props: HeaderActionProps): React.ReactNode {
    const sessionId = useSelectedSessionId(ctx)
    const blank = props.useSessions(snapshot => sessionId !== null && snapshot.byId[sessionId]?.blank === true)
    if (sessionId === null || !blank) return null
    const entry = sessionPanelEntry()
    const locale = hostLocale(ctx)
    const t = locale?.bind(SESSION_PANEL_LOCALE) ?? ((key: string) => key)
    return React.createElement('div', {
      className: 'dsh-claude-blank-header',
      'data-dsh-claude-blank-header': '',
    },
    entry === null || typeof props.useMediaQuery !== 'function'
      ? null
      : React.createElement(HostSessionPanelToggle, { key: sessionId, entry, sessionId, t, useMediaQuery: props.useMediaQuery }),
    typeof props.renderSlot === 'function' ? props.renderSlot(ACTION_SLOT, {}) : null)
  }
}

export function install(ctx: HostContext): () => void {
  let registry: HostSlotsService | null = null
  const BlankHeaderActions = createBlankHeaderActions(ctx, () => registry)
  const fiber: HostFiber | null = withSlots(ctx, (slots, scope) => {
    registry = slots
    scope.effect(
      () => slots.inject(OVERLAY_SLOT, () => slots.register({
        name: OVERLAY_SLOT,
        id: OVERLAY_ID,
        order: 5,
        children: { [ACTION_SLOT]: { kind: 'list', scope: 'root' } },
      }, BlankHeaderActions)),
      'dsh-claude-style: blank header actions',
    )
  })
  return () => {
    if (fiber !== null) fiber.dispose()
    registry = null
  }
}
