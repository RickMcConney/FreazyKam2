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

describe('the tool list on first open', () => {
  const all = ['draw', 'pathtools', 'toolpaths', 'holddown', 'job']

  it('has every group open', () => {
    expect(useUIStore.getInitialState().railOpenGroups).toEqual(all)
  })

  it('opens every group once for settings stored before that was the default', () => {
    const s = migrateUI({ railOpenGroups: ['draw'], railMode: 'draw' }, 3)
    expect(s.railOpenGroups).toEqual(all)
  })

  it('drops the shapes and parts groups, keeping Draw open for who had one open', () => {
    expect(migrateUI({ railOpenGroups: ['shapes', 'toolpaths'], railMode: 'draw' }, 4).railOpenGroups).toEqual(['draw', 'toolpaths'])
    expect(migrateUI({ railOpenGroups: ['job'], railMode: 'draw' }, 4).railOpenGroups).toEqual(['job'])
  })
})
