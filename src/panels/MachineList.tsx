// The machines of this browser: the list down the side of the Machine profile sheet, and the
// icon of the one in use. Choosing one puts it in use; there is only ever one to
// edit, the one in use.
import { useState } from 'react'
import { CopyPlus, Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import ConfirmSettingsDialog from '../components/ConfirmSettingsDialog'
import { useMachineStore } from '../machine/machineStore'
import { MACHINE_LOOK_LABEL, MachineIcon } from '../icons/MachineIcon'
import { MACHINE_LOOKS, machineLabel, useMachineLibraryStore, type MachineDef } from '../store/machineLibraryStore'
import { newMachine, switchBlocked, switchMachine } from '../store/machineSwitch'
import { useUIStore } from '../store/uiStore'
import { cx, IconButton, type MenuItem } from '../ui'
import { sideBtn } from './libraryParts'

export function MachineList() {
  const { machines, activeId, deleteMachine } = useMachineLibraryStore()
  const blocked = switchBlocked(useMachineStore((s) => s.link))
  const [deleting, setDeleting] = useState<MachineDef | null>(null)
  // One machine is nothing to choose from; AddMachine, in the sheet's head, adds the second.
  if (machines.length < 2) return null
  return (
    <aside className="w-[210px] flex-shrink-0 flex flex-col border-r border-subtle bg-app" aria-label="Machines">
      {deleting && (
        <ConfirmSettingsDialog title={`Delete ${machineLabel(deleting)}?`} confirmLabel="Delete"
          intro="Its spindle and post-processor stay in your libraries."
          groups={[{ heading: 'Deleted with it', items: ['Limits, rigidity and motion', 'Controller address and probe settings'], tone: 'remove' }]}
          onClose={() => setDeleting(null)} onConfirm={() => deleteMachine(deleting.id)} />
      )}
      <div className="px-4 pt-4 pb-2 text-section uppercase text-tertiary">Machines</div>
      <div className="flex-1 min-h-0 overflow-y-auto px-2 space-y-0.5">
        {machines.map((m) => {
          const on = m.id === activeId
          const name = machineLabel(m)
          return (
            <div key={m.id} className={cx('group flex items-center h-8 rounded-md text-body', on ? 'bg-hover text-primary font-medium' : 'text-secondary hover:bg-hover/60')}>
              <button type="button" aria-pressed={on} disabled={!on && !!blocked} onClick={() => switchMachine(m.id)}
                title={on ? `${name}: in use` : blocked ?? `Use ${name}`}
                className="flex-1 min-w-0 h-full flex items-center gap-2 pl-2.5 text-left disabled:opacity-50">
                <MachineIcon look={m.look} size={18} className="text-icon flex-shrink-0" />
                <span className="flex-1 truncate">{name}</span>
                {on && <span className="pr-2.5 text-label font-normal text-tint-ok-text">in use</span>}
              </button>
              {!on && (
                <button type="button" aria-label={`Delete ${name}`} title={`Delete ${name}`}
                  onClick={() => setDeleting(m)}
                  className="p-1.5 mr-1 rounded text-icon opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-danger">
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          )
        })}
      </div>
      <p className="px-4 py-3 text-label text-tertiary">
        {blocked ? `${blocked}.` : 'Each machine also keeps its own post-processor, limit switches and probe settings.'}
      </p>
      <div className="p-3 pt-0">
        <button className={sideBtn} disabled={!!blocked} onClick={() => newMachine()} title="Add a machine with the default settings, and use it">
          <Plus size={15} className="text-icon" /> New machine
        </button>
        <button className={sideBtn} disabled={!!blocked} onClick={() => newMachine(true)} title="Add a copy of the machine in use, and use it">
          <CopyPlus size={15} className="text-icon" /> Duplicate
        </button>
      </div>
    </aside>
  )
}

/** The way to a second machine, while there is one and so no list. */
export function AddMachine() {
  const one = useMachineLibraryStore((s) => s.machines.length < 2)
  const blocked = switchBlocked(useMachineStore((s) => s.link))
  if (!one) return null
  return (
    <button type="button" disabled={!!blocked} onClick={() => newMachine()} title={blocked ?? 'Add another machine, with settings of its own, and use it'}
      className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-default text-body text-secondary hover:bg-hover hover:text-primary disabled:opacity-50">
      <Plus size={15} className="text-icon" />Add machine
    </button>
  )
}

/** The menu a machine is chosen from, wherever one can be. */
export function useMachineMenu(choose: (id: string) => void = switchMachine): MenuItem[] {
  const { machines, activeId } = useMachineLibraryStore()
  const blocked = switchBlocked(useMachineStore((s) => s.link))
  return [
    { kind: 'label', label: blocked ? 'Disconnect to change machine' : 'Machine' },
    ...machines.map((m): MenuItem => ({
      kind: 'item', label: machineLabel(m), icon: <MachineIcon look={m.look} size={16} />, note: m.id === activeId ? 'in use' : m.controller.address,
      disabled: m.id !== activeId && !!blocked, onSelect: () => choose(m.id),
    })),
    { kind: 'separator' },
    { kind: 'item', label: 'Manage machines…', icon: <SlidersHorizontal size={16} />, onSelect: () => useUIStore.getState().setSheet('machine') },
  ]
}

/** The icon of the machine in use, chosen beside its name. */
export function MachineLookPicker() {
  const activeId = useMachineLibraryStore((s) => s.activeId)
  const look = useMachineLibraryStore((s) => s.machines.find((m) => m.id === s.activeId)?.look)
  return (
    <span className="flex gap-0.5" role="group" aria-label="Machine icon">
      {MACHINE_LOOKS.map((l) => (
        <IconButton key={l} label={`Icon: ${MACHINE_LOOK_LABEL[l]}`} size={32} active={l === look} aria-pressed={l === look}
          onClick={() => useMachineLibraryStore.getState().setLook(activeId, l)}>
          <MachineIcon look={l} size={20} />
        </IconButton>
      ))}
    </span>
  )
}
