import { conversationSessionId, findConversationSession, observeSession } from '@dsh-claude-style/engine/host'
import { subscribeMutations } from '@dsh-claude-style/engine/bus'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import type { RepositionReason } from '@dsh-claude-style/engine/scheduler'
import { sessionProjectionFaces } from '../../shared/session-projections'
import { hostChatSeat } from '../../core/i18n'
import { readPrefs, subscribePrefs } from '../../core/prefs'
import { peerPresent } from '../../shared/peer-plugin'
import { CONTEXT_DISPLAY_PIE, STATS_POSITION_OFF } from '../../constants'
import { createContextStatsBinding } from './stats-binding'
import { createInlineStats } from './inline-stats'
import { createStatsBlock } from './stats-block'
import { createStatsCount } from './stats-count'
import { createStreamEstimate } from './stream-estimate'
import { fallbackPieRest, paintContextPie, readPieRest, releaseContextPie } from './context-meter-pie'
import { CONTEXT_STATS_ATTR, CONTEXT_PANEL_ATTR, clearStrayContextNodes, contextMeters, contextPanel, findContextMeter, markContextMeter, meterOccupancy, releaseCardWatch, releaseDialogWatch } from './stats-panel'
import { contextRampKey, isContextDarkTheme, writeContextRamp } from './context-ramp'
import type { HostContext, HostText } from '@dsh-claude-style/engine/host'
import type { HostContextPressureProjection, HostSessionStatsProjection, HostSnapshotSource, HostTokenUsageProjection } from '@dsh-claude-style/contracts/services'
import type { StatsReading } from './stats-count'
import type { PieRest } from './context-meter-pie'
import type { SessionFigures } from '../../shared/session-projections'

/** The ring the composer row carries, as the statistics read it (meter-ring.ts). */
export interface MeterRingFace {
  root(): HTMLElement | null
  roots(): HTMLElement[]
  setReading(percent: number | null): void
}

/**
 * The occupancy a context-pressure projection carries, as the host's meter
 * reads it, or null while it names no window.
 */
function pressureOccupancy(pressure: HostContextPressureProjection | null) {
  const used = pressure?.projectedTokens ?? pressure?.pressureTokens
  const window = pressure?.contextWindow
  if (used === undefined || window === undefined || window <= 0) return null
  return Math.min(100, Math.round(used / window * 100))
}

/**
 * Read the session's usage projections and show them in the meter popover or
 * under the card, never by opening host dialogs. The stream estimate covers text
 * not yet settled; stats-format mirrors host wording.
 */
