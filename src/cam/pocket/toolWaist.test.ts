import { describe, it, expect } from 'vitest'
import { splitAtToolWaist } from './shared'
import { generatePocket } from '../pocket'
import type { Pt2 } from '../pathFlattener'
import type { Tool } from '../../store/toolStore'

const EM: Tool = { id: 'em', name: '1/8 EM', type: 'endmill', diameterMM: 3.175, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 }

// A 60 × 40 floor round a hexagonal hole that comes within 2 mm of the left and right walls:
// a band 10 mm wide above the hole and one below, joined only through necks a 1/8" bit cannot
// pass. The outline alone has no waist — the hole makes it.
const OUTER: Pt2[] = [[0, 0], [60, 0], [60, 40], [0, 40]]
const HOLE: Pt2[] = [[2, 20], [20, 10], [40, 10], [58, 20], [40, 30], [20, 30]]
const D = 'M 0 0 L 60 0 L 60 40 L 0 40 Z M 2 20 L 20 30 L 40 30 L 58 20 L 40 10 L 20 10 Z'

describe('a pocket pinched by a hole is as many pockets as the tool can reach', () => {
  it('splits a floor that only its hole narrows below the tool', () => {
    expect(splitAtToolWaist(OUTER, [HOLE], EM.diameterMM / 2)).toHaveLength(2)
  })

  it('cuts one band at every depth before it moves to the other', () => {
    const segs = generatePocket(D, EM, { strategy: 'contour', depthMM: 3, stepDownMM: 1.5, stepoverPercent: 40, direction: 'climb', islandDs: [], angle: 0, safeHeightMM: 5 })
    const side = segs.filter((s) => !s.rapid && s.z < 0).map((s) => (s.y > 20 ? 'top' : 'bottom'))
    const changes = side.filter((s, i) => i > 0 && s !== side[i - 1]).length
    expect(changes).toBe(1)
  })
})
