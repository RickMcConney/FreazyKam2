// The redesign's building blocks (00 Foundations). Everything is drawn from the design
// tokens (tailwind.config.js), so the two themes come for free.
import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { X, ChevronDown, Check } from 'lucide-react'
import { useLayer } from './layers'

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

// ─── Buttons ────────────────────────────────────────────────────────────────

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'

const BUTTON: Record<ButtonVariant, string> = {
  // The one strong action of a place (Export, Regenerate, Use): inverse, so it reads in both themes.
  primary: 'bg-inverse text-on-inverse hover:bg-inverse/90 font-semibold',
  secondary: 'bg-raised text-primary border border-default hover:bg-hover font-medium',
  ghost: 'text-secondary hover:text-primary hover:bg-hover',
  danger: 'bg-danger text-on-inverse hover:bg-danger/90 font-semibold',
}

export function Button({ variant = 'secondary', size = 'md', icon, children, className, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'sm' | 'md' | 'lg'; icon?: ReactNode }) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-md text-body transition-colors select-none whitespace-nowrap',
        'disabled:opacity-40 disabled:cursor-not-allowed',
        size === 'sm' ? 'h-7 px-2.5' : size === 'lg' ? 'h-10 px-4' : 'h-8 px-3',
        BUTTON[variant], className,
      )}
    >
      {icon}{children}
    </button>
  )
}

/** A square icon button. `active` is the pressed look of a toggle or a tool in use. */
export function IconButton({ label, active, size = 32, className, children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; size?: number }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      {...rest}
      style={{ width: size, height: size, ...rest.style }}
      className={cx(
        'inline-flex items-center justify-center rounded-md transition-colors flex-shrink-0',
        'disabled:opacity-40 disabled:cursor-not-allowed',
        active ? 'bg-hover text-primary' : 'text-icon hover:text-primary hover:bg-hover',
        className,
      )}
    >
      {children}
    </button>
  )
}

// ─── Segmented control ──────────────────────────────────────────────────────

export function Segmented<T extends string>({ value, options, onChange, size = 'md', className, title }: {
  value: T
  options: { value: T; label: ReactNode; title?: string; icon?: ReactNode }[]
  onChange: (v: T) => void
  size?: 'sm' | 'md'
  className?: string
  title?: string
}) {
  return (
    <div title={title} className={cx('inline-flex items-center gap-0.5 p-0.5 rounded-md bg-raised border border-subtle', className)}>
      {options.map((o) => (
        <button
          type="button"
          key={o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          aria-pressed={o.value === value}
          className={cx(
            'inline-flex items-center justify-center gap-1.5 rounded-[5px] transition-colors whitespace-nowrap',
            size === 'sm' ? 'h-6 px-2 text-label' : 'h-7 px-2.5 text-body',
            o.value === value ? 'bg-hover text-primary font-semibold' : 'text-secondary hover:text-primary',
          )}
        >
          {o.icon}{o.label}
        </button>
      ))}
    </div>
  )
}

// ─── Switch ─────────────────────────────────────────────────────────────────

export function Switch({ checked, onChange, label, disabled, title }: {
  checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean; title?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title ?? label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'relative inline-flex w-7 h-4 rounded-full transition-colors flex-shrink-0 disabled:opacity-40',
        checked ? 'bg-inverse' : 'bg-hover border border-default',
      )}
    >
      <span
        className={cx('absolute top-0.5 w-3 h-3 rounded-full transition-transform',
          checked ? 'bg-panel translate-x-[13px]' : 'bg-icon translate-x-0.5')}
        style={checked ? undefined : { top: 1 }}
      />
    </button>
  )
}

// ─── Fields ─────────────────────────────────────────────────────────────────

/** A label over a control, with an optional hint under it. */
export function Field({ label, hint, children, className }: { label?: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx('flex flex-col gap-1.5 min-w-0', className)}>
      {label && <span className="text-label text-secondary">{label}</span>}
      {children}
      {hint && <span className="text-label text-tertiary">{hint}</span>}
    </label>
  )
}

/** The look of an input box: a raised well with a unit on the right. */
export const inputCls = 'h-8 w-full rounded-md bg-raised border border-default px-2.5 text-body text-primary font-mono tabular-nums placeholder:text-tertiary focus:outline-none focus:border-strong focus:ring-1 focus:ring-strong disabled:opacity-50'

// ─── Section, card, chip ────────────────────────────────────────────────────

/** An inspector section: an 11 px caps header, then its body. */
export function Section({ title, aside, children, className, bodyClassName }: {
  title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string
}) {
  return (
    <section className={cx('px-4 py-4 border-b border-subtle', className)}>
      {(title || aside) && (
        <header className="flex items-center gap-2 mb-3 min-h-[16px]">
          {title && <h3 className="text-section uppercase text-tertiary">{title}</h3>}
          <div className="flex-1" />
          {aside}
        </header>
      )}
      <div className={cx('flex flex-col gap-3', bodyClassName)}>{children}</div>
    </section>
  )
}