export function createSessionStats(ctx: HostContext, ring: () => MeterRingFace | null, schedulePass: () => void = () => {}) {
  /** The projections the reading follows: the figures, the route the estimate binds to, and the meter's share. */
  const STATS_KEYS = ['sessionStats', 'tokenUsage', 'modelSelection', 'contextPressure']

  /** Hold across a session switch, then drop stale figures if no reading arrives. */
  const SWITCH_HOLD_MS = 800

  let watch: { sessionId: string, faces: Record<string, HostSnapshotSource<unknown>>, off: (() => void)[] } | null = null

  function shownSessionId() {
    const id = conversationSessionId(findConversationSession())
    return id === null ? '' : id
  }

  /** The host's key-addressed read faces for one session, when reachable. */
  function statsFaces(sessionId: string) {
    return sessionProjectionFaces(ctx, sessionId, STATS_KEYS)
  }

  /** The estimate of the text streaming now, riding on the settled written-back total. */
  const estimate = createStreamEstimate(scheduleNumbers)
  estimate.watch()

  /** The session's route from the host's model-selection projection. */
  interface ModelSelection {
    next?: { model?: string }
    lastUsed?: { model?: string }
  }

  /** The host's `chat` namespace translate seat, or null when it is absent (core/i18n). */
  function chatText(): HostText | null {
    return hostChatSeat(ctx)
  }

  /** One projection's current whole value, with no stream estimate added. */
  function faceValue<Value>(key: string): Value | undefined {
    const face = watch === null ? undefined : watch.faces[key]
    if (typeof face?.getSnapshot !== 'function') return undefined
    return face.getSnapshot() as Value | undefined
  }

  /** The whole reading, with the stream's estimate on the usage. */
  function readReading(): StatsReading {
    const stats = faceValue<HostSessionStatsProjection>('sessionStats') ?? null
    const raw = faceValue<HostTokenUsageProjection>('tokenUsage') ?? null
    // The route the estimate's own multiplier is bound to: the model the last
    // settlement was billed at, or the one the picker holds before the first.
    const selection = faceValue<ModelSelection>('modelSelection')
    const model = selection?.lastUsed?.model ?? selection?.next?.model ?? null
    let usage: HostTokenUsageProjection | null = raw
    let grown = 0
    if (raw !== null) {
      estimate.settle(raw.outputTokens, model)
      grown = estimate.tokens(model)
      if (grown > 0) usage = { ...raw, outputTokens: Math.round(raw.outputTokens + grown) }
    }
    return { stats, usage }
  }

  /** One reading per pass, so the block and the line read the same frame the same way. */
  let readingMemo: StatsReading | null = null
  function reading(): StatsReading {
    readingMemo ??= readReading()
    return readingMemo
  }

  /**
   * The last reading as the two faces publish it: the figures with the streaming
   * answer's estimate in them, kept for the other face to read between writes
   * (shared/session-projections.ts).
   */
  let liveFigures: SessionFigures | null = null

  /** The figures another face prints, or null while this session's reading has no owner. */
  function figures(): SessionFigures | null {
    return liveFigures !== null && liveFigures.sessionId !== '' ? liveFigures : null
  }

  /**
   * The reading the other face draws, counted to each new one the way the line
   * counts (stats-count.ts): both faces take the same readings, so both travel
   * between them instead of one landing while the other glides.
   */
  const figuresCount = createStatsCount((counting) => {
    liveFigures = { sessionId: watch?.sessionId ?? '', stats: counting.stats, usage: counting.usage }
    for (const listener of figureListeners) listener()
  })

  const block = createStatsBlock(reading, chatText)
  const inline = createInlineStats(reading, chatText)
  const binding = createContextStatsBinding(() => ring()?.root() ?? null)
  /**
   * A session switch is one broadcast (D91): what the old transcript's meter,
   * line and panel carried is released in the batch the switch is heard in,
   * rather than at the next binding pass.
   */
  const stopSessionWatch = observeSession(() => { binding.onSessionSwitch() })

  /**
   * A preference the figures read arrives through the settings form, not through
   * a projection: the line's fitted shape is stale the moment it lands, so the
   * stale shape is dropped and the next frame writes the figures again. Without
   * this the switch only reached the footer at the next projection or scroll.
   */
  const offPrefs = subscribePrefs(() => {
    inline.invalidate()
    scheduleNumbers()
  })

  /** The unoccupied plate colour read during the pass's read phase (D40). */
  let pieRest: PieRest | null = null
  let pieRestDark: boolean | null = null
  let lastMeterRamp: { meter: HTMLElement, key: string | null, graphicRgb: string | null } | null = null

  /**
   * The occupancy a provider sample answered for the shown session, kept while
   * a failed attempt's zero sample stands in the projection (occupancyOf).
   */
  let sampledOccupancy: number | null = null

  /** Stop following the projections (a different session, or the teardown). */
  function releaseWatch() {
    if (watch !== null) {
      for (let i = 0; i < watch.off.length; i++) watch.off[i]()
      watch = null
    }
    // The estimate belongs to the session it was read from; the next counts its
    // own text from a fresh baseline (stream-estimate.ts).
    estimate.reset()
    // So does the occupancy the last real sample answered.
    sampledOccupancy = null
    readingMemo = null
    // And the figures published for the other face: the next session's numbers
    // are written as they come rather than counted from this session's
    // (shared/session-projections.ts).
    liveFigures = null
    figuresCount.reset()
    // The skeleton holds the panel's place, not the session's (stats-block.ts);
    // the line keeps the numbers it shows, which the next session counts on from.
    block.stopSkeleton()
  }

  /**
   * The occupancy the meter shows: the projection's own reading, unless its
   * newest usage sample is a failed attempt's zero. A failed attempt reports
   * `{ inputTokens: 0 }`, the projection's last-wins sample slot takes it, and
   * `projectedTokens` is re-anchored to that zero, so a meter that read a fifth
   * of the window would read 0 % until the next request reports usage. The last
   * sample a provider did report stands while that placeholder does, and a
   * session that never had one leaves the reading to the host's own text.
   */
  function occupancyOf(pressure: HostContextPressureProjection | null) {
    if (pressure?.pressureTokens === 0) return sampledOccupancy
    const occupancy = pressureOccupancy(pressure)
    if (occupancy !== null) sampledOccupancy = occupancy
    return occupancy
  }

  /**
   * Write the numbers onto whichever surface the position names. The host's panel
   * carries the rows in BOTH positions: with the numbers on a line of their own,
   * that line opens the panel (stats-binding.ts), so both show one session.
   */
  let cancelNumbers: (() => void) | null = null
  let numbersStopped = false
  const numbersFrame = {
    write() {
      cancelNumbers = null
      renderNumbers()
    },
  }
  /** Projection callbacks share one write in the next frame. */
  function scheduleNumbers() {
    if (numbersStopped || cancelNumbers !== null) return
    cancelNumbers = requestFrame(numbersFrame)
  }

  function renderNumbers() {
    if (cancelNumbers !== null) cancelNumbers()
    cancelNumbers = null
    readingMemo = null
    if (readPrefs().statsPosition === STATS_POSITION_OFF) inline.clear()
    else inline.render()
    block.render()
    for (const listener of figureListeners) listener()
    // The two surfaces read the figures only where they stand — the popover
    // closed reads nothing at all — so the reading the session panel prints is
    // taken here, on every frame that moves it, and counts to the same place the
    // line's figures count to (D118).
    figuresCount.to(reading())
  }

  /**
   * Who reads these figures outside the two surfaces: the mascot's bubble and the
   * details rail, each told whenever they are rewritten.
   */
  const figureListeners = new Set<() => void>()

  /** Hear one more reader of the figures; the returned function stops it. */
  function listenFigures(listener: () => void) {
    figureListeners.add(listener)
    return () => { figureListeners.delete(listener) }
  }

  /**
   * A projection frame landed: both surfaces are the skin's own nodes, so they
   * are rewritten here rather than through a pass.
   */
  function onStatsFrame() {
    scheduleNumbers()
  }

  /**
   * Follow the shown conversation's projections, one subscription per session: a
   * switch releases the old faces and binds the new ones.
   */
  function syncWatch() {
    const sessionId = shownSessionId()
    if (watch !== null && watch.sessionId === sessionId) return
    // The line keeps its place for a moment instead of folding and unfolding the
    // composer's bottom line while the host re-renders the row beside it.
    if (watch !== null) inline.hold(SWITCH_HOLD_MS)
    releaseWatch()
    block.resetContent()
    if (sessionId === '') return
    const faces = statsFaces(sessionId)
    if (faces === null) return
    const off: (() => void)[] = []
    for (let i = 0; i < STATS_KEYS.length; i++) {
      const face = faces[STATS_KEYS[i]]
      if (typeof face?.subscribe === 'function') off.push(face.subscribe(onStatsFrame))
    }
    watch = { sessionId, faces, off }
  }

  /**
   * The meter's own text is the reading on a host that serves no context-pressure
   * projection. It changes inside the conversation scroller, whose mutation
   * batches are content-only and skip this feature's sync (the ring would keep
   * the last reading a full pass took): the text change asks for a full pass of
   * its own. The watch follows the meter the last full pass resolved; a meter
   * the host replaces is re-watched by the next full pass.
   */
  let meterTextWatched: HTMLElement | null = null
  let meterTextStop: (() => void) | null = null
  function watchMeterText(meter: HTMLElement | null) {
    if (meter === meterTextWatched) return
    if (meterTextStop !== null) meterTextStop()
    meterTextWatched = meter
    meterTextStop = meter === null ? null : subscribeMutations(meter, { subtree: true, childList: true, characterData: true }, () => schedulePass())
  }

  /**
   * A pass over the session's numbers: follow the shown conversation's
   * projections, paint the meter's own reading, keep the named surface current.
   */
  function syncNumbers() {
    syncWatch()
    // Every composer card draws its own meter: a sub-agent's docked conversation
    // stands beside the main one, and each card's meter opens its own panel.
    const meters = contextMeters()
    const meter = meters[0] ?? null
    watchMeterText(meter)
    for (let i = 0; i < meters.length; i += 1) markContextMeter(meters[i])
    // Every ring the skin drew is a face of its own: its press reaches its own
    // card's trigger, and the panel it opens hangs from it (stats-binding.ts).
    const skinRing = ring()
    const ringRoot = skinRing === null ? null : skinRing.root()
    const rings = skinRing === null ? [] : skinRing.roots()
    for (let i = 0; i < rings.length; i += 1) binding.bindMeter(rings[i], true)
    // A card with no ring yet keeps its own meter, which drives that card's own
    // panel: the meter wherever the host keeps it.
    for (let i = 0; i < meters.length; i += 1) binding.bindMeter(meters[i], false)
    // The ring reads the context-pressure projection itself; the host's meter
    // stops painting, so its text falls back to a host serving no projection.
    const occupancy = occupancyOf(faceValue<HostContextPressureProjection>('contextPressure') ?? null)
      ?? (meter === null ? null : meterOccupancy(meter))
    if (skinRing !== null && ringRoot !== null) skinRing.setReading(occupancy)
    else if (meter !== null) {
      const prefs = readPrefs()
      const dark = isContextDarkTheme()
      const rampKey = contextRampKey(occupancy, prefs.contextRampMode, prefs.contextRamp, dark)
      let graphicRgb: string | null
      if (lastMeterRamp !== null && lastMeterRamp.meter === meter && lastMeterRamp.key === rampKey) {
        graphicRgb = lastMeterRamp.graphicRgb
      } else {
        graphicRgb = writeContextRamp(meter, occupancy, prefs.contextRampMode, prefs.contextRamp, dark)
        lastMeterRamp = { meter, key: rampKey, graphicRgb }
      }
      if (prefs.contextDisplay !== CONTEXT_DISPLAY_PIE || peerPresent('dsh-chat-ux')) releaseContextPie(meter)
      else {
        const trigger = meter.querySelector('button')
        const measured = trigger instanceof HTMLElement && pieRest !== null && pieRest.trigger === trigger && pieRestDark === dark
          ? pieRest
          : null
        if (measured === null && trigger instanceof HTMLElement) schedulePass()
        paintContextPie(
          meter,
          occupancy,
          graphicRgb,
          measured ?? (trigger instanceof HTMLElement ? fallbackPieRest(trigger, dark) : null),
        )
      }
    }
    // The line of numbers is the panel's second trigger, bound on every pass in
    // either position, so switching back finds the same line driving the panel.
    const line = inline.root()
    if (line !== null) {
      binding.bindLine(line)
      binding.syncLine(line)
    }
    // The panel is both surfaces' popover, so its bindings — the stamp the
    // stylesheet reads and the alignment with the meter — are taken either way.
    const panel = contextPanel()
    if (panel !== null) binding.bindPanel(panel)
    renderNumbers()
  }

  clearStrayContextNodes()

  return {
    /**
     * The pass's read phase: take the pie's colours while the frame's styles are
     * settled anyway; a read after the pass's writes would settle them again (D40).
     */
    measure() {
      const meter = findContextMeter()
      // Only a meter that keeps its place, drawn as a pie, is read here: the
      // skin's ring reads its own plate colour (meter-ring.ts).
      const skinRing = ring()
      const active = skinRing?.root() == null && meter !== null && !peerPresent('dsh-chat-ux') && readPrefs().contextDisplay === CONTEXT_DISPLAY_PIE
      pieRest = active ? readPieRest(meter) : null
      pieRestDark = pieRest === null ? null : isContextDarkTheme()
    },
    /** One pass: keep the numbers current on whichever surface the position names. */
    sync() {
      syncNumbers()
    },
    /** Composer focus closes the panel the host's trigger opened. */
    close() {
      binding.close()
    },
    figures,
    /** Be told whenever the figures are written again; the return stops it. */
    onFigures: listenFigures,
    /**
     * The viewport moved under the panel: the host re-places it from its anchor,
     * so the skin's own reading is taken again in the same frame. A narrower
     * card is a new budget for the line (inline-stats.ts), and a scroll leaves
     * every width as it was.
     */
    reposition(reason: RepositionReason) {
      if (reason !== 'composer') {
        const panel = contextPanel()
        if (panel !== null) binding.align(panel)
      }
      if (reason !== 'scroll') inline.refit()
    },
    teardown() {
      numbersStopped = true
      pieRest = null
      pieRestDark = null
      lastMeterRamp = null
      if (cancelNumbers !== null) cancelNumbers()
      cancelNumbers = null
      if (meterTextStop !== null) meterTextStop()
      meterTextStop = null
      meterTextWatched = null
      releaseWatch()
      offPrefs()
      figureListeners.clear()
      // The structure bus behind the estimate's call rows goes with the rest.
      estimate.stop()
      releaseCardWatch()
      releaseDialogWatch()
      stopSessionWatch()
      binding.release()
      inline.clear()
      // A running count would write the block back after the nodes come off.
      block.stop()
      const meter = findContextMeter()
      if (meter !== null) {
        writeContextRamp(meter, null, 'default', '', false)
        // The host's ring comes back with the stylesheet the pie replaced.
        releaseContextPie(meter)
      }
      const blocks = document.querySelectorAll(`[${CONTEXT_STATS_ATTR}]`)
      for (let i = 0; i < blocks.length; i++) {
        blocks[i].remove()
      }
      const panels = document.querySelectorAll(`[${CONTEXT_PANEL_ATTR}]`)
      for (let i = 0; i < panels.length; i++) panels[i].removeAttribute(CONTEXT_PANEL_ATTR)
    }
  }
}
