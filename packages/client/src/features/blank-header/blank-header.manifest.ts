import type { FeatureManifest } from '../../core/feature'

export default {
  id: 'blankHeader',
  order: 268,
  ungated: '空白新会话的页头开关跟随宿主页头，不设独立开关（D76）',
  contracts: ['header.element', 'shell.phase'],
  stylesheets: [{ file: 'blank-header.css', rank: 76 }],
  cases: [],
} satisfies FeatureManifest
