/**
 * The session overview inside the host's session panel (D118).
 *
 * The host owns the panel — where it docks, when it opens, its toggle and its
 * order — and the skin hands it two sections, their folded summary readings,
 * two Environment rows, and the remembered section-fold states. Data comes from
 * the host half's route (packages/host/src/session-panel.ts); this module holds
 * the slot registrations and the page mark the header follows while the panel
 * shows.
 */
import { SESSION_PANEL_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { observeMatches } from '@dsh-claude-style/engine/bus'
import { registerSlotEntries } from '@dsh-claude-style/engine/host'
import type { HostContext, SlotEntry } from '@dsh-claude-style/engine/host'
import { setAttributeIfChanged } from '@dsh-claude-style/engine/dom'
import { GIT_PANEL_ATTR, SESSION_PANEL_ATTR } from '../../constants'
import { copy } from './copy'
import type { CopyKey } from './copy'
import { clearPanelContext, setPanelContext } from './session-panel-host'
import { ContextSection } from './context-section'
import { OutputsSection } from './outputs-section'
import { ComputerRow, PresetRow } from './environment-rows'
import { ContextReading, OutputsReading } from './section-readings'
import { installSectionFold } from './section-fold'
import { installComposerClearance } from './composer-clearance'

/** The panel's section list, trailing section readings and Environment section's rows. */
const SECTION_SLOT = 'conversation.session.panel.section'
const SECTION_ACTIONS_SLOT = 'conversation.session.panel.section.actions'
const ENVIRONMENT_ROW_SLOT = 'conversation.session.panel.environment.row'
/** The third-party Git panel (dsh-git-panel) in the same aside layer; the skin reserves the end gutter for it. */
const GIT_PANEL_SELECTOR = '[data-chat-aside] [data-git-panel-aside]'

/**
 * One section. The id is also the key the host stores the reader's section
 * order under, so it never changes once shipped (D118).
 */
function section(id: string, order: number, title: CopyKey, component: unknown): SlotEntry {
  return { options: { name: SECTION_SLOT, id, order, label() { return copy(title) } }, component }
}

/** One section's trailing summary reading, shown while that section is folded (D118). */
function reading(key: string, component: unknown): SlotEntry {
  return { options: { name: SECTION_ACTIONS_SLOT, key }, component }
}

/**
 * The entries in the panel's order: Environment is the host's (0) and change
 * requests the first of its own after it (100); the skin's sections stand
 * between them. In Environment the host's working folder row is `order: 0` and
 * its forge rows — the checkout, local changes and the connection — run from 20
 * to 40, so the machine comes before them all and the preset closes the section.
 */
const ENTRIES: readonly SlotEntry[] = [
  section('claude-style-context', 10, 'context', ContextSection),
  section('claude-style-outputs', 40, 'outputs', OutputsSection),
  reading('claude-style-context', ContextReading),
  reading('claude-style-outputs', OutputsReading),
  { options: { name: ENVIRONMENT_ROW_SLOT, id: 'claude-style-computer', order: -10 }, component: ComputerRow },
  { options: { name: ENVIRONMENT_ROW_SLOT, id: 'claude-style-preset', order: 50 }, component: PresetRow },
]

export function install(ctx: HostContext) {
  setPanelContext(ctx)
  const fiber = registerSlotEntries(ctx, ENTRIES, 'dsh-claude-style: session panel sections')
  const stopFold = installSectionFold()
  const stopClearance = installComposerClearance()
  // The panel element stands only while the panel shows: the body carries that
  // as the skin's own mark, so the header's preset label and its work chips step
  // aside with one attribute (D118).
  function markShown() {
    if (panels.all().length > 0) setAttributeIfChanged(document.body, SESSION_PANEL_ATTR, '')
    else document.body.removeAttribute(SESSION_PANEL_ATTR)
    if (gitPanels.all().length > 0) setAttributeIfChanged(document.body, GIT_PANEL_ATTR, '')
    else document.body.removeAttribute(GIT_PANEL_ATTR)
  }
  const panels = observeMatches<HTMLElement>(SESSION_PANEL_SELECTOR, markShown)
  const gitPanels = observeMatches<HTMLElement>(GIT_PANEL_SELECTOR, markShown)
  markShown()
  return () => {
    stopFold()
    stopClearance()
    panels.release()
    gitPanels.release()
    document.body.removeAttribute(SESSION_PANEL_ATTR)
    document.body.removeAttribute(GIT_PANEL_ATTR)
    clearPanelContext(ctx)
    if (fiber !== null && fiber !== undefined && typeof fiber.dispose === 'function') fiber.dispose()
  }
}
