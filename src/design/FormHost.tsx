// THE FORM HOST of the Design step: the one MachinePanel, which takes every request to open a
// form (tool list, menus by the part, program rows, shortcuts) and shows the open one. It shows on the side
// the form was started from (uiStore formSide): in the start panel on the left for something
// new chosen in the tool list, in the right panel for an existing operation or path.
//
// MachinePanel must stay mounted while the step lasts: unmounting it closes the form
// (its cleanup clears machineFormActive), and moving it between two places in the React tree
// would unmount it. So it renders, through a portal, into one element of its own, and a
// FormSlot moves that element to where the form shows. The element is the same throughout, so
// the panel and what is typed in it never notice the move.
import { memo, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import MachinePanel from '../panels/MachinePanel'

let el: HTMLDivElement | null = null
function hostEl(): HTMLDivElement {
  if (!el) {
    el = document.createElement('div')
    el.className = 'flex-1 min-h-0 flex flex-col overflow-hidden'
  }
  return el
}

/** The form host itself: mount it once, where it stays for the whole Design step. */
export const FormHost = memo(function FormHost() {
  return createPortal(<MachinePanel fill menu={false} />, hostEl())
})

/** Where the open form shows: the host's element is moved in here while this is mounted. */
export function FormSlot({ className }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const slot = ref.current
    const host = hostEl()
    if (!slot) return
    slot.appendChild(host)
    return () => { if (host.parentNode === slot) slot.removeChild(host) }
  }, [])
  return <div ref={ref} className={className ?? 'flex-1 min-h-0 flex flex-col overflow-hidden'} />
}
