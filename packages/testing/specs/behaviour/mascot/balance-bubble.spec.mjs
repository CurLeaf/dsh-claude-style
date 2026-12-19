/**
 * Resting the mouse on the mascot opens a pixel bubble showing the account
 * balance, gifted wallets included. A press on the mascot closes it, and with
 * nothing to show there is no bubble.
 *
 * @capability mascot
 * @features mascot, model
 * @risk Hovering the mascot shows nothing, hides the platform balance for a
 *     platform-billed route, or leaves an empty bubble over the composer for a
 *     reader with no account.
 */
import { CONVERSATION_PARTS } from '@dsh-claude-style/engine/parts-table'
import { spec, host } from '../../fixtures/behaviour.mjs'
import { seatStatsSession } from '../../fixtures/stats-session.mjs'

/** The class stem the part walk marks as the composer's stack, which the crab stands on. */
const STACK_PART = Object.keys(CONVERSATION_PARTS).find((stem) => CONVERSATION_PARTS[stem] === 'composer-stack')

/** The settled session the composer needs so the mascot has a seat. */
const STATS = { turns: 2, steps: 20, llmMs: 0, toolMs: 0, ttftMs: 0, ttftSteps: 0, decodeMs: 10000, decodeTokens: 1000 }
const USAGE = { uncachedInputTokens: 1000, cacheReadTokens: 9000, cacheWriteTokens: 0, outputTokens: 100 }

/** The crab on a seated conversation. */
async function crabOnConversation(t) {
  await t.prefs({ motion: 'reduced', mascot: 'crab', mascotScope: 'all' })
  await seatStatsSession(t, STATS, USAGE)
  // The seated session column takes the composer seat and its stack, with
  // room above for the crab and its bubble inside the scroller.
  await t.page.evaluate(([session, scroller, seat, stackClass]) => {
    const column = document.querySelector(`[${session}="smoke-stats"]`)
    column.parentElement.setAttribute(scroller, '')
    column.parentElement.style.paddingTop = '160px'
    const seatBox = document.createElement('div')
    seatBox.setAttribute(seat, '')
    const stack = document.createElement('div')
    stack.className = stackClass
    stack.textContent = 'input'
    seatBox.append(stack)
    column.append(seatBox)
  }, [host('conversation.session-attribute'), host.attribute('chat.scroller'), host.attribute('composer.seat'), `_${STACK_PART}_x_1`])
  await t.page.waitForSelector(t.surface('mascot.crab-hit'), { timeout: 5000 })
}

/** The bubble's lines as the reader sees them: its text and figures' colour. */
function readBubble(t) {
  return t.page.evaluate(([bubble, open, row, figure]) => {
    const element = document.querySelector(bubble)
    if (element === null) return null
    return {
      open: element.hasAttribute(open),
      rows: [...element.querySelectorAll(row)].map((line) => ({
        text: line.innerText.replace(/\s+/g, ' ').trim(),
        colour: getComputedStyle(line.querySelector(figure)).color,
      })),
      font: getComputedStyle(element).fontFamily,
    }
  }, [t.surface('mascot.bubble'), t.surface.attribute('mascot.bubble-open'), t.surface('mascot.bubble-row'),
    t.surface('mascot.bubble-figure')])
}

/** Rest the mouse on the crab, past the bubble's delay. */
async function restOnCrab(t) {
  await t.page.hover(t.surface('mascot.crab-hit'))
  await t.page.waitForTimeout(500)
}

export default spec({ page: 'stats-inline' }, ({ test }) => {
  test('resting on the crab shows the account balance with its gifted wallet', async (t) => {
    await crabOnConversation(t)
    // The platform's own long decimals, and a gifted wallet beside the topped-up one.
    await t.page.evaluate(() => {
      window.__balanceFixture = { ok: true, value: { status: 'ready', value: [{ currency: 'CNY', balance: '1.6062994000000000' }], bonusWallets: [{ currency: 'CNY', balance: '10.00' }] } }
    })
    await restOnCrab(t)
    const bubble = await readBubble(t)
    t.expectThat.equal(bubble?.open, true, 'the bubble opens')
    t.expectThat.equal(bubble?.rows.length, 1, 'the bubble carries the balance row alone')
    t.expectThat.equal(bubble?.rows[0].text.endsWith('¥11.6063'), true,
      `the balance counts the gifted wallet in and prints four decimals (${bubble?.rows[0].text})`)
    t.expectThat.equal(bubble?.font.startsWith('"Claude Style Pixel"'), true, `the bubble is set in the pixel face (${bubble?.font})`)

    await t.page.mouse.down()
    t.expectThat.equal((await readBubble(t)).open, false, 'a press on the crab closes the bubble')
    await t.page.mouse.up()
  })

  test('an external provider hides the platform balance, and either platform route restores it', async (t) => {
    await crabOnConversation(t)
    await t.page.evaluate(async () => {
      window.__balanceFixture = { ok: true, value: { status: 'ready', value: [{ currency: 'CNY', balance: '10.00' }], bonusWallets: [] } }
      await window.__dshSmokeHost.modelDirectories.directoryFor('smoke-stats').select({ provider: 'gateway', model: 'smoke-model' })
    })
    await restOnCrab(t)
    t.expectThat.equal((await readBubble(t))?.open ?? false, false, 'an external route shows no bubble')

    for (const provider of ['deepseek-official', 'deepseek-account']) {
      await t.page.evaluate(async (provider) => {
        await window.__dshSmokeHost.modelDirectories.directoryFor('smoke-stats').select({ provider, model: 'smoke-model' })
      }, provider)
      await t.page.mouse.move(1, 1)
      await restOnCrab(t)
      const bubble = await readBubble(t)
      t.expectThat.equal(bubble?.open, true, `${provider} restores the platform balance`)
      t.expectThat.equal(bubble?.rows[0].text.endsWith('¥10.0000'), true, `${provider} shows the platform balance (${bubble?.rows[0].text})`)
    }
  })

  test('with no account there is nothing to show and no bubble', async (t) => {
    await crabOnConversation(t)
    await t.page.evaluate(() => { window.__balanceFixture = { ok: true, value: null } })
    await restOnCrab(t)
    t.expectThat.equal((await readBubble(t))?.open ?? false, false, 'no bubble opens')
  })
})
