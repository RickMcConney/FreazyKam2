import { describe, it, expect } from 'vitest'
import { sectionOpen, sectionsAfter, summaryOf } from './sections'

const BOXES = ['clearing', 'finishing']
const openOf = (s: Record<string, unknown>) => BOXES.filter((id) => sectionOpen(s, id, false, BOXES))

describe('boxes that open one at a time', () => {
  it('folds the other when one is opened, and may all be closed', () => {
    const a = sectionsAfter({ stock: true }, 'clearing', true, BOXES)
    expect(openOf(a)).toEqual(['clearing'])
    const b = sectionsAfter(a, 'finishing', true, BOXES)
    expect(openOf(b)).toEqual(['finishing'])
    expect(openOf(sectionsAfter(b, 'finishing', false, BOXES))).toEqual([])
    expect(b.stock).toBe(true)
  })
  it('shows one when both were remembered open, from before they took turns, and can still open the other', () => {
    const both = { clearing: true, finishing: true }
    expect(openOf(both)).toEqual(['clearing'])
    expect(openOf(sectionsAfter(both, 'finishing', true, BOXES))).toEqual(['finishing'])
  })
  it('leaves sections of no set to open together', () => {
    const s = sectionsAfter({ a: true }, 'b', true)
    expect([sectionOpen(s, 'a', false), sectionOpen(s, 'b', false)]).toEqual([true, true])
  })
})

describe('a closed box\'s summary', () => {
  const reset = () => {}
  it('names every setting that is not its default, and leaves out the rest unless they say what the cut is', () => {
    expect(summaryOf([
      { label: 'Stepover', value: '40%', short: '40% stepover' },
      { label: 'Ramp In', value: 'On', changed: false },
      { label: 'Allowance', value: '0.20 mm', changed: { to: '0.00 mm', reset } },
      { label: 'Direction', value: 'Conventional', short: 'Conventional', changed: { to: 'Climb', reset } },
    ])).toEqual([
      { label: 'Stepover', text: '40% stepover' },
      { label: 'Allowance', text: 'Allowance 0.20 mm', to: '0.00 mm' },
      { label: 'Direction', text: 'Conventional', to: 'Climb' },
    ])
  })
})
