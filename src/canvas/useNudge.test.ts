import { describe, it, expect } from 'vitest'
import { mayNudge } from './useNudge'

const ui = { step: 'design', activeTool: 'select', nodeEditPathId: null, machineFormActive: false, editOpId: null } as Parameters<typeof mayNudge>[0]
/** Something with the focus, inside an element the given selector names. */
const inside = (selector: string) => ({ closest: (list: string) => (list.split(', ').includes(selector) ? {} : null) }) as unknown as EventTarget
const canvas = inside('body')

describe('whose the arrow keys are', () => {
  it('the selection\'s in Design, with a new form open too', () => {
    expect(mayNudge(ui, canvas)).toBe(true)
    expect(mayNudge(ui, null)).toBe(true)
    expect(mayNudge({ ...ui, machineFormActive: true, activeTool: 'region' }, canvas)).toBe(true)
  })
  it('never the selection\'s in Simulate or Machine, where they step the program or jog', () => {
    expect(mayNudge({ ...ui, step: 'simulate' }, canvas)).toBe(false)
    expect(mayNudge({ ...ui, step: 'machine' }, canvas)).toBe(false)
  })
  it('the program\'s while an operation is open', () => {
    expect(mayNudge({ ...ui, machineFormActive: true, editOpId: 'op' }, canvas)).toBe(false)
  })
  it('a field\'s, a slider\'s or a menu\'s when it has the focus', () => {
    for (const s of ['input', 'select', '[role="slider"]', '[role="menu"]']) expect(mayNudge(ui, inside(s)), s).toBe(false)
  })
  it('nobody\'s with a drawing tool on or a point being edited', () => {
    expect(mayNudge({ ...ui, activeTool: 'pen' }, canvas)).toBe(false)
    expect(mayNudge({ ...ui, nodeEditPathId: 'p' }, canvas)).toBe(false)
  })
})
