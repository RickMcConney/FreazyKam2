// The head every inspector panel wears (a form, Properties, Constrain, Stock, Job): what
// it is, what it works on, the way back to where it was opened from, and the way out. One
// head for all, so a panel never has to be learnt on its own.
import type { ReactNode } from 'react'
import { ChevronLeft, X } from 'lucide-react'
import { IconButton } from '../ui'

export function PanelHeader({ title, subtitle, onClose, onBack, backLabel, lead, aside }: {
  title: ReactNode
  subtitle?: ReactNode
  /** The way out; left out where the panel is the step's standing one. */
  onClose?: () => void
  /** Back to the tool list's group this was chosen from. */
  onBack?: () => void
  backLabel?: string
  /** A mark in front of the title: a form's operation tile. */
  lead?: ReactNode
  /** At the right edge, before the ×: a long title is cut short rather than run under it. */
  aside?: ReactNode
}) {
  return (
    <header className="flex items-center gap-2.5 h-14 px-4 border-b border-subtle flex-shrink-0">
      {onBack && (
        <IconButton label={backLabel ?? 'Back'} size={28} onClick={onBack} className="-ml-1.5">
          <ChevronLeft size={16} />
        </IconButton>
      )}
      {lead}
      <div className="min-w-0 flex-1">
        <h2 className="text-title text-primary truncate">{title}</h2>
        {subtitle && <p className="text-label text-tertiary truncate">{subtitle}</p>}
      </div>
      {aside}
      {onClose && <IconButton label="Close (Esc)" size={28} onClick={onClose}><X size={16} /></IconButton>}
    </header>
  )
}

/** The mark in front of a head's title: what is open, on a tile tinted with its colour. */
export function HeadTile({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="w-8 h-8 rounded-[7px] flex items-center justify-center flex-shrink-0 [&>svg]:w-4 [&>svg]:h-4"
      style={{ color, background: `color-mix(in srgb, ${color} 18%, transparent)` }}>
      {children}
    </span>
  )
}