export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cx('text-section uppercase text-tertiary', className)}>{children}</h3>
}

export function Card({ children, className, onClick, title }: { children: ReactNode; className?: string; onClick?: () => void; title?: string }) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      title={title}
      onClick={onClick}
      className={cx('rounded-lg bg-raised border border-subtle text-left', onClick && 'hover:border-default transition-colors', className)}
    >
      {children}
    </Tag>
  )
}

/** A small pill: an operation tag, a status, a count. Tinted when given a colour. */
export function Chip({ children, color, className, title, style }: { children: ReactNode; color?: string; className?: string; title?: string; style?: CSSProperties }) {
  return (
    <span
      title={title}
      className={cx('inline-flex items-center gap-1.5 h-5 px-1.5 rounded text-label whitespace-nowrap', !color && 'bg-raised text-secondary', className)}
      style={color ? { color, backgroundColor: `color-mix(in srgb, ${color} 14%, transparent)`, ...style } : style}
    >
      {children}
    </span>
  )
}

export function Dot({ color, className, size = 6 }: { color?: string; className?: string; size?: number }) {
  return <span className={cx('inline-block rounded-full flex-shrink-0', className)} style={{ width: size, height: size, backgroundColor: color }} />
}

export function Divider({ vertical, className }: { vertical?: boolean; className?: string }) {
  return vertical
    ? <span className={cx('w-px h-4 bg-default flex-shrink-0', className)} />
    : <div className={cx('h-px bg-subtle', className)} />
}

// ─── Sheet ──────────────────────────────────────────────────────────────────

/** A large panel over the workspace (Tool library, Post-processor). Esc and the scrim close it. */
/** A name edited in a sheet's title ("Project: [name]"): kept on Enter or on leaving the
 *  field. Esc closes the sheet (Sheet catches it first) and leaves the name as it was. */
export function TitleField({ value, onCommit, label, placeholder }: {
  value: string; onCommit: (v: string) => void; label: string; placeholder?: string
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => { if (draft.trim() !== value) onCommit(draft.trim()) }
  return (
    <input value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} aria-label={label} placeholder={placeholder}
      onKeyDown={(e) => { if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur() } }}
      className="w-[320px] h-8 px-2 rounded-md bg-raised border border-default text-title text-primary placeholder:text-tertiary placeholder:font-normal focus:outline-none focus:border-strong" />
  )
}

/** A question over everything: a dimmed page and a panel in its middle. EVERY dialog is one of
 *  these, because it is what tells the key handlers that the keyboard is taken (ui/layers): Esc
 *  closes it, and nothing typed reaches the drawing or the machine behind. Not on the page:
 *  floating panels that are meant to be worked beside (the readouts, Restart the job). */
export function Modal({ label, onClose, className, backdropCloses = true, children }: {
  label: string; onClose: () => void; className?: string; children: ReactNode
  /** Off where a stray click must not throw away the question. */
  backdropCloses?: boolean
}) {
  const panel = useRef<HTMLDivElement>(null)
  useLayer(true, 'dialog', onClose)
  // Off the button that opened it, or Space and Enter would press that one again.
  useEffect(() => { if (!panel.current?.contains(document.activeElement)) panel.current?.focus() }, [])
  return (
    <div role="dialog" aria-modal aria-label={label} onClick={backdropCloses ? onClose : undefined}
      className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
      <div ref={panel} tabIndex={-1} onClick={(e) => e.stopPropagation()}
        className={cx('bg-panel rounded-lg shadow-2xl border border-subtle focus:outline-none', className)}>
        {children}
      </div>
    </div>
  )
}

export function Sheet({ open, onClose, title, subtitle, children, footer, actions, tabs, width = 1040 }: {
  open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode
  children: ReactNode; footer?: ReactNode; width?: number
  /** Beside the title: the sheet's tabs, when it has several faces. */
  tabs?: ReactNode
  /** Beside the close button: a search, the sheet's own commands. */
  actions?: ReactNode
}) {
  useLayer(open, 'sheet', onClose)
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-40 flex items-center justify-center p-6" role="dialog" aria-modal>
      <div className="absolute inset-0 bg-black/55" onClick={onClose} />
      <div className="relative flex flex-col max-h-full w-full rounded-lg bg-panel border border-default shadow-2xl overflow-hidden"
        style={{ maxWidth: width, height: 'min(100%, 780px)' }}>
        <header className="flex items-center gap-3 min-h-[60px] px-5 py-3 border-b border-subtle flex-shrink-0">
          <div className="min-w-0">
            <h2 className="text-title text-primary truncate">{title}</h2>
            {subtitle && <p className="text-label text-tertiary truncate">{subtitle}</p>}
          </div>
          {tabs && <div className="ml-3 flex-shrink-0">{tabs}</div>}
          <div className="flex-1" />
          {actions}
          <IconButton label="Close (Esc)" onClick={onClose}><X size={16} /></IconButton>
        </header>
        <div className="flex-1 min-h-0 flex">{children}</div>
        {footer && <footer className="flex items-center gap-2 h-[60px] px-5 border-t border-subtle flex-shrink-0">{footer}</footer>}
      </div>
    </div>,
    document.body,
  )
}

