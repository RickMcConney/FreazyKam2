import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../cam/regenerate', () => ({
  regenerateAffectedMany: vi.fn(), regenerateAffected: vi.fn(), regenerateMany: vi.fn(),
  regenerateOperation: vi.fn(), regenerateAll: vi.fn(),
}))

import { buildExportPreflight } from '../cam/exportPreflight'
import { projectsOtherMachine, useMachineLibraryStore } from '../store/machineLibraryStore'
import { installMachineLibrary, newMachine, switchMachine } from '../store/machineSwitch'
import { useProjectStore } from '../store/projectStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { loadProject, newProject } from './projectLoad'
import { buildProjectData } from './projectSave'

const lib = () => useMachineLibraryStore.getState()
let off = () => {}
let big = '', small = ''
beforeEach(() => {
  useWorkpieceStore.setState(useWorkpieceStore.getInitialState(), true)
  useWorkpieceStore.setState({ machineName: 'Big' })
  useMachineLibraryStore.setState({ machines: [], activeId: '' })
  useProjectStore.setState({ machineId: null })
  off = installMachineLibrary()
  big = lib().activeId
  newMachine()
  small = lib().activeId
})
afterEach(() => off())

const saved = () => JSON.parse(JSON.stringify(buildProjectData()))

describe('the machine a project is for', () => {
  it('is the one in use when saved, by id and not by name', () => {
    switchMachine(big)
    const file = saved()
    expect(file.workpiece.machineId).toBe(big)
    expect(JSON.stringify(file)).not.toContain('"Big"')
  })

  it('is noted on opening, and never put in use', () => {
    switchMachine(big)
    const file = saved()
    switchMachine(small)
    loadProject(file)
    expect(lib().activeId).toBe(small)
    expect(projectsOtherMachine()?.id).toBe(big)
    expect(buildExportPreflight().warnings[0]).toMatchObject({ level: 'warn', switchTo: big })
    // Saved again as it is, it is still for the same machine.
    expect(saved().workpiece.machineId).toBe(big)
    switchMachine(big)
    expect(projectsOtherMachine()).toBeNull()
    expect(buildExportPreflight().warnings.some((w) => w.switchTo)).toBe(false)
  })

  it('says nothing for a machine that is not here, or a project from before', () => {
    const file = saved()
    loadProject({ ...file, workpiece: { ...file.workpiece, machineId: 'mch-friend' } })
    expect(projectsOtherMachine()).toBeNull()
    delete file.workpiece.machineId
    loadProject(file)
    expect(useProjectStore.getState().machineId).toBeNull()
  })

  it('is forgotten by New Project', () => {
    useProjectStore.getState().setMachineId(big)
    newProject()
    expect(useProjectStore.getState().machineId).toBeNull()
  })
})
