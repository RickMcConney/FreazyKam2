// THE MACHINES: every router the user has, one of them in use.
//
// A machine is its profile (limits, stiffness, spindle, motion, axes), the post-processor it
// takes, and how to reach and probe it. Kept in this browser, never in a project.
//
// The machine IN USE is still read where it always was: workpieceStore, postProcessorStore and
// machineStore hold its working copy, and nothing that generates, simulates or exports knows of
// this list. machineSwitch.ts keeps the two together. `activeId` is stored here, WITH the list,
// so what one tab saves always fits together, whatever machine another tab has in use.

import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { pickKnown } from '../io/settingsMerge'
import { CONTROLLER_KEYS, useMachineStore, type ControllerSettings } from '../machine/machineStore'
import { uid } from '../uid'
import { pick } from '../util/pick'
import { normalizeCustomDial } from './spindle'
import { useProjectStore } from './projectStore'
import { useWorkpieceStore, type WorkpieceState } from './workpieceStore'

/** The machine's part of workpieceStore, as a settings file carries it. */
export const MACHINE_KEYS = [
  'machineName', 'tableLimitWidthMM', 'tableLimitHeightMM', 'tableLimitDepthMM',
  'machineRigidity', 'maxFeedMmMin', 'minSpindleRpm', 'maxSpindleRpm', 'spindleType', 'customDialRpm', 'autoFeedEnabled',
  'accelXYMmS2', 'accelZMmS2', 'rapidRateXYMmMin', 'maxRateZMmMin', 'maxRateADegMin', 'accelADegS2', 'junctionDeviationMM', 'machineXDir',
] as const

/** What each machine of the list has of that: its name stands beside it, and Auto Feeds is a
 *  choice about the job (project settings), the same whichever machine cuts it. */
const PROFILE_KEYS = MACHINE_KEYS.filter((k): k is Exclude<typeof MACHINE_KEYS[number], 'machineName' | 'autoFeedEnabled'> =>
  k !== 'machineName' && k !== 'autoFeedEnabled')
export type MachineProfile = Pick<WorkpieceState, typeof PROFILE_KEYS[number]>

/** The drawings a machine can be shown with (icons/MachineIcon). */
export const MACHINE_LOOKS = ['gantry', 'desktop', 'mill', 'rotary'] as const
export type MachineLook = typeof MACHINE_LOOKS[number]

export interface MachineDef {
  id: string
  /** Empty: unnamed, as a machine is until the user names it (it goes into the G-code). */
  name: string
  /** Its icon. Only the list has it: nothing that cuts asks what the machine looks like. */
  look: MachineLook
  settings: MachineProfile
  postProcessorId: string
  controller: ControllerSettings
}

export const profileOf = (w: WorkpieceState): MachineProfile => pick(w, PROFILE_KEYS)
export const controllerOf = (m: ControllerSettings): ControllerSettings => pick(m, CONTROLLER_KEYS)
export const machineLabel = (m: Pick<MachineDef, 'name'>): string => m.name || 'Unnamed machine'

/** A machine as FreazyKam comes with it. */
export function defaultMachine(): Omit<MachineDef, 'id'> {
  return {
    name: '', look: 'gantry', postProcessorId: 'fluidnc-mm',
    settings: profileOf(useWorkpieceStore.getInitialState()),
    controller: controllerOf(useMachineStore.getInitialState()),
  }
}

/** A machine as read from storage or a file: every field usable, one that is missing or of the
 *  wrong kind as it comes by default; null when it is not a machine at all. */
export function normalizeMachineDef(v: unknown): MachineDef | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.id !== 'string' || !o.id || !o.settings || typeof o.settings !== 'object') return null
  const d = defaultMachine()
  const settings: MachineProfile = { ...d.settings, ...pickKnown(d.settings, o.settings) }
  settings.customDialRpm = normalizeCustomDial(settings.customDialRpm)
  if (!['right', 'up', 'left', 'down'].includes(settings.machineXDir)) settings.machineXDir = d.settings.machineXDir
  const controller: ControllerSettings = { ...d.controller, ...pickKnown({ ...d.controller }, o.controller) }
  if (![0, 90, 180, 270].includes(controller.mapRotation)) controller.mapRotation = d.controller.mapRotation
  return {
    id: o.id, settings, controller,
    name: typeof o.name === 'string' ? o.name.trim() : '',
    look: MACHINE_LOOKS.find((l) => l === o.look) ?? d.look,
    postProcessorId: typeof o.postProcessorId === 'string' && o.postProcessorId ? o.postProcessorId : d.postProcessorId,
  }
}

interface MachineLibraryState {
  machines: MachineDef[]
  /** The machine in use. Changed by `switchMachine` (machineSwitch.ts), never by itself. */
  activeId: string
  /** Puts a machine in the list, without using it, and gives its id. */
  addMachine: (def: Omit<MachineDef, 'id'>) => string
  setLook: (id: string, look: MachineLook) => void
  /** Never the one in use, so never the last. */
  deleteMachine: (id: string) => void
}

export const useMachineLibraryStore = create<MachineLibraryState>()(
  persist(
    (set) => ({
      machines: [],
      activeId: '',
      addMachine: (def) => {
        const id = uid('mch')
        set((s) => ({ machines: [...s.machines, { ...structuredClone(def), id }] }))
        return id
      },
      setLook: (id, look) => set((s) => ({ machines: s.machines.map((m) => (m.id === id ? { ...m, look } : m)) })),
      deleteMachine: (id) => set((s) => (id === s.activeId ? s : { machines: s.machines.filter((m) => m.id !== id) })),
    }),
    {
      name: 'freazykam-machines',
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<MachineLibraryState>
        const machines = (Array.isArray(p.machines) ? p.machines : [])
          .map(normalizeMachineDef).filter((m): m is MachineDef => !!m)
        return { ...current, machines, activeId: typeof p.activeId === 'string' ? p.activeId : '' }
      },
    },
  ),
)

/** The names of the machines NOT in use that need this spindle or post-processor, which is then
 *  not to be deleted from under them; null when none does. */
export function neededBy(what: { spindle: string } | { post: string }, s = useMachineLibraryStore.getState()): string | null {
  const names = s.machines
    .filter((m) => m.id !== s.activeId && ('spindle' in what ? m.settings.spindleType === what.spindle : m.postProcessorId === what.post))
    .map(machineLabel)
  return names.length ? names.join(', ') : null
}

/** The machine the open project is for, when that is one of the user's and another is in use. */
export function projectsOtherMachine(
  projectMachineId = useProjectStore.getState().machineId, s = useMachineLibraryStore.getState(),
): MachineDef | null {
  if (!projectMachineId || projectMachineId === s.activeId) return null
  return s.machines.find((m) => m.id === projectMachineId) ?? null
}
