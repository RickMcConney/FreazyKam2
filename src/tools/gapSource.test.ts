import { describe, expect, it } from 'vitest'
import { gapSettings, gapSourceOf } from './nestRun'

describe('the Gap choice of Nest', () => {
  it('reads back what it was stored as', () => {
    for (const s of ['set', 'cutter', 'toolpaths'] as const) expect(gapSourceOf(gapSettings(s))).toBe(s)
  })
  it('opens a nest made with the old Shared lines on Cutter', () => {
    expect(gapSourceOf({ sharedLines: true, gapFromToolpaths: false })).toBe('cutter')
  })
  it('never stores two sources at once', () => {
    for (const s of ['set', 'cutter', 'toolpaths'] as const) {
      const g = gapSettings(s)
      expect(g.sharedLines && g.gapFromToolpaths).toBe(false)
    }
  })
})
