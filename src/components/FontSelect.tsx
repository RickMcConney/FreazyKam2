import { Fragment, useId, useMemo, useState, useRef, useEffect, useCallback, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Search } from 'lucide-react'
import { loadFont, getFont, isFontLoaded, missingLetters, fontsVersion, onFontsLanded } from '../shapes/textGenerator'
import { AVAILABLE_FONTS, FONT_CATEGORIES, fontDef, isSingleStrokeFont, type FontDef } from '../shapes/fontLibrary'

function buildPreviewSVG(family: string, text: string): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const font: any = getFont(family)
  if (!font) return ''
  try {
    const size = 32
    const path = font.getPath(text, 0, size, size)
    const bb = path.getBoundingBox()
    if (!bb || bb.x2 <= bb.x1 || bb.y2 <= bb.y1) return ''
    const pad = 3
    const vw = bb.x2 - bb.x1 + pad * 2
    const vh = bb.y2 - bb.y1 + pad * 2
    const d: string = path.toPathData(1)
    // Single-stroke fonts are open polylines — stroke them; outline fonts fill.
    const paint = isSingleStrokeFont(family)
      ? `fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"`
      : `fill="currentColor"`
    return (
      `<svg xmlns="http://www.w3.org/2000/svg"` +
      ` viewBox="${bb.x1 - pad} ${bb.y1 - pad} ${vw} ${vh}"` +
      ` height="44" preserveAspectRatio="xMinYMid meet"` +
      ` style="display:block;max-width:100%"` +
      ` aria-hidden="true"><path d="${d}" ${paint}/></svg>`
    )
  } catch {
    return ''
  }
}

interface Props {
  value: string
  onChange: (family: string) => void
  previewText?: string
  className?: string
}

/** Every word typed is in the font's name or its category: "stencil", "saira one". */
function matches(f: FontDef, query: string): boolean {
  const hay = `${f.label} ${f.category}`.toLowerCase()
  return query.toLowerCase().split(/\s+/).every((w) => hay.includes(w))
}

function MissingNote({ family, text }: { family: string; text: string }) {
  const missing = missingLetters(family, text)
  if (missing.length === 0) return null
  return <p className="text-label text-yellow-500">Not in this font: {missing.join(' ')}</p>
}

// Approximate height of the search field, the preview strip and the menu's borders, reserved
// when sizing the scrollable list against the available viewport space.
const AROUND_LIST = 104
const LIST_MAX = 288
/** The field is a narrow column in a panel; the menu may be wider than it. */
const MENU_MIN_W = 300
const MARGIN = 8

