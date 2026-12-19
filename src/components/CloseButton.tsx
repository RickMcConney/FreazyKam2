import { X } from 'lucide-react'

/** The × that closes a panel — one button for all of them, so it is the same size and in easy
 *  reach everywhere. Neutral, as every other icon button in the interface: colour is kept
 *  for what the machine cuts. The negative margin keeps it from making the header taller. */
export default function CloseButton({ onClick, title = 'Close', className = '' }: {
  onClick: () => void
  title?: string
  className?: string
}) {
  return (
    <button type="button" onClick={onClick} title={title} aria-label={title}
      className={`shrink-0 w-7 h-7 -my-1 -mr-1 flex items-center justify-center rounded-md text-icon hover:bg-hover hover:text-icon-strong transition-colors ${className}`}>
      <X size={16} />
    </button>
  )
}
