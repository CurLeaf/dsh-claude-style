import {
  CONVERSATION_CONTENT_SELECTOR, CONVERSATION_HEADER_SELECTOR, CONVERSATION_HEADER_SLOT_SELECTOR,
  MENU_TRIGGER_SELECTOR, RIGHTBAR_COLUMN_SELECTOR, RIGHTBAR_HANDLE_SELECTOR, SESSION_PANEL_SELECTOR,
} from '@dsh-claude-style/contracts/dom'
import { subscribeMutations } from '@dsh-claude-style/engine/bus'
import { createStamp, setAttributeIfChanged } from '@dsh-claude-style/engine/dom'
import { cacheFirstMatch, conversationHeaderMore, conversationHeaderTitle, conversationHeaderTools, findMainConversationFrame } from '@dsh-claude-style/engine/host'
import { readPrefs } from '../../core/prefs'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { FeatureUi } from '../../core/feature'
import type manifest from './header-visibility.manifest'

const UTILITY_ATTR = 'data-dsh-header-utility-fade'

/** Fade the first painted branches beside the menu. Opacity on a shared
 * ancestor would also hide the fixed menu, and host slots can be display: contents (D43). */
function utilityPaintTargets(utilities: HTMLElement | null, menu: HTMLElement | null): Element[] {
  if (utilities === null) return []
  if (menu === null) return [utilities]
  const targets: Element[] = []
  function collect(container: Element) {
    for (const child of container.children) {
      if (child === menu) continue
      if (child.contains(menu) || getComputedStyle(child).display === 'contents') collect(child)
      else targets.push(child)
    }
  }
  collect(utilities)
  return targets
}

/** The conversation and right panel keep the header toolbar up, including when
 * its controls lift into the Windows caption (D43). */
