// The search field, the list it filters and the arrow keys, for the font picker's two lists.
import { Fragment, useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Search } from 'lucide-react'

export interface FontMenuItem { id: string; label: string; aside?: ReactNode }
export interface FontMenuGroup { title: string; items: FontMenuItem[] }

interface Props {
  groups: FontMenuGroup[]
  query: string
  onQuery: (q: string) => void
  placeholder: string
  /** The item under the pointer or the arrow keys: the one previewed, and the one Enter takes. */
  current: string | null
  onCurrent: (id: string) => void
  selected?: string
  onChoose: (id: string) => void
  onClose: () => void
  maxHeight: number
  /** Under the last item. */
  note?: ReactNode
}

export function FontMenu({ groups, query, onQuery, placeholder, current, onCurrent, selected, onChoose, onClose, maxHeight, note }: Props) {
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const shown = groups.flatMap((g) => g.items)

  // The option the keys are on stays in sight; one under the pointer already is.
  const optionId = (id: string) => `${listId}-${id.replace(/\W/g, '-')}`
  const reveal = (id: string | undefined) => {
    if (id) listRef.current?.querySelector(`#${CSS.escape(optionId(id))}`)?.scrollIntoView({ block: 'nearest' })
  }
  useEffect(() => { reveal(selected) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (shown.length === 0) return
      const at = shown.findIndex((f) => f.id === current)
      const next = shown[(at + (e.key === 'ArrowDown' ? 1 : at < 0 ? 0 : -1) + shown.length) % shown.length].id
      onCurrent(next)
      reveal(next)
    } else if (e.key === 'Enter') {
      if (current && shown.some((f) => f.id === current)) onChoose(current)
    } else if (e.key === 'Escape') {
      onClose()
    } else if (e.key === 'Tab') {
      onClose()
      return
    } else return
    e.preventDefault()
    // The app's own keys: Escape would put the Text tool down as well.
    e.nativeEvent.stopPropagation()
  }

  return <>
    <div className="flex items-center gap-1.5 px-2 py-1.5 border-b border-subtle">
      <Search size={14} className="text-icon flex-shrink-0" aria-hidden />
      <input
        autoFocus type="text" value={query} onChange={(e) => onQuery(e.target.value)} onKeyDown={onKeyDown}
        placeholder={placeholder}
        role="combobox" aria-label="Search fonts" aria-expanded aria-controls={listId}
        aria-activedescendant={current ? optionId(current) : undefined}
        className="flex-1 min-w-0 bg-transparent text-body text-primary outline-none"
      />
    </div>

    <div ref={listRef} id={listId} role="listbox" aria-label="Fonts" className="overflow-y-auto" style={{ maxHeight }}>
      {shown.length === 0 && <p className="px-2 py-2 text-body text-secondary">No font matches.</p>}
      {groups.map((g) => (
        <Fragment key={g.title}>
          <p className="px-2 pt-2 pb-0.5 text-label font-medium text-secondary">{g.title}</p>
          {g.items.map((f) => (
            <div key={f.id} className="relative">
              <button
                id={optionId(f.id)}
                type="button" role="option" aria-selected={f.id === selected} tabIndex={-1}
                onMouseMove={() => { if (current !== f.id) onCurrent(f.id) }}
                onClick={() => onChoose(f.id)}
                className={[
                  'w-full px-2 py-1 text-body text-left',
                  f.id === selected
                    ? 'bg-tint-select-bg text-tint-select-fg'
                    : f.id === current ? 'bg-raised text-primary' : 'text-primary',
                  f.id === current ? 'outline outline-1 -outline-offset-1 outline-tint-select-fg' : '',
                ].join(' ')}
              >
                {f.label}
              </button>
              {f.aside}
            </div>
          ))}
        </Fragment>
      ))}
      {note && <p className="px-2 py-2 text-label text-secondary">{note}</p>}
    </div>
  </>
}
