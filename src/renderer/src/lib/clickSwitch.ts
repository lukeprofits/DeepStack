import { stack } from './port'

/**
 * Clicking a session (its tile or rail dot) both switches to it and puts the keyboard in its
 * terminal, so you can start typing straight away. The click is remembered so the app knows
 * this switch was yours (it doesn't drop the first keystrokes, which it does after automatic
 * switches) and so focus is put back in the terminal once the switch has landed.
 */
let clickedAt = -Infinity

export function activateFromClick(id: string, current: boolean): void {
  // Already on the stage: just into its terminal.
  if (current) return focusFrontTerminal()
  clickedAt = performance.now()
  // Off the tile (it would keep the keyboard); the incoming terminal takes it as it becomes
  // the live one (TerminalLayer), and again once the switch lands (settleFocus).
  ;(document.activeElement as HTMLElement | null)?.blur?.()
  void stack.intent({ t: 'activate', id })
}

/** Whether the latest switch came from a click (within the last `ms`). */
export function clickedSwitchRecently(ms = 2500): boolean {
  return performance.now() - clickedAt < ms
}

/**
 * After a switch lands: if the keyboard isn't somewhere you put it (a text field), it goes to
 * the terminal now on the stage.
 */
export function settleFocus(): void {
  const el = document.activeElement as HTMLElement | null
  const inField = !!el && el !== document.body && !el.classList.contains('xterm-helper-textarea') && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
  if (!inField) focusFrontTerminal()
}

function focusFrontTerminal(): void {
  document.querySelector<HTMLTextAreaElement>('.term-layer.is-front .xterm-helper-textarea')?.focus()
}