// ─── Menu ───────────────────────────────────────────────────────────────────

export type MenuItem =
  | { kind?: 'item'; label: ReactNode; icon?: ReactNode; shortcut?: string; onSelect: () => void; disabled?: boolean; danger?: boolean; title?: string
      /** An on/off setting: a tick where the icon goes while it is on. */
      checked?: boolean
      /** Why it does not fit now, beside its name. It can still be picked, so it is not faded. */
      note?: string }
  | { kind: 'separator' }
  | { kind: 'label'; label: ReactNode }
  /** A row of icon buttons for actions that go together (cut, copy, paste; flip, rotate):
   *  one line in place of several. Each says what it does on hover. */
  | { kind: 'icons'; items: MenuIconAction[] }

export type MenuIconAction = { label: string; icon: ReactNode; shortcut?: string; onSelect: () => void; disabled?: boolean }

/** A button that opens a list of actions under it — or above it, when there is not room
 *  below (the selection bar sits on the canvas's bottom edge). */
export function Menu({ trigger, items, align = 'left', className, buttonClassName, title, help }: {
  trigger: ReactNode; items: MenuItem[]; align?: 'left' | 'right'; className?: string; buttonClassName?: string; title?: string
  help?: Record<string, string>
}) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<CSSProperties>({ top: 0, visibility: 'hidden' })
  // Measured before paint: the list is first laid out hidden, then placed on whichever side
  // of the button it fits — below by preference — and scrolls if it fits on neither.
  useLayoutEffect(() => {
    if (!open || !btn.current) return
    const r = btn.current.getBoundingClientRect()
    const h = list.current?.scrollHeight ?? 0
    const below = window.innerHeight - r.bottom - 12
    const above = r.top - 12
    const up = h > below && above > below
    const x = align === 'left' ? { left: r.left } : { right: window.innerWidth - r.right }
    setPos({ ...x, ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }), maxHeight: up ? above : below })
  }, [open, align])
  useLayer(open, 'popover', () => setOpen(false))
  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    window.addEventListener('resize', close)
    return () => window.removeEventListener('resize', close)
  }, [open])
  return (
    <div className={cx('relative', className)}>
      <button ref={btn} type="button" title={title} {...help} onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className={cx('inline-flex items-center gap-1.5 rounded-md transition-colors', open ? 'bg-hover text-primary' : 'hover:bg-hover', buttonClassName)}>
        {trigger}
      </button>
      {open && createPortal(
        <>
          <div className="fixed inset-0 z-50" onClick={() => setOpen(false)} />
          <MenuList ref={list} items={items} style={pos} onDone={() => setOpen(false)} />
        </>,
        document.body,
      )}
    </div>
  )
}

export { ChevronDown }

/** The list of a Menu or a ContextMenu: its items, separators and labels. */
const MenuList = forwardRef<HTMLDivElement, { items: MenuItem[]; style: CSSProperties; onDone: () => void; label?: string }>(
  function MenuList({ items, style, onDone, label }, ref) {
    return (
      <div ref={ref} role="menu" aria-label={label} className="fixed z-50 min-w-[220px] py-1 rounded-lg bg-raised border border-default shadow-xl overflow-y-auto" style={style}>
        {items.map((it, i) => {
          if (it.kind === 'separator') return <div key={i} className="my-1 h-px bg-subtle" />
          if (it.kind === 'label') return <div key={i} className="px-3 pt-2 pb-1 text-section uppercase text-tertiary truncate max-w-[280px]">{it.label}</div>
          if (it.kind === 'icons') return (
            <div key={i} role="group" className="flex items-center gap-0.5 px-1.5 py-0.5">
              {it.items.map((a) => (
                <button key={a.label} type="button" role="menuitem" aria-label={a.label} disabled={a.disabled}
                  title={a.shortcut ? `${a.label} (${a.shortcut})` : a.label}
                  onClick={() => { onDone(); a.onSelect() }}
                  className="flex-1 h-8 flex items-center justify-center rounded-md text-icon hover:bg-hover hover:text-icon-strong disabled:opacity-40">
                  {a.icon}
                </button>
              ))}
            </div>
          )
          const toggle = it.checked !== undefined
          return (
            <button key={i} type="button" role={toggle ? 'menuitemcheckbox' : 'menuitem'} aria-checked={toggle ? it.checked : undefined}
              disabled={it.disabled} title={it.title}
              onClick={() => { onDone(); it.onSelect() }}
              className={cx('w-full flex items-center gap-2.5 h-8 px-3 text-body text-left disabled:opacity-40',
                it.danger ? 'text-danger hover:bg-hover' : 'text-primary hover:bg-hover')}>
              <span className="w-4 flex justify-center text-icon">{toggle ? (it.checked && <Check size={14} />) : it.icon}</span>
              <span className="flex-1 truncate">{it.label}</span>
              {it.note && <span className="text-label text-tertiary whitespace-nowrap">{it.note}</span>}
              {it.shortcut && <span className="text-label text-tertiary font-mono">{it.shortcut}</span>}
            </button>
          )
        })}
      </div>
    )
  })

