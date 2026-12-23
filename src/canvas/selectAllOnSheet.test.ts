import { describe, it, expect, beforeEach } from 'vitest'
import { selectAllOnSheet } from './useSheets'
import { useUIStore } from '../store/uiStore'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { useToolpathStore } from '../store/toolpathStore'

// A 10 mm square with its corner at (x, y).
const square = (id: string, x: number, y: number, extra: Partial<ImportedPath> = {}) =>
  ({ id, name: id, d: `M${x} ${y} L${x + 10} ${y} L${x + 10} ${y + 10} L${x} ${y + 10} Z`, visible: true, ...extra }) as unknown as ImportedPath

describe('Select all: everything on the current sheet', () => {
  beforeEach(() => {
    useWorkpieceStore.setState({ widthMM: 300, heightMM: 200, doubleSided: null, tiling: null })
    useToolpathStore.setState({ operations: [] })
    useUIStore.setState({ activeSheet: { col: 0, row: 0 } })
  })

  it('selects every shown path when there is one sheet, and not a hidden one', () => {
    usePathsStore.setState({ paths: [square('a', 10, 10), square('b', -50, 250), square('h', 20, 20, { visible: false })], selectedIds: [] })
    selectAllOnSheet()
    expect(usePathsStore.getState().selectedIds).toEqual(['a', 'b'])
  })

  it('selects only the paths on the sheet the canvas bar shows', () => {
    // The second sheet is right of the stock: x from 300 + 50.
    usePathsStore.setState({ paths: [square('a', 10, 10), square('b', 400, 10), square('c', 450, 50)], selectedIds: [] })
    selectAllOnSheet()
    expect(usePathsStore.getState().selectedIds).toEqual(['a'])
    useUIStore.setState({ activeSheet: { col: 1, row: 0 } })
    selectAllOnSheet()
    expect(usePathsStore.getState().selectedIds).toEqual(['b', 'c'])
  })
})
