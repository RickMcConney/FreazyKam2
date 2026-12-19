// The head of a side panel that something opened (Setup, Add toolpath): its title, what it
// is for, and the way back.
import { X } from 'lucide-react'
import { IconButton } from '../ui'

export function PanelHeader({ title, subtitle, onClose }: { title: string; subtitle?: string; onClose: () => void }) {
  return (
    <header className="flex items-center gap-3 h-14 px-4 border-b border-subtle flex-shrink-0">
      <div className="min-w-0 flex-1">
        <h2 className="text-title text-primary truncate">{title}</h2>
        {subtitle && <p className="text-label text-tertiary truncate">{subtitle}</p>}
      </div>
      <IconButton label="Close" size={28} onClick={onClose}><X size={16} /></IconButton>
    </header>
  )
}
