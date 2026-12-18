import { X } from 'lucide-react'

/** The × that closes a panel — one button for all of them, so it is the same size and in easy
 *  reach everywhere. Red, which nothing beside it in a header is, so it does not read as one more
 *  grey control. The padding is click area; the negative margin keeps it from making the
 *  header any taller. */
export default function CloseButton({ onClick, title = 'Close', className = '' }: {
  onClick: () => void
  title?: string
  className?: string
}) {
  return (
    <button type="button" onClick={onClick} title={title} aria-label={title}
      className={`shrink-0 p-1 -my-1 -mr-1 rounded text-red-600 dark:text-red-400 hover:text-white dark:hover:text-white hover:bg-red-600 dark:hover:bg-red-600 transition-colors ${className}`}>
      <X size={22} />
    </button>
  )
}
