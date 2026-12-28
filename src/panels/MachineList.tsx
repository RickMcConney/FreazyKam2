// The machines of this browser: the list down the side of the Machines sheet, and the
// icon of the one in use. Choosing one puts it in use; there is only ever one to
// edit, the one in use.
import { useState } from 'react'
import { ChevronDown, CopyPlus, Import, Plus, Share, SlidersHorizontal, Trash2 } from 'lucide-react'
import ConfirmSettingsDialog from '../components/ConfirmSettingsDialog'
import ImportPreviewDialog from '../components/ImportPreviewDialog'
import { exportMachines, pickSectionFile } from '../io/settingsFile'
import type { SettingsFile } from '../io/settingsMerge'
import { useMachineStore } from '../machine/machineStore'
import { MACHINE_LOOK_LABEL, MachineIcon } from '../icons/MachineIcon'
import { MACHINE_LOOKS, machineLabel, useMachineLibraryStore, type MachineDef } from '../store/machineLibraryStore'
import { newMachine, switchBlocked, switchMachine } from '../store/machineSwitch'
import { useUIStore } from '../store/uiStore'
import { Button, cx, Menu, type MenuItem } from '../ui'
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
        <button className={sideBtn} onClick={exportMachines}
          title="Export all your machines to a .fkset file, with their own spindles and post-processors. Controller addresses and probe settings stay out of it">
          <Share size={15} className="text-icon" /> Export machines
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
    <Button icon={<Plus size={15} />} disabled={!!blocked} onClick={() => newMachine()} title={blocked ?? 'Add another machine, with settings of its own, and use it'}>
      Add machine
    </Button>
  )
}

/** Machines from a file, added beside the ones here. None of them is put in use, so it can be
 *  done while connected. */
export function ImportMachines() {
  const [importing, setImporting] = useState<SettingsFile | null>(null)
  return (
    <>
      <Button icon={<Import size={15} />} onClick={async () => { const f = await pickSectionFile('machines'); if (f) setImporting(f) }}
        title="Import machines from a .fkset file — added beside yours, never over them">
        Import
      </Button>
      {importing && <ImportPreviewDialog file={importing} sectionKey="machines" onClose={() => setImporting(null)} />}
    </>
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

/** The icon of the machine in use, before its name: a button that opens the others. */
export function MachineLookPicker() {
  const activeId = useMachineLibraryStore((s) => s.activeId)
  const look = useMachineLibraryStore((s) => s.machines.find((m) => m.id === s.activeId)?.look) ?? 'gantry'
  return (
    <Menu title={`Icon: ${MACHINE_LOOK_LABEL[look]}. Choose another to tell your machines apart`}
      buttonClassName="h-8 !gap-1 px-2 border border-default bg-raised"
      items={MACHINE_LOOKS.map((l) => ({
        label: MACHINE_LOOK_LABEL[l], icon: <MachineIcon look={l} size={18} />, note: l === look ? 'in use' : undefined,
        onSelect: () => useMachineLibraryStore.getState().setLook(activeId, l),
      }))}
      trigger={<><MachineIcon look={look} size={20} className="text-primary" /><ChevronDown size={14} className="text-icon" /></>} />
  )
}
