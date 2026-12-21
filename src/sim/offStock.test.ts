import { describe, it, expect } from 'vitest'
import { findOffStock } from './offStock'
import type { SimSegment, ToolState } from './gcodeParser'

// A 100 × 50 stock, origin at its bottom-left corner, a 6 mm end mill (radius 3).
const stock = { widthMM: 100, heightMM: 50, orgX: 0, orgY: 0 }
const tools: ToolState[] = [{ toolDiameterMM: 6, spindleRpm: 18000, fluteCount: 2 }]
let line = 0
const seg = (from: [number, number, number], to: [number, number, number], rapid = false): SimSegment => ({
  prevX: from[0], prevY: from[1], prevZ: from[2], x: to[0], y: to[1], z: to[2], rapid,
  feedRateMmMin: 1000, lineIdx: line++, durationS: 1, startTimeS: 0, toolStateIdx: 0,
})

describe('cuts past the stock edge (issue #34)', () => {
  it('a part flush with the edge is fine: the outside profile runs the bit a radius past it', () => {
    expect(findOffStock([seg([103, 0, -3], [103, 50, -3])], tools, stock)).toEqual([])
    expect(findOffStock([seg([-3, 10, -3], [-3, 40, -3])], tools, stock)).toEqual([])
  })
  it('a part sticking out 12 mm is flagged by how far the bit is past the edge', () => {
    const runs = findOffStock([seg([115, 0, -3], [115, 50, -3])], tools, stock)
    expect(runs).toHaveLength(1)
    expect(runs[0].overMM).toBeCloseTo(12, 9)
  })
  it('measures past a corner diagonally', () => {
    const runs = findOffStock([seg([110, 60, -1], [110, 60, -2])], tools, stock)
    expect(runs[0].overMM).toBeCloseTo(Math.hypot(10, 10) - 3, 9)
  })
  it('a move at or above the stock top, or a rapid, is not a cut', () => {
    expect(findOffStock([seg([150, 0, 0], [150, 50, 0]), seg([150, 0, 5], [150, 50, 5])], tools, stock)).toEqual([])
    expect(findOffStock([seg([150, 0, -3], [150, 50, -3], true)], tools, stock)).toEqual([])
  })
  it('one part off the edge is one stretch, through its lifts, at its worst', () => {
    const runs = findOffStock([
      seg([110, 0, -1], [110, 50, -1]),
      seg([110, 50, -1], [110, 50, 5]), seg([110, 50, 5], [120, 0, 5], true), seg([120, 0, 5], [120, 0, -2]),
      seg([120, 0, -2], [120, 50, -2]),
      seg([50, 25, -1], [60, 25, -1]),       // back on the stock: the stretch ends
      seg([130, 0, -1], [130, 50, -1]),      // a second stretch
    ], tools, stock)
    expect(runs.map((r) => Math.round(r.overMM))).toEqual([17, 27])
  })
  it('program coordinates are moved into the stock by the origin offset', () => {
    // Origin at the stock centre: program X 53 is stock X 103, the flush edge.
    const centred = { ...stock, orgX: 50, orgY: 25 }
    expect(findOffStock([seg([53, -25, -3], [53, 25, -3])], tools, centred)).toEqual([])
    expect(findOffStock([seg([60, -25, -3], [60, 25, -3])], tools, centred)[0].overMM).toBeCloseTo(7, 9)
  })
})
