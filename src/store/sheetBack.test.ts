import { describe, it, expect, beforeEach } from 'vitest'
import { useUIStore, openForm } from './uiStore'

const ui = () => useUIStore.getState()

describe('a sheet opened from another', () => {
  beforeEach(() => useUIStore.setState({ sheet: null, sheetBack: null }))

  it('goes back to the one it was opened from when closed', () => {
    ui().setSheet('project')
    ui().openLibrary('materials')
    expect(ui().sheet).toBe('tools')
    ui().closeSheet()
    expect(ui().sheet).toBe('project')
    ui().closeSheet()
    expect(ui().sheet).toBeNull()
  })

  it('closes all the way when opened on its own', () => {
    ui().openLibrary('tools')
    ui().closeSheet()
    expect(ui().sheet).toBeNull()
  })

  it('forgets the way back when a form puts the sheets away', () => {
    ui().setSheet('project')
    ui().setSheet('machine')
    openForm('tiling')
    expect(ui().sheet).toBeNull()
    expect(ui().sheetBack).toBeNull()
  })
})