export function install(_ctx: HostContext, ui: FeatureUi<typeof manifest>) {
  const stamp = createStamp<HTMLElement>('data-dsh-header-visibility')
  const menuStamp = createStamp<HTMLElement>('data-dsh-header-session-menu')
  const titleStamp = createStamp<HTMLElement>('data-dsh-header-session-title')
  const rightbar = cacheFirstMatch<HTMLElement>(RIGHTBAR_COLUMN_SELECTOR)
  const rightbarHandle = cacheFirstMatch<HTMLElement>(RIGHTBAR_HANDLE_SELECTOR)
  const schedule = () => ui.schedule?.()
  let reading: ReturnType<typeof readRegions> | null = null
  let watchedHeader: HTMLElement | null = null
  let stopMenuWatch: (() => void) | null = null
  let menuOpen = false
  let markedUtilities: Element[] = []
  /**
   * What the visibility writes are decided from: the kept regions, the header,
   * the preference and the menu state. A pass that changes none of them leaves
   * the toolbar alone: re-reading :hover there would let a DOM change under a
   * stationary pointer blink the toolbar while the pointer never left it.
   */
  interface VisibilityReading {
    header: HTMLElement | null
    hiddenOutside: boolean
    menuOpen: boolean
    content: HTMLElement | null
    sessionPanel: HTMLElement | null
    rightbar: HTMLElement | null
    rightbarHandle: HTMLElement | null
  }
  let applied: VisibilityReading | null = null

  function readRegions() {
    const frame = findMainConversationFrame()
    const slot = frame?.querySelector(`:scope > ${CONVERSATION_HEADER_SLOT_SELECTOR}`)
    const header = slot?.querySelector<HTMLElement>(CONVERSATION_HEADER_SELECTOR) ?? null
    if (frame === null || header === null) return null
    const content = frame.querySelector<HTMLElement>(CONVERSATION_CONTENT_SELECTOR)
    const sessionPanel = frame.querySelector<HTMLElement>(SESSION_PANEL_SELECTOR)
    const { utilities } = conversationHeaderTools(header)
    const menu = conversationHeaderMore(utilities)
    const title = menu === null ? null : conversationHeaderTitle(header)
    const utilityPaint = utilityPaintTargets(utilities, menu)
    const box = (element: Element | null | undefined) => element?.getBoundingClientRect() ?? null
    const rightbarElement = rightbar()
    const rightbarHandleElement = rightbarHandle()
    return {
      header, content, sessionPanel, menu, title, utilityPaint,
      rightbar: rightbarElement,
      rightbarHandle: rightbarHandleElement,
      headerBox: box(header),
      contentBox: box(content),
      sessionPanelBox: box(sessionPanel),
      rightbarBox: box(rightbarElement),
      rightbarHandleBox: box(rightbarHandleElement),
    }
  }

  function measure() {
    reading = readRegions()
  }

  /** The toolbar stays up over the conversation (including the host's session
   * panel inside it), its header controls, and the right panel with its resize
   * handle; the sidebar, bottom panel, blank caption drag strip and outside
   * the window fade it out (D43). */
  function keepsToolbar(target: EventTarget | null) {
    if (!(target instanceof Node) || reading === null) return false
    return reading.header.contains(target) || reading.content?.contains(target) === true
      || reading.sessionPanel?.contains(target) === true
      || reading.rightbar?.contains(target) === true || reading.rightbarHandle?.contains(target) === true
  }

  /**
   * Whether the point still lies over a region that keeps the toolbar up.
   * A hovered node removed under a stationary pointer has no relatedTarget,
   * and a portaled layer over the conversation is outside every kept node;
   * both would fade the toolbar while the pointer never left the column. The
   * boxes are read with the regions in the pass's read phase, so a pointer
   * move costs no layout here.
   */
  function overKeptArea(x: number, y: number) {
    if (reading === null) return false
    for (const box of [reading.headerBox, reading.contentBox, reading.sessionPanelBox, reading.rightbarBox, reading.rightbarHandleBox]) {
      if (box !== null && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return true
    }
    return false
  }

  /**
   * Whether the pointer still lies over a kept region after the batch that
   * produced its event. Used on crossings and lost pointers, where the kept
   * node may be one the host lifted out of its own box (the Windows caption's
   * fixed controls); the cached boxes cannot see that one.
   */
  function keptAtPoint(x: number, y: number) {
    if (reading === null) return false
    const regions = [reading.header, reading.content, reading.sessionPanel, reading.rightbar, reading.rightbarHandle]
    for (const element of document.elementsFromPoint(x, y)) {
      if (regions.some(region => region?.contains(element) === true)) return true
    }
    return false
  }

  /** Refresh the cached open state of header menus so pointer moves avoid DOM queries (D43). */
  function refreshMenuOpen(header: HTMLElement | null) {
    menuOpen = header?.querySelector(`${MENU_TRIGGER_SELECTOR}[aria-expanded="true"]`) != null
  }

  function hovered() {
    return reading?.header.matches(':hover') === true || reading?.content?.matches(':hover') === true
      || reading?.sessionPanel?.matches(':hover') === true
      || reading?.rightbar?.matches(':hover') === true || reading?.rightbarHandle?.matches(':hover') === true
  }

  function write(inside: boolean) {
    const shown = !readPrefs().hideToolbarOutsideConversation || inside || menuOpen
    stamp.mark(reading?.header ?? null, shown ? 'shown' : 'hidden')
  }

  /** Apply the pointer's current place, only when something that decides it changed. */
  function apply(header: HTMLElement | null) {
    refreshMenuOpen(header)
    const next: VisibilityReading = {
      header,
      hiddenOutside: readPrefs().hideToolbarOutsideConversation,
      menuOpen,
      content: reading?.content ?? null,
      sessionPanel: reading?.sessionPanel ?? null,
      rightbar: reading?.rightbar ?? null,
      rightbarHandle: reading?.rightbarHandle ?? null,
    }
    const previous = applied
    applied = next
    if (previous !== null && previous.header === next.header && previous.hiddenOutside === next.hiddenOutside
      && previous.menuOpen === next.menuOpen && previous.content === next.content
      && previous.sessionPanel === next.sessionPanel && previous.rightbar === next.rightbar
      && previous.rightbarHandle === next.rightbarHandle) return
    write(hovered())
  }

  function markUtilities(next: Element[]) {
    for (const element of markedUtilities) {
      if (!next.includes(element)) element.removeAttribute(UTILITY_ATTR)
    }
    for (const element of next) setAttributeIfChanged(element, UTILITY_ATTR, '')
    markedUtilities = next
  }

  function sync() {
    menuStamp.mark(reading?.menu ?? null, reading?.title == null ? '' : 'beside-title')
    titleStamp.mark(reading?.title ?? null)
    markUtilities(reading?.utilityPaint ?? [])
    const header = reading?.header ?? null
    if (watchedHeader !== header) {
      stopMenuWatch?.()
      watchedHeader = header
      stopMenuWatch = header === null
        ? null
        : subscribeMutations(
          header,
          { subtree: true, childList: true, attributeFilter: ['aria-expanded'] },
          () => {
            const wasOpen = menuOpen
            refreshMenuOpen(watchedHeader)
            if (menuOpen !== wasOpen) apply(watchedHeader)
            schedule()
          },
        )
    }
    apply(header)
  }

  function onPointer(event: PointerEvent) {
    if (event.pointerType === 'touch') return
    if (!readPrefs().hideToolbarOutsideConversation || menuOpen) {
      write(true)
      return
    }
    write(keepsToolbar(event.target)
      || (event.type === 'pointerover' ? keptAtPoint(event.clientX, event.clientY) : overKeptArea(event.clientX, event.clientY)))
  }

  function onPointerOut(event: PointerEvent) {
    if (event.relatedTarget !== null || event.pointerType === 'touch') return
    if (keptAtPoint(event.clientX, event.clientY)) return
    write(false)
  }

  function onWindowLeave(event: PointerEvent) {
    if (event.pointerType === 'touch' || event.target !== document.documentElement) return
    if (keptAtPoint(event.clientX, event.clientY)) return
    write(false)
  }

  ui.headerVisibility = { measure, sync, skipOnContentOnly: true }
  const listeners = new AbortController()
  const captureOptions = { capture: true, passive: true, signal: listeners.signal }
  document.addEventListener('pointerover', onPointer, captureOptions)
  document.addEventListener('pointermove', onPointer, captureOptions)
  document.addEventListener('pointerout', onPointerOut, captureOptions)
  document.documentElement.addEventListener('pointerleave', onWindowLeave, { passive: true, signal: listeners.signal })
  return () => {
    listeners.abort()
    stopMenuWatch?.()
    markUtilities([])
    menuStamp.release()
    titleStamp.release()
    stamp.release()
    applied = null
    delete ui.headerVisibility
  }
}
