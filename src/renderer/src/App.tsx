import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isEligible } from '../../shared/advance'
import { findTheme } from '../../shared/themes'
import type { AppState, QueueItem } from '../../shared/types'
import { BottomBar, type ComposerMode } from './components/BottomBar'
import { ConfirmDialog } from './components/ConfirmDialog'
import { SettingsPanel, type Section } from './components/SettingsPanel'
import { GearIcon } from './components/icons'
import { HeaderTitle } from './components/HeaderTitle'
import { Clock } from './components/Clock'
import { FxLayer } from './components/FxLayer'
import { Flashlight } from './components/Flashlight'
import { Sidebar } from './components/Sidebar'
import { focusMainTerminal, Stage, type Preview, type StageVisual } from './components/Stage'
import { clickedSwitchRecently } from './lib/clickSwitch'
import { stack } from './lib/port'
import { displayName, homeDir, setHome, setStackOrder, stackPosition } from './lib/session'
import { applyTheme, sessionColor } from './lib/theme'
import { liftCurtain } from './lib/curtain'

/** Keystrokes are dropped this long after an automatic switch so typing can't spill over. */
const SWITCH_GUARD_MS = 300

type Conn = 'connecting' | 'open' | 'closed' | 'denied' | 'bye'

/**
 * Shortcuts are Ctrl+Shift based: in a browser tab, ⌘W/⌘N/⌘1-9 belong to the browser, and
 * plain Ctrl/Option combos belong to the shell and Claude.
 */
function shortcut(e: KeyboardEvent): string | null {
  if (!e.ctrlKey || !e.shiftKey || e.metaKey || e.altKey) return null
  if (/^Digit[1-9]$/.test(e.code)) return `focus:${Number(e.code.slice(5)) - 1}`
  const map: Record<string, string> = {
    KeyN: 'new',
    KeyW: 'close',
    KeyR: 'relaunch',
    KeyJ: 'advance',
    KeyI: 'toggleInactive',
    ArrowUp: 'prev',
    ArrowDown: 'next',
    Comma: 'settings',
    KeyB: 'toggleSidebar'
  }
  return map[e.code] ?? null
}

const COLLAPSED_KEY = 'stack.sidebarCollapsed'

function loadCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

function tildePath(p: string): string {
  const home = homeDir()
  return home && (p === home || p.startsWith(home + '/')) ? '~' + p.slice(home.length) : p
}

/** The switch pill's words: why it's moving you. */
function pillText(p: Preview, name: string): string {
  if (p.reason === 'approval') return `Needs your approval: ${name}`
  if (p.reason === 'next') return `Next approval: ${name}${p.left ? ` · ${p.left} more` : ''}`
  if (p.reason === 'return') return `All approved. Back to ${name}`
  return `Switching to ${name}`
}

