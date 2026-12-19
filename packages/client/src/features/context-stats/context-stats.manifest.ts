import { CONVERSATION_COMPOSER_REQUIRES, FOOTER_TOKEN_DIGITS, FOOTER_TOKEN_UNITS } from '../../constants'
import type { FeatureManifest } from '../../core/feature'

export default {
  id: 'contextStats',
  order: 70,
  load: 'deferred',
  contracts: ['chat.call', 'chat.call-attribute', 'chat.call-tool', 'chat.call-tool-attribute', 'chat.current-subcall', 'chat.program-call', 'chat.streaming', 'composer.card', 'composer.dialog-trigger', 'composer.dock', 'composer.meter-fill', 'composer.stat', 'composer.trailing', 'shell.dark-theme'],
  // The ring of the same directory draws the row's reading, and the panel this
  // feature owns hangs from it (features/context-stats/meter-ring.ts).
  reads: ['meterRing', 'model'],
  ungated: '上下文弹层统计与会话面板实时读数在对话期间常驻运行',
  stylesheets: [
    { file: 'inline-bar.css', rank: 104, gate: true },
    { file: 'footer-layout.css', rank: 106, gate: true },
    { file: 'stats-bar-settings.css', rank: 318 },
    { file: 'context-ramp-settings.css', rank: 324 },
  ],
  settingsRows: [{
    tab: 'statistics',
    rank: 46,
    pref: 'contextDisplay',
    title: 'contextDisplayTitle',
    control: 'context-display',
    requires: CONVERSATION_COMPOSER_REQUIRES,
  }, {
    tab: 'statistics',
    rank: 48,
    pref: 'statsPosition',
    title: 'statsPositionTitle',
    desc: 'statsPositionDesc',
    asideControl: 'stats-bar-toggle',
    control: 'stats-bar-picker',
    requires: CONVERSATION_COMPOSER_REQUIRES,
  }, {
    // Independent of whether the composer restyle or statistics bar is on: the
    // token unit choice reaches the session panel, context popover and composer
    // bar alike (D118).
    tab: 'usage',
    rank: 55,
    pref: 'statsFooterTokenFormat',
    title: 'statsFooterTokenFormatTitle',
    choiceLabels: {
      [FOOTER_TOKEN_DIGITS]: 'statsFooterTokenDigitsSample',
      [FOOTER_TOKEN_UNITS]: 'statsFooterTokenUnitsSample',
    },
  }],
  cases: ['context-stats', 'stats-compact', 'stats-inline'],
  scenarios: ['statsPosition', 'statsOverlay', 'statsFooter'],
} satisfies FeatureManifest
