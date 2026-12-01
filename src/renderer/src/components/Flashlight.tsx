import { useEffect, useRef } from 'react'

/**
 * Flashlight (for showing someone something): a soft-edged band of light around the mouse, a line
 * or two tall, with the rest of the big terminal dimmed. It covers only the inside of the big
 * terminal (not its border, nor the rest of the app). Held with fn; ⌃⌥ (pressed together on their
 * own, then let go) turns it on and off, for keyboards (or setups) where the browser never hears fn.
 */
export function Flashlight() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let fn = false
    let toggled = false
    /** ⌃⌥ is down with nothing else pressed: letting go toggles. */
    let armed = false
    let on = false
    let x = innerWidth / 2
    let y = innerHeight / 2
    let box = { left: 0, top: 0 }
    // Fitted to the inside of the big terminal's border each time it shows (and on resize).
    const fit = () => {
      const stage = document.querySelector<HTMLElement>('.stage')
      if (!stage) return
      const r = stage.getBoundingClientRect()
      box = { left: r.left + stage.clientLeft, top: r.top + stage.clientTop }
      Object.assign(el.style, {
        left: `${box.left}px`,
        top: `${box.top}px`,
        width: `${stage.clientWidth}px`,
        height: `${stage.clientHeight}px`
      })
    }
    // Only moved while it's showing (its masks repaint it when it moves).
    const place = () => {
      el.style.setProperty('--fl-x', `${x - box.left}px`)
      el.style.setProperty('--fl-y', `${y - box.top}px`)
    }
    const show = () => {
      const was = on
      on = fn || toggled
      if (on && !was) fit()
      if (on) place()
      el.classList.toggle('is-on', on)
    }
    const move = (e: PointerEvent | MouseEvent) => {
      x = e.clientX
      y = e.clientY
      if (on) place()
      // Where the browser reports fn as a modifier, the mouse alone keeps it right.
      const held = e.getModifierState?.('Fn')
      if (held !== undefined && held !== fn && (held || fn)) {
        fn = held
        show()
      }
    }
    const key = (e: KeyboardEvent) => {
      const down = e.type === 'keydown'
      if (e.key === 'Fn' || e.code === 'Fn') {
        fn = down
        show()
        return
      }
      const mod = e.key === 'Control' || e.key === 'Alt'
      if (down) {
        // Any other key (⌃⌥ as part of a shortcut) cancels the toggle.
        armed = mod && e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey
      } else if (armed && mod) {
        armed = false
        toggled = !toggled
        show()
      }
    }
    const off = () => {
      fn = armed = false
      show()
    }
    const resized = () => on && (fit(), place())
    window.addEventListener('pointermove', move, { passive: true })
    window.addEventListener('keydown', key, true)
    window.addEventListener('keyup', key, true)
    window.addEventListener('blur', off)
    window.addEventListener('resize', resized)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('keyup', key, true)
      window.removeEventListener('blur', off)
      window.removeEventListener('resize', resized)
    }
  }, [])
  return (
    <div className="flashlight" ref={ref} aria-hidden>
      <div className="flashlight-dim" />
    </div>
  )
}
