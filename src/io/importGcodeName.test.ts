import { describe, it, expect, vi, beforeEach } from 'vitest'
vi.mock('../cam/regenerate')
import { importFile } from './importFile'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useProjectStore } from '../store/projectStore'
import { useToolpathStore } from '../store/toolpathStore'

const open = async (name: string) => {
  importFile(new File(['G21 G90\nG0 X0 Y0\nG1 X10 F100\n'], name))
  await vi.waitFor(() => expect(useToolpathStore.getState().operations.some((o) => o.name === name.replace('.nc', ''))).toBe(true))
  await new Promise((r) => setTimeout(r, 0))
}
const nameNow = () => useProjectStore.getState().name

beforeEach(() => {
  useToolpathStore.setState({ operations: [] }); usePathsStore.setState({ paths: [] }); useProjectStore.setState({ name: 'Untitled Project' })
})

describe('opening a G-code file', () => {
  it('names an empty, untitled project after it, and a second file does not rename it', async () => {
    await open('box_T1.nc')
    expect(nameNow()).toBe('box_T1')
    await open('box_T2.nc')
    expect(nameNow()).toBe('box_T1')
  })
  it('leaves the name of a project with a drawing alone: its design is not that file', async () => {
    usePathsStore.setState({ paths: [{ id: 'p', name: 'p', d: 'M0,0 L1,0', visible: true, color: '#fff' } as ImportedPath] })
    await open('box_T1.nc')
    expect(nameNow()).toBe('Untitled Project')
    useProjectStore.setState({ name: 'box' })
    await open('box_T2.nc')
    expect(nameNow()).toBe('box')
  })
})
