// The list of machines and the stores that hold the one in use, kept together. Apart from both,
// so neither has to import the other (as spindleMigrate.ts is).
//
//   starting, switching:  the list -> the stores
//   any edit:             the stores -> the list's entry for the machine in use

import { rotaryBox } from '../cam/rotary'
import { useMachineStore } from '../machine/machineStore'
import {
  controllerOf, defaultMachine, machineLabel, profileOf, useMachineLibraryStore, type MachineDef,
} from './machineLibraryStore'
import { usePostProcessorStore } from './postProcessorStore'
import { isBuiltinSpindle, spindleInfo, spindleRpmRange } from './spindle'
import { migrateCustomSpindle } from './spindleMigrate'
import { librarySpindle } from './spindleStore'
import { useUIStore } from './uiStore'
import { useWorkpieceStore } from './workpieceStore'

/** The machine in use, as the stores have it now. */
export function machineNow(): Omit<MachineDef, 'id'> {
  const w = useWorkpieceStore.getState()
  const { machines, activeId } = useMachineLibraryStore.getState()
  return {
    name: w.machineName,
    look: machines.find((m) => m.id === activeId)?.look ?? defaultMachine().look,
    settings: profileOf(w),
    postProcessorId: usePostProcessorStore.getState().activeId,
    controller: controllerOf(useMachineStore.getState()),
  }
}

// Set while a machine is being put into the stores, one after the other: half of it is not an edit.
let applying = false

function keepUp(): void {
  if (applying) return
  const { machines, activeId } = useMachineLibraryStore.getState()
  const i = machines.findIndex((m) => m.id === activeId)
  if (i < 0) return
  const now: MachineDef = { id: activeId, ...machineNow() }
  const { id, name, look, settings, postProcessorId, controller } = machines[i]
  if (JSON.stringify({ id, name, look, settings, postProcessorId, controller }) === JSON.stringify(now)) return
  useMachineLibraryStore.setState({ machines: machines.map((m, j) => (j === i ? now : m)) })
}

/** Puts a machine into the stores. Says what it needs that is not here any more; what the stores
 *  had stays in its place. */
function apply(m: MachineDef): string[] {
  const missing: string[] = []
  applying = true
  try {
    const w = useWorkpieceStore.getState()
    const post = usePostProcessorStore.getState()
    if (!post.profiles.some((p) => p.id === m.postProcessorId)) missing.push(`post-processor (now ${post.getActiveProfile().name})`)
    else if (post.activeId !== m.postProcessorId) post.setActiveId(m.postProcessorId)

    const next = { ...m.settings }
    if (!isBuiltinSpindle(next.spindleType) && !librarySpindle(next.spindleType)) {
      next.spindleType = w.spindleType
      next.customDialRpm = w.customDialRpm
      missing.push(`spindle (now ${spindleInfo(w.spindleType).label})`)
    }
    // The spindle may have been edited while another machine was in use.
    const range = spindleRpmRange(next.spindleType, next.customDialRpm)
    if (range) {
      next.maxSpindleRpm = Math.min(Math.max(next.maxSpindleRpm, range.min), range.max)
      next.minSpindleRpm = Math.min(Math.max(next.minSpindleRpm, range.min), next.maxSpindleRpm)
    }
    // At once, so what depends on it is generated again once. A bar lies along a machine axis
    // and turns with it, as in setMachineXDir.
    useWorkpieceStore.setState({
      ...next, machineName: m.name,
      ...(w.rotary && w.machineXDir !== next.machineXDir ? rotaryBox(w.rotary, next.machineXDir) : {}),
    })
  } finally { applying = false }
  return missing
}

/** Why the machine cannot be changed now, or null. A live link is to the machine in use. */
export const switchBlocked = (link = useMachineStore.getState().link): string | null =>
  link === 'disconnected' ? null : 'Disconnect from this machine before choosing another'

/** Use another machine of the list. False, after saying why, when that cannot be. */
export function switchMachine(id: string): boolean {
  const { machines, activeId } = useMachineLibraryStore.getState()
  const m = machines.find((x) => x.id === id)
  if (!m) return false
  if (id === activeId) return true
  const ui = useUIStore.getState()
  const blocked = switchBlocked()
  if (blocked) { ui.showStatus(`${blocked}.`, 'warn'); return false }
  keepUp()
  const missing = apply(m)
  // With the stores its own: from here on an edit is this machine's.
  applying = true
  try {
    useMachineStore.getState().changeController(m.controller)
    useMachineLibraryStore.setState({ activeId: id })
  } finally { applying = false }
  migrateCustomSpindle()
  keepUp()
  if (missing.length) ui.showStatus(`Now using ${machineLabel(m)}, but its ${missing.join(' and its ')} is no longer here. Check the machine profile before you cut.`, 'warn')
  else ui.showStatus(`Now using ${machineLabel(m)}.`, 'info')
  return true
}

/** A new machine with the default settings, or a copy of the one in use; in use from then on. */
export function newMachine(copy = false): void {
  const blocked = switchBlocked()
  if (blocked) { useUIStore.getState().showStatus(`${blocked}.`, 'warn'); return }
  const from = copy ? machineNow() : defaultMachine()
  // The default post-processor can have been deleted.
  if (!usePostProcessorStore.getState().profiles.some((p) => p.id === from.postProcessorId)) {
    from.postProcessorId = usePostProcessorStore.getState().getActiveProfile().id
  }
  const base = copy ? `${from.name || 'Machine'} copy` : 'New machine'
  const taken = new Set(useMachineLibraryStore.getState().machines.map((m) => m.name))
  let name = base
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`
  switchMachine(useMachineLibraryStore.getState().addMachine({ ...from, name }))
}

/** Once, at start: the machine this browser had before there was a list becomes its first, as it
 *  is; after that the list says what the stores should hold. Then every edit is kept. */
export function installMachineLibrary(): () => void {
  const lib = useMachineLibraryStore.getState()
  const active = lib.machines.find((m) => m.id === lib.activeId) ?? lib.machines[0]
  if (!active) {
    useMachineLibraryStore.setState({ activeId: lib.addMachine(machineNow()) })
  } else {
    const missing = apply(active)
    useMachineStore.setState(active.controller)
    useMachineLibraryStore.setState({ activeId: active.id })
    if (missing.length) useUIStore.getState().showStatus(`${machineLabel(active)}: its ${missing.join(' and its ')} is no longer here. Check the machine profile before you cut.`, 'warn')
    keepUp()
  }
  const offs = [useWorkpieceStore.subscribe(keepUp), usePostProcessorStore.subscribe(keepUp), useMachineStore.subscribe(keepUp)]
  return () => { for (const off of offs) off() }
}
