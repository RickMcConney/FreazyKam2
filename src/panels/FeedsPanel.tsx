// Feeds & speeds, in a window: one toolpath's override of what its bits run at, with the chip it
// makes. It stood in every tool's box of every operation form, the tallest thing there and the
// least used, among settings that need a Regenerate, which this does not. The form keeps a line of
// it (ToolSection's `feedsOf`), which opens this.
//
// NON-MODAL, like the clock's readout: it stays up beside the form, and moves on to the next
// toolpath whose form is opened. Its subject is the operation, never the form, so it stays when
// the form is closed.
import { useEffect } from 'react'
import { GripHorizontal } from 'lucide-react'
import CloseButton from '../components/CloseButton'
import { ICON } from '../theme'
import { FeedsEditor } from '../design/OpReadouts'
import { feedCuts, overrideReaches } from '../ops/feedOverride'
import { batchOf, useToolpathStore } from '../store/toolpathStore'
import { useToolStore } from '../store/toolStore'
import { useUIStore } from '../store/uiStore'
import { helpAttr } from '../help/helpTopics'
import { Segmented } from '../ui'
import { useDraggablePanel } from './useDraggablePanel'

// Beside the form of an operation opened from the Program, which is on the right.
const INITIAL_POS = { right: 444, top: 120 }

export default function FeedsPanel() {
  const subject = useUIStore((s) => s.feedsFor)
  // Not over the machine's controls: a running job has overrides of its own there.
  const machine = useUIStore((s) => s.step === 'machine')
  return subject && !machine ? <FeedsWindow subject={subject} /> : null
}

function FeedsWindow({ subject }: { subject: { opId: string; roughing?: boolean } }) {
  const operations = useToolpathStore((s) => s.operations)
  const tools = useToolStore((s) => s.tools)
  const editOpId = useUIStore((s) => s.editOpId)
  const reopening = useUIStore((s) => s.requestEditOpId !== null)
  const panel = useDraggablePanel(INITIAL_POS)
  const show = (feedsFor: { opId: string; roughing?: boolean } | null) => useUIStore.setState({ feedsFor })
  const op = operations.find((o) => o.id === subject.opId)

  // Another toolpath's form was opened: on to that one. The other half of the same one stays put.
  useEffect(() => {
    const edited = operations.find((o) => o.id === editOpId)
    if (edited && !(op && batchOf(edited, operations).includes(op))) show({ opId: edited.id })
  }, [editOpId]) // eslint-disable-line react-hooks/exhaustive-deps
  // Its operation is gone. A Regenerate may have dropped it and be reopening the form on another.
  useEffect(() => {
    if (op || reopening) return
    const edited = operations.find((o) => o.id === editOpId)
    show(edited ? { opId: edited.id } : null)
  }, [op, reopening]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!op) return null
  const cuts = feedCuts(op, operations)
  const same = overrideReaches(op, operations)
  const at = Math.max(0, cuts.findIndex((c) => c.roughing === !!subject.roughing && same.includes(c.op)))
  const cut = cuts[at]
  const tool = tools.find((t) => t.id === cut?.toolId)

  return (
    <div className="fixed z-40 w-[21rem] max-w-[calc(100vw-2rem)] rounded-lg shadow-2xl border border-default bg-panel"
      style={panel.style} role="region" aria-label="Feeds and speeds" {...helpAttr('feeds-speeds')}>
      <div className="flex items-center gap-2 px-3 py-2 border-b border-default cursor-move select-none touch-none"
        onPointerDown={panel.onHeaderPointerDown}>
        <GripHorizontal size={ICON.sm} className="text-secondary flex-shrink-0" />
        <span className="flex-1 min-w-0 flex flex-col">
          <span className="text-body font-semibold text-primary">Feeds &amp; speeds</span>
          <span className="truncate text-[11px] text-tertiary" title={op.name}>{op.name}</span>
        </span>
        <CloseButton onClick={() => show(null)} />
      </div>
      <div className="p-3 max-h-[70vh] overflow-y-auto flex flex-col gap-3">
        {cuts.length > 1 && (
          <Segmented className="self-start max-w-full overflow-x-auto" size="sm" value={String(at)}
            options={cuts.map((c, i) => ({ value: String(i), label: c.label, title: tools.find((t) => t.id === c.toolId)?.name }))}
            onChange={(v) => { const c = cuts[Number(v)]; show({ opId: c.op.id, roughing: c.roughing }) }} />
        )}
        {tool
          // A fresh one per bit: a slider let go half-way belongs to the bit it was dragged for.
          ? <FeedsEditor key={`${cut.op.id}|${cut.roughing}`} op={cut.op} tool={tool} roughing={cut.roughing} />
          : <p className="text-body text-warn">Its tool is no longer in the library.</p>}
      </div>
    </div>
  )
}
