import { buildElement } from '@dsh-claude-style/engine/dom'
import { platformBilledProvider, readAccountBalance } from '../../shared/account-balance'
import { copy } from './copy'
import type { AccountBalance } from '../../shared/account-balance'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { FeatureUi } from '../../core/feature'
import type manifest from './mascot.manifest'

/** The figure a row prints while its amount is unknown: the balance's own dash. */
const DASH = '—'

/** How long the pointer rests on the mascot before the bubble opens. */
const HOVER_DELAY_MS = 250

/**
 * The pixel bubble over the mascot: the account balance.
 *
 * The balance is the host's account read, gifted wallets included
 * (shared/account-balance.ts); a reader with no signed-in account gets no
 * balance row, and neither does one whose route is billed by another provider:
 * that money never moves the platform's wallet. With no row there is no bubble.
 * It opens only for a resting mouse or pen; a press on the mascot closes it,
 * since the press plays a reaction there.
 *
 * @returns `{ element, enter, leave, dispose }`: `element` is put inside the
 *     mascot's pointer window, the rest are the player's pointer hooks.
 */
export function createMascotBubble(ctx: HostContext, ui: FeatureUi<typeof manifest>) {
  const root = buildElement('span', 'dsh-claude-mascot-bubble')
  let timer: ReturnType<typeof setTimeout> | null = null
  let open = false
  let balance: AccountBalance | null = null

  /** One row: its label, then one figure per amount. */
  function row(label: string, figures: string[]) {
    const line = buildElement('span', 'dsh-claude-mascot-bubble-row')
    line.appendChild(buildElement('span', 'dsh-claude-mascot-bubble-label', label))
    for (const figure of figures) line.appendChild(buildElement('span', 'dsh-claude-mascot-bubble-figure', figure))
    return line
  }

  /**
   * The balance row's figures: one per currency, a dash for a miss, none
   * without an account. Each is the platform's figure in four decimal places.
   */
  function balanceFigures(): string[] {
    if (balance === null || balance.status === 'none') return []
    if (balance.status === 'failed') return [DASH]
    return balance.totals.map(total => `${total.currency === 'USD' ? '$' : '¥'}${(total.micro / 1_000_000).toFixed(4)}`)
  }

  /** Write the rows the bubble owes now; it shows only while it has one. */
  function render() {
    if (!open) return
    // The platform's wallet stands only while the route in force is the
    // platform's: a provider that settles its own bill leaves this figure with
    // nothing to do with the conversation (features/model/model-picker.ts names it).
    const provider = ui.model?.provider?.() ?? null
    const balances = platformBilledProvider(provider) ? balanceFigures() : []
    const rows: HTMLElement[] = []
    if (balances.length > 0) rows.push(row(copy('mascotBalanceLabel'), balances))
    const same = rows.length === root.children.length &&
      rows.every((line, i) => line.isEqualNode(root.children[i]))
    if (!same) root.replaceChildren(...rows)
    if (rows.length > 0) root.setAttribute('data-open', '')
    else root.removeAttribute('data-open')
  }

  function show() {
    timer = null
    open = true
    render()
    void readAccountBalance(ctx).then(answer => {
      balance = answer
      render()
    })
  }

  function enter(event: PointerEvent) {
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
    if (open || timer !== null) return
    timer = setTimeout(show, HOVER_DELAY_MS)
  }

  function leave() {
    if (timer !== null) clearTimeout(timer)
    timer = null
    open = false
    root.removeAttribute('data-open')
  }

  return {
    element: root,
    enter,
    leave,
    dispose() {
      leave()
      root.remove()
    },
  }
}
