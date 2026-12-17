/**
 * Trailing summary readings rendered into the host panel's
 * `conversation.session.panel.section.actions` slot while a skin section is
 * folded, whichever control folded it (D118). When the skin yields section
 * folding back to the host, every reading renders nothing.
 */
import * as React from 'react'
import { QUIET_ATTR } from '../../constants'
import { copy } from './copy'
import { sharePercent, useOverview } from './context-section'
import { usePanelReading } from './session-panel-data'
import { Skeleton, panelEntry } from './panel-rows'
import { useSectionFoldActive, useSectionFolded } from './section-fold'

const h = React.createElement

function Reading({ children }: { children: React.ReactNode }) {
  return h('span', { className: 'dsh-claude-panel-section-reading', [QUIET_ATTR]: '' }, children)
}

export const ContextReading = panelEntry(function ContextReadingBody({ sessionId }) {
  const active = useSectionFoldActive()
  const folded = useSectionFolded('claude-style-context')
  const { context, answered, failed, overview } = useOverview(sessionId, active && folded)
  if (!active) return null
  if (overview === null && failed && !answered) return null
  if (overview === null && context !== null) return null
  if (overview === null) return h(Reading, null, h(Skeleton, { width: '48px' }))
  const share = `${Math.min(100, overview.used / overview.window * 100)}%`
  return h(Reading, null,
    h('span', null, `${sharePercent(overview.used, overview.window)}%`),
    h('span', { className: 'dsh-claude-panel-context-mini', 'aria-hidden': true },
      h('span', { style: { width: share } })))
})

export const OutputsReading = panelEntry(function OutputsReadingBody({ sessionId }) {
  const active = useSectionFoldActive()
  const { value } = usePanelReading(sessionId)
  if (!active || value === null || value.outputs.length === 0) return null
  return h(Reading, null, copy('sectionItems', { count: value.outputs.length }))
})