export function App() {
  const [collapsed, setCollapsed] = useState(loadCollapsed)
  const [state, setState] = useState<AppState | null>(null)
  const [conn, setConn] = useState<Conn>('connecting')
  const [showSettings, setShowSettings] = useState(false)
  const [settingsSection, setSettingsSection] = useState<Section | undefined>()
  const [confirmClose, setConfirmClose] = useState<string | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [visual, setVisual] = useState<StageVisual>({ bigId: null, landingId: null, ms: 480 })
  const [composerMode, setComposerMode] = useState<ComposerMode>(null)
  const [composerText, setComposerText] = useState('')
  const [inputBlockedUntil, setInputBlockedUntil] = useState(0)
  const previewRef = useRef(preview)
  previewRef.current = preview
  const stateRef = useRef(state)
  stateRef.current = state
  const composerRef = useRef({ mode: composerMode, text: composerText, sessionId: null as string | null })
  /** The queued message being rewritten in the Queued input (mode 'revise'). */
  const [reviseId, setReviseId] = useState<string | null>(null)
  /** Half-typed Queued drafts of the sessions you've switched away from, put back when you return. */
  const drafts = useRef(new Map<string, { mode: ComposerMode; text: string; reviseId: string | null; focused: boolean }>())
  /** The composer was reopened with a stashed draft you weren't typing in: don't take focus. */
  const [quietOpen, setQuietOpen] = useState(false)
  composerRef.current = { ...composerRef.current, mode: composerMode, text: composerText }
  const reviseIdRef = useRef(reviseId)
  reviseIdRef.current = reviseId
  /**
   * Whether your last key or click was in the Queued input. A switch moves focus to the new
   * terminal by itself, so focus at that moment can't tell whether you were typing there.
   */
  const inQueued = useRef(false)
  useEffect(() => {
    const mark = (e: Event) => (inQueued.current = !!(e.target as HTMLElement | null)?.closest?.('.bb-qinput'))
    window.addEventListener('pointerdown', mark, true)
    window.addEventListener('keydown', mark, true)
    return () => {
      window.removeEventListener('pointerdown', mark, true)
      window.removeEventListener('keydown', mark, true)
    }
  }, [])

  useEffect(() => {
    const offState = stack.onState((s) => {
      setHome(s.home)
      setStackOrder(s.sessions)
      setState(s)
    })
    const offConn = stack.onConnection((c) => setConn(c))
    return () => {
      offState()
      offConn()
    }
  }, [])

  const theme = useMemo(() => (state ? findTheme(state.settings.themeId, state.customThemes) : null), [state?.settings.themeId, state?.customThemes])
  useEffect(() => {
    if (theme) applyTheme(theme)
  }, [theme])
  // Lift the launch curtain once the app has painted (Matrix lifts it itself, after warming up).
  useEffect(() => {
    if (theme && theme.fx !== 'matrix') requestAnimationFrame(() => requestAnimationFrame(() => liftCurtain()))
  }, [theme])
  useEffect(() => {
    if (conn === 'denied' || conn === 'bye' || (conn === 'closed' && !state)) liftCurtain()
  }, [conn, state])

  const activeId = state?.activeId ?? null
  const active = state?.sessions.find((s) => s.id === activeId)
  const activeRt = activeId ? state?.runtime[activeId] : undefined

  useEffect(() => {
    document.title = active ? `${displayName(active)} · DeepStack` : 'DeepStack'
  }, [active?.name, active?.autoName, active?.cwd, activeId])

  // ---- send-off: the server picked where to go next and will switch after `ms` unless the
  // human presses Space. The animation itself is the window to cancel in.
  useEffect(() => {
    return stack.onSendOff(({ id, target, ms, reason, left }) => {
      const st = stateRef.current
      if (!st || st.activeId !== id || st.hold || !target) return
      setPreview({ from: id, to: target, ms, reason, left })
    })
  }, [])

  // Focus moved: a preview that landed is done, and keystrokes are briefly dropped after any
  // switch we didn't click ourselves (advance, snap) so typing can't spill into the new one.
  const prevActive = useRef(activeId)
  useEffect(() => {
    const p = previewRef.current
    if (p && activeId === p.to) setPreview(null)
    else if (p && activeId !== p.from) setPreview(null)
    if (prevActive.current && activeId !== prevActive.current && !clickedSwitchRecently()) setInputBlockedUntil(Date.now() + SWITCH_GUARD_MS)
    prevActive.current = activeId
  }, [activeId])

  // Switching away keeps a half-typed draft (queue, hold, finish-then-send or a revise) with the
  // session it was written for, untouched; coming back puts it back in the Queued input.
  useEffect(() => {
    const c = composerRef.current
    if (c.mode && c.sessionId && c.sessionId !== activeId) {
      if (c.text.trim() || c.mode === 'revise') {
        const focused = inQueued.current
        drafts.current.set(c.sessionId, { mode: c.mode === 'hold' ? 'queue' : c.mode, text: c.text, reviseId: c.mode === 'revise' ? reviseIdRef.current : null, focused })
      }
      setReviseId(null)
      setComposerMode(null)
      setComposerText('')
    }
    const d = activeId ? drafts.current.get(activeId) : undefined
    if (activeId && d) {
      drafts.current.delete(activeId)
      composerRef.current.sessionId = activeId
      setQuietOpen(!d.focused)
      setReviseId(d.reviseId)
      setComposerText(d.text)
      setComposerMode(d.mode)
    }
  }, [activeId])

  useEffect(() => {
    if (state && !state.hold && composerMode === 'hold') setComposerMode(null)
  }, [state?.hold])

  const enterHold = useCallback(() => {
    setQuietOpen(false)
    setPreview(null)
    void stack.intent({ t: 'setHold', hold: true })
    composerRef.current.sessionId = stateRef.current?.activeId ?? null
    setComposerText('')
    setComposerMode('hold')
  }, [])

  const runCommand = useCallback((name: string) => {
    const st = stateRef.current
    if (!st) return
    const list = st.sessions.filter((s) => !s.inactive)
    const idx = list.findIndex((s) => s.id === st.activeId)
    const go = (id: string | undefined) => id && void stack.intent({ t: 'activate', id })
    if (name === 'new') void stack.intent({ t: 'create' })
    else if (name === 'settings') setShowSettings((v) => !v)
    else if (name === 'toggleSidebar') setCollapsed((v) => !v)
    else if (name === 'close' && st.activeId) setConfirmClose(st.activeId)
    else if (name === 'relaunch' && st.activeId) void stack.intent({ t: 'relaunch', id: st.activeId })
    else if (name === 'advance') {
      setComposerMode(null)
      void stack.intent({ t: 'advance' })
    } else if (name === 'prev') go(list[(idx - 1 + list.length) % list.length]?.id)
    else if (name === 'next') go(list[(idx + 1) % list.length]?.id)
    else if (name === 'toggleInactive' && st.activeId) {
      const s = st.sessions.find((x) => x.id === st.activeId)
      if (s) void stack.intent({ t: 'move', id: s.id, inactive: !s.inactive, index: s.inactive ? list.length : 0 })
    } else if (name.startsWith('focus:')) go(list[Number(name.slice(6))]?.id)
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0')
    } catch {
      /* storage unavailable: the drawer just won't remember */
    }
  }, [collapsed])

  // One capture-phase handler for every key the app (not the terminal) owns.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // ⌘R or F5 reloads the page, even while a terminal has focus (xterm would swallow them),
      // and in the standalone window, which has no reload shortcut of its own. On a Mac the F5 key
      // is dictation unless fn is held, so ⌘R is the everyday one; fn/⌥+F5 work too.
      const reloadKey =
        (e.key === 'F5' && !e.metaKey && !e.ctrlKey) ||
        (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.code === 'KeyR')
      if (reloadKey) {
        e.preventDefault()
        e.stopPropagation()
        location.reload()
        return
      }
      // Typing a session name: every key belongs to that field.
      if ((e.target as HTMLElement | null)?.closest?.('.header-title-input')) return
      // ⌘K clears the terminal, like iTerm and Terminal.app (not while typing in an app field).
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        const t = e.target as HTMLElement | null
        const inField = !!t && (t.tagName === 'INPUT' || (t.tagName === 'TEXTAREA' && !t.classList.contains('xterm-helper-textarea')))
        const id = stateRef.current?.activeId
        if (!inField && id) {
          e.preventDefault()
          e.stopPropagation()
          window.dispatchEvent(new CustomEvent('deepstack:clear', { detail: id }))
          void stack.intent({ t: 'clearTerminal', id })
          return
        }
      }
      const cmd = shortcut(e)
      if (cmd) {
        e.preventDefault()
        e.stopPropagation()
        runCommand(cmd)
        return
      }
      if (previewRef.current && e.key === ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        e.stopPropagation()
        enterHold()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [runCommand, enterHold])

  const onFocusTerminal = useCallback(() => {
    if (stateRef.current?.hold) void stack.intent({ t: 'setHold', hold: false })
    // Back to the terminal: an untouched "+ Add" input closes; a draft stays until Esc or Enter.
    setComposerMode((m) => (m === 'hold' || (m === 'queue' && !composerRef.current.text.trim()) ? null : m))
  }, [])

  const colorOf = useCallback(
    (id: string) => {
      const s = stateRef.current?.sessions.find((x) => x.id === id)
      return s && theme ? sessionColor(theme, s.color) : 'transparent'
    },
    [theme]
  )

  // ---- text delivery
  const deliver = useCallback(async (text: string, mode: 'send' | 'load' | 'enqueue', itemId?: string) => {
    const id = stateRef.current?.activeId
    if (!id) return
    const r = await stack.deliver({ t: 'deliver', id, text, mode, itemId })
    if (r?.loadIntoComposer) {
      composerRef.current.sessionId = id
      setQuietOpen(false)
      setComposerText(r.loadIntoComposer)
      setComposerMode('edit')
    } else if (mode !== 'enqueue') focusMainTerminal()
  }, [])

  const onPill = (text: string) => void deliver(text, /[\s:]$/.test(text) ? 'load' : 'send')

  const onBubble = (q: QueueItem, alt: boolean) => {
    const pref = state?.settings.bubbleClick ?? 'load'
    void deliver(q.text, alt ? (pref === 'load' ? 'send' : 'load') : pref, q.id)
  }

  const onOpenQueue = () => {
    setQuietOpen(false)
    composerRef.current.sessionId = activeId
    setComposerText('')
    setComposerMode('queue')
  }

  const onRevise = (q: QueueItem) => {
    setQuietOpen(false)
    composerRef.current.sessionId = activeId
    setReviseId(q.id)
    setComposerText(q.text)
    setComposerMode('revise')
  }

  const onComposerSubmit = (text: string) => {
    if (composerMode === 'hold' || composerMode === 'queue') {
      // Queued; the input stays open for the next one.
      void deliver(text, 'enqueue')
      setComposerText('')
    } else if (composerMode === 'revise') {
      // Same place in the queue, new words.
      const id = composerRef.current.sessionId
      if (id && reviseId) void stack.intent({ t: 'updateQueued', id, itemId: reviseId, text })
      setReviseId(null)
      setComposerText('')
      setComposerMode(null)
      focusMainTerminal()
    } else {
      void deliver(text, 'send')
      setComposerText('')
      setComposerMode(null)
    }
  }

  const onComposerClose = () => {
    if (composerMode === 'hold') void stack.intent({ t: 'setHold', hold: false })
    setReviseId(null)
    setComposerMode(null)
    setComposerText('')
    focusMainTerminal()
  }

  if (conn === 'bye') return <div className="fullscreen-note">DeepStack has quit. Run <code>npm start</code> and this tab reconnects.</div>
  if (!state || !theme) {
    return (
      <div className="fullscreen-note">
        {conn === 'denied' && !stack.hasToken ? (
          <>
            This tab isn't authorized. Open DeepStack with <code>npm start</code>.
          </>
        ) : conn === 'denied' || conn === 'closed' ? (
          'Waiting for the DeepStack server…'
        ) : null}
      </div>
    )
  }

  const allBusy = !!activeId && !state.sessions.some((s) => s.id !== activeId && isEligible(s, state.runtime[s.id]))
  const phase = activeRt?.phase
  const closing = state.sessions.find((s) => s.id === confirmClose)
  const previewTarget = preview ? state.sessions.find((s) => s.id === preview.to) : undefined
  // Permission prompts in other (unparked) sessions, oldest first: shown when nothing grabbed
  // you to them yet (you're typing, holding, in another approval, or grabbing is off).
  const waiting = preview
    ? []
    : state.sessions
        .filter((s) => !s.inactive && s.id !== activeId && state.runtime[s.id]?.phase === 'attention')
        .sort((a, b) => (state.runtime[a.id]?.attentionAt ?? 0) - (state.runtime[b.id]?.attentionAt ?? 0))
        .map((s) => s.id)

  return (
    <>
    <FxLayer theme={theme} intensity={state.settings.fxIntensity ?? 0.6} hackBanner={state.settings.hackBanner ?? false} hackTexts={state.settings.hackTexts ?? []} typingGlitch={state.settings.typingGlitch ?? true} />
    <div className={`app ${collapsed ? 'is-collapsed' : ''}`}>
      <Sidebar
        state={state}
        theme={theme}
        visual={visual}
        collapsed={collapsed}
        onToggle={() => setCollapsed((v) => !v)}
        onNew={() => runCommand('new')}
        onRequestClose={setConfirmClose}
      />

      <main className="main">
        <header className="header" style={{ ['--c' as string]: active ? sessionColor(theme, active.color) : 'transparent' }}>
          {active && <span className="header-badge">{stackPosition(active)}</span>}
          <HeaderTitle session={active} />
          {/* TEMP (testing): hide the active window to see what's behind it. Remove. */}
          <button className="dbg-hide-btn" onClick={() => document.documentElement.classList.toggle('dbg-hide-stage')}>
            hide
          </button>
          {phase === 'busy' && (
            <span className="header-status is-busy">
              <i />
              working
            </span>
          )}
          {phase === 'idle' && activeRt?.background && (
            <span className="header-status is-busy" title="Claude is waiting on a background task it started, and picks up by itself when it finishes. Auto-switch leaves it alone.">
              <i />
              background task
            </span>
          )}
          {phase === 'attention' && (
            <span className="header-status is-attention">
              <i />
              needs you
            </span>
          )}
          {(phase === 'dormant' || phase === 'starting') && (
            <span className="header-status">
              <i />
              resuming
            </span>
          )}
          <span className="header-right">
            {!state.hold && allBusy && phase === 'busy' && <span className="header-meta">all busy</span>}
            {waiting.length > 0 && (
              <button className="header-action is-approvals" onClick={() => void stack.intent({ t: 'activate', id: waiting[0] })} title="Go to the one that's been waiting longest">
                {waiting.length} approval{waiting.length === 1 ? '' : 's'} waiting
              </button>
            )}
            <button
              className={`header-action is-auto-approve ${state.settings.autoApprove ? 'is-on' : ''}`}
              onClick={() => void stack.intent({ t: 'setSettings', settings: { autoApprove: !state.settings.autoApprove } })}
              title="Auto-approve: plain yes/no permission prompts are answered for you (“don't ask again” when offered, else “Yes”). Questions with their own answers, typed answers and the plan review are left to you."
              aria-pressed={!!state.settings.autoApprove}
            >
              auto-approve {state.settings.autoApprove ? 'on' : 'off'}
            </button>
            {conn === 'closed' && <span className="header-meta">reconnecting…</span>}
            {state.hold && (
              <button className="header-action" onClick={() => runCommand('advance')}>
                holding · resume auto-switch ⌃⇧J
              </button>
            )}
            {active?.cwd && <span className="header-cwd">{tildePath(active.cwd)}</span>}
            <Clock />
            <button className="header-settings" onClick={() => setShowSettings(true)} title="Settings (⌃⇧,)" aria-label="Settings">
              <GearIcon size={18} />
            </button>
          </span>
        </header>

        {state.warnings.map((w, i) => (
          <div key={i} className="banner">
            <span>{w}</span>
            <button className="ghost-button" onClick={() => void stack.intent({ t: 'dismissWarning', index: i })}>
              Dismiss
            </button>
          </div>
        ))}

        <div className="term-wrap">
          <Stage
            activeId={activeId}
            preview={preview}
            colorOf={colorOf}
            theme={theme.terminal}
            fontFamily={theme.ui.monoFont}
            scrollback={state.settings.scrollback}
            inputBlockedUntil={inputBlockedUntil}
            onFocusTerminal={onFocusTerminal}
            onVisual={setVisual}
          />
          {preview && previewTarget && (
            <div className="switch-pill" key={preview.to} style={{ ['--c' as string]: sessionColor(theme, previewTarget.color), animationDuration: `${preview.ms}ms` }}>
              <span className="switch-pill-dot" />
              {pillText(preview, displayName(previewTarget))}
              <kbd>Space</kbd>
              to stay
            </div>
          )}
          {state.sessions.length === 0 && (
            <div className="empty">
              <button className="add-session big" onClick={() => runCommand('new')} aria-label="New terminal">
                +
              </button>
            </div>
          )}
          {active && (phase === 'error' || phase === 'exited') && (
            <div className="term-overlay">
              <span>{phase === 'exited' ? 'Session ended.' : activeRt?.error ?? 'Session crashed.'}</span>
              <button className="primary-button" onClick={() => runCommand('relaunch')}>
                Relaunch ⌃⇧R
              </button>
            </div>
          )}
        </div>

        <BottomBar
          sessionId={activeId}
          sessionName={active ? displayName(active) : 'no session'}
          sessionColor={active ? sessionColor(theme, active.color) : 'var(--accent)'}
          queue={active?.queue ?? []}
          settings={state.settings}
          composerMode={composerMode}
          composerText={composerText}
          quietOpen={quietOpen}
          setComposerText={setComposerText}
          onComposerSubmit={onComposerSubmit}
          onComposerClose={onComposerClose}
          onPill={onPill}
          onBubble={onBubble}
          onOpenQueue={onOpenQueue}
          onEditReplies={() => {
            setSettingsSection('replies')
            setShowSettings(true)
          }}
          onSendQueued={(q) => void deliver(q.text, 'send', q.id)}
          onRevise={onRevise}
          reviseId={reviseId}
          onRemoveBubble={(q) => active && void stack.intent({ t: 'removeQueued', id: active.id, itemId: q.id })}
        />
      </main>

      {showSettings && (
        <SettingsPanel
          state={state}
          initialSection={settingsSection}
          onClose={() => {
            setShowSettings(false)
            setSettingsSection(undefined)
          }}
        />
      )}

      {closing && (
        <ConfirmDialog
          identity={{
            color: sessionColor(theme, closing.color),
            n: stackPosition(closing),
            title: displayName(closing),
            sub: tildePath(closing.cwd)
          }}
          title="Close this terminal?"
          body="The terminal stops and leaves your stack. A Claude conversation is saved and can be resumed any time with claude --resume."
          confirmLabel="Close terminal"
          onCancel={() => setConfirmClose(null)}
          onConfirm={() => {
            void stack.intent({ t: 'close', id: closing.id })
            setConfirmClose(null)
          }}
        />
      )}
    </div>
    <Flashlight />
    </>
  )
}
