import { describe, it, expect, beforeEach } from 'vitest'
import { useUIStore, migrateUI } from './uiStore'


const ui = () => useUIStore.getState()

describe('switching the tool list between Draw and CAM', () => {
  beforeEach(() => useUIStore.setState({ railMode: 'draw', moveLocked: false, moveLockedBeforeCam: null, projectTab: 'objects' }))

  it('locks dragging in CAM and puts the lock back as it was in Draw', () => {
    ui().setRailMode('cam')
    expect(ui().moveLocked).toBe(true)
    ui().setRailMode('draw')
    expect(ui().moveLocked).toBe(false)
  })

  it('shows the Program in CAM and the Objects in Draw', () => {
    ui().setRailMode('cam')
    expect(ui().projectTab).toBe('program')
    ui().setRailMode('draw')
    expect(ui().projectTab).toBe('objects')
  })

  it('leaves the tab alone when the half does not change', () => {
    ui().setRailMode('cam')
    ui().setProjectTab('objects')
    ui().setRailMode('cam')
    ui().showRailGroup('holddown')
    expect(ui().projectTab).toBe('objects')
  })

  it('starts on Objects, with the tool list on Draw', () => {
    expect(useUIStore.getInitialState().projectTab).toBe('objects')
    expect(useUIStore.getInitialState().railMode).toBe('draw')
  })

  it('follows a group opened in the other half, as a shortcut does', () => {
    ui().showRailGroup('toolpaths')
    expect(ui().railMode).toBe('cam')
    expect(ui().projectTab).toBe('program')
  })
})

describe('settings stored when the tool list\'s groups could fold', () => {
  it('drops which groups were open and keeps the rest', () => {
    const s = migrateUI({ railOpenGroups: ['draw'], railMode: 'cam', railView: 'list' }, 5)
    expect(s).toEqual({ railMode: 'cam', railView: 'list' })
  })
})
