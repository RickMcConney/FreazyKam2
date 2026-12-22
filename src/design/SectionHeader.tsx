// The head of a section of Design's panel (Properties, Objects, Program): one look for all,
// so the panel reads as a stack of like parts. A raised band with a clear line above it parts
// it from the section before; its label starts on the panel's one left edge (12 px, where the cards, the fields
// and the rows start too); the fold chevron sits at the right, before the section's own
// actions, so it does not push the label off that edge.
import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cx } from '../ui'

export function SectionHeader({ label, meta, trailing, open, onToggle, actions, first = false, ...rest }: {
  label: string
  /** What the section holds, after the label: a count, a name. */
  meta?: ReactNode
  /** A readout at the right of the label row, before the chevron: the program's time. */
  trailing?: ReactNode
  /** Folds: its state and its toggle. Left out, the section is always open and its head has
   *  no chevron (Properties, there whenever something is selected). */
  open?: boolean
  onToggle?: () => void
  /** Buttons at the right end: add, regenerate, close. */
  actions?: ReactNode
  /** No hairline above: the first section under the cards. */
  first?: boolean
} & React.HTMLAttributes<HTMLDivElement>) {
  const title = <>
    <span className="text-section uppercase text-secondary flex-shrink-0">{label}</span>
    {meta !== undefined && <span className="min-w-0 truncate text-label text-tertiary">{meta}</span>}
    <span className="flex-1" />
    {trailing}
  </>
  return (
    <div className={cx('h-10 flex items-center gap-1 pl-3 pr-2 flex-shrink-0', 'bg-raised', !first && 'border-t border-default')} {...rest}>
      {onToggle ? (
        <button type="button" onClick={onToggle} aria-expanded={open}
          title={open ? `Fold ${label.toLowerCase()}` : `Unfold ${label.toLowerCase()}`}
          className="group/sh flex-1 min-w-0 h-7 -ml-1.5 pl-1.5 pr-1 flex items-center gap-2 rounded-md hover:bg-hover text-left">
          {title}
          <ChevronDown size={14} className={cx('text-icon flex-shrink-0 transition-transform group-hover/sh:text-icon-strong', !open && '-rotate-90')} />
        </button>
      ) : <div className="flex-1 min-w-0 h-7 flex items-center gap-2">{title}</div>}
      {actions}
    </div>
  )
}