export default function FontSelect({ value, onChange, previewText, className = '' }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  // The font under the pointer or the arrow keys: the one previewed, and the one Enter takes.
  const [current, setCurrent] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  // A font that lands is one the preview or the missing-letters note may be waiting for.
  const landed = useSyncExternalStore(onFontsLanded, fontsVersion)
  // Fixed-viewport placement so the menu escapes the sidebar's scroll clipping
  // and can flip above the field when there isn't room below.
  const [pos, setPos] = useState<{ left: number; width: number; top: number | null; bottom: number | null; listMaxH: number }>(
    { left: 0, width: 0, top: 0, bottom: null, listMaxH: LIST_MAX }
  )

  const recalc = useCallback(() => {
    const el = rootRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const spaceBelow = window.innerHeight - r.bottom - MARGIN
    const spaceAbove = r.top - MARGIN
    // Drop up only when below is too cramped for a usable list and above has more room.
    const dropUp = spaceBelow < LIST_MAX + AROUND_LIST && spaceAbove > spaceBelow
    const listMaxH = Math.max(80, Math.min(LIST_MAX, (dropUp ? spaceAbove : spaceBelow) - AROUND_LIST))
    const width = Math.min(Math.max(r.width, MENU_MIN_W), window.innerWidth - 2 * MARGIN)
    const left = Math.max(MARGIN, Math.min(r.left, window.innerWidth - MARGIN - width))
    setPos(dropUp
      ? { left, width, top: null, bottom: window.innerHeight - r.top + 2, listMaxH }
      : { left, width, top: r.bottom + 2, bottom: null, listMaxH })
  }, [])

  const selected = fontDef(value)

  const show = () => {
    recalc()
    setQuery('')
    setCurrent(selected?.family ?? null)
    setOpen(true)
  }
  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) buttonRef.current?.focus()
  }
  const choose = (family: string) => { onChange(family); close(true) }

  useEffect(() => {
    if (!open) return
    const onMouse = (e: MouseEvent) => {
      const t = e.target as Node
      if (rootRef.current?.contains(t) || menuRef.current?.contains(t)) return
      setOpen(false)
    }
    const reposition = () => recalc()
    document.addEventListener('mousedown', onMouse)
    window.addEventListener('resize', reposition)
    // Capture phase so the menu follows when any ancestor (the sidebar) scrolls.
    window.addEventListener('scroll', reposition, true)
    return () => {
      document.removeEventListener('mousedown', onMouse)
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open, recalc])

  const groups = useMemo(() => FONT_CATEGORIES
    .map((category) => ({ category, fonts: AVAILABLE_FONTS.filter((f) => f.category === category && matches(f, query.trim())) }))
    .filter((g) => g.fonts.length > 0), [query])
  const shown = groups.flatMap((g) => g.fonts)

  const search = (q: string) => {
    setQuery(q)
    const hits = AVAILABLE_FONTS.filter((f) => matches(f, q.trim()))
    if (!hits.some((f) => f.family === current)) setCurrent(FONT_CATEGORIES.flatMap((c) => hits.filter((f) => f.category === c))[0]?.family ?? null)
  }

  // The option the keys are on stays in sight; one under the pointer already is.
  const optionId = (family: string) => `${listId}-${family.replace(/\W/g, '-')}`
  const reveal = (family: string | null) => {
    if (family) listRef.current?.querySelector(`#${CSS.escape(optionId(family))}`)?.scrollIntoView({ block: 'nearest' })
  }
  useEffect(() => { if (open) reveal(selected?.family ?? null) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (shown.length === 0) return
      const at = shown.findIndex((f) => f.family === current)
      const next = shown[(at + (e.key === 'ArrowDown' ? 1 : at < 0 ? 0 : -1) + shown.length) % shown.length].family
      setCurrent(next)
      reveal(next)
    } else if (e.key === 'Enter') {
      if (current) choose(current)
    } else if (e.key === 'Escape') {
      close(true)
    } else if (e.key === 'Tab') {
      close(true)
      return
    } else return
    e.preventDefault()
    // The app's own keys: Escape would put the Text tool down as well.
    e.nativeEvent.stopPropagation()
  }

  // Fetched only once the pointer or the keys rest on it: running down the list loads nothing.
  useEffect(() => {
    if (!open || !current || isFontLoaded(current)) return
    const t = setTimeout(() => { void loadFont(current) }, 60)
    return () => clearTimeout(t)
  }, [open, current])

  const sampleText = previewText?.trim() || 'AaBbCc'
  const previewSVG = useMemo(
    () => (open && current ? buildPreviewSVG(current, sampleText) : ''),
    [open, current, sampleText, landed], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const btnCls =
    'w-full flex items-center justify-between gap-1 bg-raised ' +
    'border border-default rounded px-1.5 py-0.5 text-body ' +
    'text-primary text-left hover:border-strong ' +
    'focus:outline-none focus:border-tint-select-fg'

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button ref={buttonRef} type="button" onClick={() => (open ? close(false) : show())} className={btnCls}
        aria-haspopup="listbox" aria-expanded={open}>
        <span className="truncate">{selected?.label ?? value}</span>
        <svg className="shrink-0 w-3 h-3 opacity-50" viewBox="0 0 12 12" fill="none"
          stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <path d="M2 4l4 4 4-4" />
        </svg>
      </button>
      <MissingNote family={value} text={previewText ?? ''} />

      {open && createPortal(
        <div
          ref={menuRef}
          className="fixed z-50 bg-panel border border-subtle rounded shadow-lg"
          style={{
            left: pos.left,
            width: pos.width,
            ...(pos.top != null ? { top: pos.top } : { bottom: pos.bottom ?? 0 }),
          }}
        >
          <div className="flex items-center gap-1.5 px-2 py-1.5 border-b border-subtle">
            <Search size={14} className="text-icon flex-shrink-0" aria-hidden />
            <input
              autoFocus type="text" value={query} onChange={(e) => search(e.target.value)} onKeyDown={onKeyDown}
              placeholder="Search fonts, or stencil, script…"
              role="combobox" aria-label="Search fonts" aria-expanded aria-controls={listId}
              aria-activedescendant={current ? optionId(current) : undefined}
              className="flex-1 min-w-0 bg-transparent text-body text-primary outline-none"
            />
          </div>

          <div ref={listRef} id={listId} role="listbox" aria-label="Fonts" className="overflow-y-auto" style={{ maxHeight: pos.listMaxH }}>
            {shown.length === 0 && <p className="px-2 py-2 text-body text-secondary">No font matches.</p>}
            {groups.map((g) => (
              <Fragment key={g.category}>
                <p className="px-2 pt-2 pb-0.5 text-label font-medium text-secondary">{g.category}</p>
                {g.fonts.map((f) => (
                  <button
                    key={f.family}
                    id={optionId(f.family)}
                    type="button" role="option" aria-selected={f.family === selected?.family} tabIndex={-1}
                    onMouseMove={() => { if (current !== f.family) setCurrent(f.family) }}
                    onClick={() => choose(f.family)}
                    className={[
                      'w-full px-2 py-1 text-body text-left',
                      f.family === selected?.family
                        ? 'bg-tint-select-bg text-tint-select-fg'
                        : f.family === current ? 'bg-raised text-primary' : 'text-primary',
                      f.family === current ? 'outline outline-1 -outline-offset-1 outline-tint-select-fg' : '',
                    ].join(' ')}
                  >
                    {f.label}
                  </button>
                ))}
              </Fragment>
            ))}
          </div>

          {/* Preview zone */}
          <div className="border-t border-subtle px-2 py-1.5 min-h-[52px] flex flex-col justify-center">
            {previewSVG
              ? <span className="text-primary"
                  dangerouslySetInnerHTML={{ __html: previewSVG }} />
              : <span className="text-label text-secondary italic">
                  {current ? 'Loading…' : 'Point at a font to preview it'}
                </span>
            }
            {current && <MissingNote family={current} text={sampleText} />}
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
