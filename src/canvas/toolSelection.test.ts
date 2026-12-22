import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { makesNew, picksExisting, startToolSelectionLink } from './toolSelection'
import { useUIStore } from '../store/uiStore'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'

const path = (id: string) => ({ id, name: id, d: 'M0 0 L1 0', visible: true }) as unknown as ImportedPath

describe('a tool that makes something new, and a selection of existing objects', () => {
  it('knows which tools make something new', () => {
    for (const t of ['circle', 'rectangle', 'text', 'pen']) expect(makesNew(t)).toBe(true)
    for (const t of ['select', 'stamp', 'measure', 'constrain', 'region', 'drill']) expect(makesNew(t)).toBe(false)
  })

  it('tells the user picking objects from a tool selecting what it made, or an edit', () => {
    const existed = new Set(['a', 'b'])
    expect(picksExisting(['a'], false, existed)).toBe(true)
    expect(picksExisting(['n', 'a'], false, existed)).toBe(true)
    expect(picksExisting(['n'], false, existed)).toBe(false) // the tool selects what it made
    expect(picksExisting(['a'], true, existed)).toBe(false) // undo, paste, delete: paths and selection together
    expect(picksExisting([], false, existed)).toBe(false) // emptied
  })

  describe('wired to the stores', () => {
    let stop: () => void
    beforeEach(() => {
      usePathsStore.setState({ paths: [path('a'), path('b')], selectedIds: [] })
      useUIStore.setState({ activeTool: 'select' })
      stop = startToolSelectionLink()
    })
    afterEach(() => stop())

    it('picking a shape tool drops the selection; Duplicate keeps it', () => {
      usePathsStore.getState().setSelectedIds(['a'])
      useUIStore.getState().setActiveTool('stamp')
      expect(usePathsStore.getState().selectedIds).toEqual(['a'])
      useUIStore.getState().setActiveTool('circle')
      expect(usePathsStore.getState().selectedIds).toEqual([])
    })

    it('selecting an existing object puts the tool down', () => {
      useUIStore.getState().setActiveTool('circle')
      usePathsStore.getState().setSelectedIds(['b'])
      expect(useUIStore.getState().activeTool).toBe('select')
      expect(usePathsStore.getState().selectedIds).toEqual(['b'])
    })

    it('the tool selecting what it just drew keeps it on, for the next one', () => {
      useUIStore.getState().setActiveTool('circle')
      usePathsStore.getState().addPaths([path('c')])
      usePathsStore.setState((s) => ({ paths: [...s.paths] })) // placing may edit before it selects
      usePathsStore.getState().selectPath('c')
      expect(useUIStore.getState().activeTool).toBe('circle')
      // and then picking an older object still puts it down
      usePathsStore.getState().setSelectedIds(['a'])
      expect(useUIStore.getState().activeTool).toBe('select')
    })
  })
})