/** A Menu opened where the pointer is (a right click): it keeps inside the window, and
 *  closes on a pick, a click elsewhere, another right click, Esc, a resize or a scroll. */
export function ContextMenu({ x, y, items, onClose, label }: { x: number; y: number; items: MenuItem[]; onClose: () => void; label?: string }) {
  const list = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<CSSProperties>({ left: x, top: y, visibility: 'hidden' })
  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    const w = el.offsetWidth, h = el.scrollHeight
    const left = Math.max(8, Math.min(x, window.innerWidth - w - 8))
    // Below the pointer by preference; above it when there is not the room.
    const top = y + h + 8 <= window.innerHeight ? y : Math.max(8, y - h)
    setPos({ left, top, maxHeight: window.innerHeight - 16 })
  }, [x, y, items.length])
  useLayer(true, 'popover', onClose)
  useEffect(() => {
    window.addEventListener('resize', onClose)
    window.addEventListener('wheel', onClose, { passive: true })
    return () => { window.removeEventListener('resize', onClose); window.removeEventListener('wheel', onClose) }
  }, [onClose])
  return createPortal(
    <>
      <div className="fixed inset-0 z-50" onPointerDown={onClose} onContextMenu={(e) => { e.preventDefault(); onClose() }} />
      <MenuList ref={list} items={items} style={pos} onDone={onClose} label={label} />
    </>,
    document.body,
  )
}

// ─── Picker tiles ───────────────────────────────────────────────────────────
// A choice among a few, as square tiles: the pen's curve types.

// Every tile, here and in the tool list (design/ToolRail), is one: an icon over its name, on a
// raised block, one size, tall enough for a two-line name, so a row of them lines up: the
// icon at a fixed height from the top, the name centred in a two-line box under it.

/** A tile's box. 1 px of padding and the 1 px border leave the longest one-word name
 *  (Escapement) room on its line. */
export const TILE_CLS = 'h-[64px] min-w-0 flex flex-col items-center justify-start gap-1 px-px pt-2.5 rounded-md border transition-colors'
/** A tile's look, on (the tool in use, the choice made) or not. */
export const tileLook = (on: boolean) => on
  ? 'bg-hover border-default text-primary font-semibold'
  : 'bg-raised border-subtle text-secondary hover:text-primary hover:bg-hover'

/** A tile's name, over two lines if need be: broken between words, and at a hyphen only in a
 *  word too long for a tile (Double-Sided), so V-Carve stays whole. */
export function TileName({ name }: { name: string }) {
  return <>{name.split(' ').map((w, i) => (
    <span key={i}>{i > 0 && ' '}<span className={w.includes('-') && w.length > 10 ? undefined : 'whitespace-nowrap'}>{w}</span></span>
  ))}</>
}

/** A tile's name under its icon: centred in a two-line box, so a one-line name sits level
 *  with the middle of a two-line one beside it. */
export function TileLabel({ name }: { name: ReactNode }) {
  return (
    <span className="w-full h-[28px] flex items-center justify-center">
      <span className="text-center text-label leading-[14px] line-clamp-2">{typeof name === 'string' ? <TileName name={name} /> : name}</span>
    </span>
  )
}

/** A choice as a tile: an icon over its name. `color` tints the icon (an
 *  operation's colour); `active` marks the one chosen. */
export function PickerTile({ icon, label, color, active = false, className, ...rest }: {
  icon: ReactNode
  label: ReactNode
  color?: string
  active?: boolean
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest}
      className={cx(TILE_CLS, tileLook(active), className)}>
      <span className={cx('flex flex-shrink-0 [&_svg]:size-5', !color && 'text-icon')} style={color ? { color } : undefined}>{icon}</span>
      <TileLabel name={label} />
    </button>
  )
}
