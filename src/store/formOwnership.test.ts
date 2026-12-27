// Who may put an open form away, and what happens when the user says no.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { goDesign, markFormDirty, openForm, useUIStore } from './uiStore'
import { usePathsStore, type ImportedPath } from './pathsStore'
import { useToolpathStore, type AnyOperation } from './toolpathStore'
import { openOperation } from '../design/OpTags'
import { openHoldDown } from '../design/openHoldDown'
import { activateChip, type ObjectChip } from '../panels/objectChips'
import { completeDxfImport, showImported } from '../io/importFile'

const ui = () => useUIStore.getState()
const confirm = vi.fn<() => boolean>()
const path = (id: string) => ({ id, name: id, d: 'M 0 0 L 9 0 L 9 9 Z', visible: true, color: '#fff' }) as ImportedPath
const op = { id: 'op2', name: 'Op', type: 'profile', pathId: 'b', toolId: 't', segments: [], status: 'done', visible: true, color: '#fff' } as unknown as AnyOperation
/** A form open with a change in it. */
const changed = (over = {}) => useUIStore.setState({ machineFormActive: true, formDirty: true, openFormId: 'pocket', editOpId: null, ...over })

beforeEach(() => {
  confirm.mockReset().mockReturnValue(false)
  vi.stubGlobal('window', { confirm })
  usePathsStore.setState({ paths: [path('a'), path('b')], selectedIds: ['a'] })
  useToolpathStore.setState({ operations: [op] })
  useUIStore.setState({ step: 'design', sheet: null, machineFormActive: false, formDirty: false, formSide: 'left', openFormId: null, editOpId: null, requestEditOpId: null, requestMachineForm: null, activeTool: 'select' })
})
afterEach(() => vi.unstubAllGlobals())

describe('opening something over a changed form', () => {
  const chip = { key: 'b', label: 'b', pathIds: ['b'], family: 'path' } as unknown as ObjectChip
  for (const [what, open] of [['an operation', () => openOperation(op)], ['a chip', () => activateChip(chip)]] as const) {
    it(`asks before ${what}, and Cancel leaves the form and its selection as they were`, () => {
      changed()
      open()
      expect(confirm).toHaveBeenCalledTimes(1)
      expect([ui().machineFormActive, ui().formDirty, ui().requestEditOpId, usePathsStore.getState().selectedIds]).toEqual([true, true, null, ['a']])
    })
  }
  it('opens the operation when the user lets the form go, asked once', () => {
    confirm.mockReturnValue(true)
    changed()
    openOperation(op)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect([ui().requestEditOpId, usePathsStore.getState().selectedIds]).toEqual(['op2', ['b']])
  })
  it('asks before a new Profile takes the place of a changed one being edited, not of a new one', () => {
    changed({ openFormId: 'profile', editOpId: 'op2' })
    openForm('profile')
    expect([confirm.mock.calls.length, ui().requestMachineForm]).toEqual([1, null])
    changed({ openFormId: 'profile' })
    openForm('profile')
    expect([confirm.mock.calls.length, ui().requestMachineForm]).toEqual([1, 'profile'])
  })
})

describe('going to Design from Simulate for something', () => {
  it('opens nothing after Cancel, and asks once', () => {
    for (const open of [() => openForm('profile', undefined, 'left'), () => openHoldDown('tabs', ['b']), () => { if (goDesign()) ui().pickTool('pen') }]) {
      confirm.mockClear()
      changed({ step: 'simulate', openFormId: 'profile', editOpId: 'op1' })
      open()
      expect(confirm).toHaveBeenCalledTimes(1)
      expect([ui().step, ui().activeTool, ui().requestMachineForm, ui().formDirty, usePathsStore.getState().selectedIds]).toEqual(['simulate', 'select', null, true, ['a']])
    }
  })
  it('leaves an unchanged operation form behind, which would open over the new tool and switch it off', () => {
    changed({ step: 'simulate', formDirty: false, editOpId: 'op1' })
    expect(goDesign()).toBe(true)
    expect([ui().step, ui().requestEditOpId]).toEqual(['design', null])
  })
  it('takes the operation form along on a plain change of step', () => {
    changed({ step: 'simulate', formDirty: false, editOpId: 'op1' })
    ui().setStep('design')
    expect(ui().requestEditOpId).toBe('op1')
  })
})

describe('a changed form', () => {
  it('is one with something left to apply: not Double-Sided or Tiling, which apply as you type, nor Align, whose buttons act at once', () => {
    for (const [form, dirty] of [['doublesided', false], ['tiling', false], ['align', false], ['pocket', true]] as const) {
      useUIStore.setState({ machineFormActive: true, formDirty: false, openFormId: form })
      markFormDirty()
      expect(ui().formDirty, form).toBe(dirty)
    }
  })
})

describe('an import from the Machine step', () => {
  const DXF = ['0', 'SECTION', '2', 'ENTITIES', '0', 'CIRCLE', '8', '0', '10', '5', '20', '5', '40', '3', '0', 'ENDSEC', '0', 'EOF', ''].join('\n')
  it('shows the drawing when the user made it, and leaves the machine on screen when Claude did', () => {
    useUIStore.setState({ step: 'machine' })
    const r = completeDxfImport(DXF, 'hole', 'mm')
    expect([r.pathIds.length, ui().step]).toEqual([1, 'machine'])
    showImported(r)
    expect(ui().step).toBe('design')
  })
  it('stays put when nothing came in', () => {
    useUIStore.setState({ step: 'machine' })
    showImported({ pathIds: [], problem: 'no usable paths' })
    expect(ui().step).toBe('machine')
  })
})
