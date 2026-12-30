// A new safe height is written into finished toolpaths rather than generated again
// (programOps segmentsAtSafeHeight). That stands on one claim: the height is only ever the Z of
// the travel moves. So for each kind, the restated toolpath must BE the generated one. (Over real
// projects, 3D Profile included: scripts/safe-height-restate.mts.)
import { describe, it, expect } from 'vitest'
import { segmentsAtSafeHeight } from './programOps'
import { generateSurface } from './surfacing'
import { generateTrochoidal } from './trochoidal'
import { generatePhotoVCarve } from './photoVcarve'
import { generateFluting } from './fluting'
import { generateProfile } from './profile'
import { generateHelicalDrill, generatePeckDrill } from './drill'
import type { Tool } from '../store/toolStore'
import type { MotionSegment } from '../store/toolpathStore'

const em: Tool = { id: 'e', name: 'e', type: 'endmill', diameterMM: 6, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 20 }
const vb: Tool = { ...em, id: 'v', type: 'vbit', diameterMM: 12, vbitAngleDeg: 90 }
const BOX = 'M 0 0 L 80 0 L 80 50 L 0 50 Z', LINE = 'M 0 0 L 100 0'

const kinds: Record<string, (safeHeightMM: number) => MotionSegment[] | Promise<MotionSegment[]>> = {
  surface: (safeHeightMM) => generateSurface(em, { widthMM: 80, heightMM: 50, depthMM: 2, stepDownMM: 1, stepoverPercent: 40, passAngleDeg: 30, safeHeightMM }),
  trochoidal: (safeHeightMM) => generateTrochoidal(BOX, em, { side: 'outside', depthMM: 4, stepDownMM: 2, direction: 'climb', trochRadiusMM: 3, trochStepMM: 1, finishingPass: true, safeHeightMM }),
  'photo v-carve': (safeHeightMM) => generatePhotoVCarve({ lum: new Uint8Array([0, 255, 0, 255, 0, 255]), w: 3, h: 2 }, { p0: { x: 0, y: 0 }, widthMM: 60, heightMM: 40, rotationDeg: 30 }, vb, { angleDeg: 90, passAngleDeg: 0, minDepthMM: 0, maxDepthMM: 2, safeHeightMM }),
  fluting: (safeHeightMM) => generateFluting(LINE, vb, { depthMM: 4, stepDownMM: 1.5, profile: [{ t: 0, depth: 0 }, { t: 0.5, depth: 1 }, { t: 1, depth: 0 }], smooth: false, safeHeightMM }),
  profile: (safeHeightMM) => generateProfile(BOX, em, { side: 'outside', depthMM: 6, stepDownMM: 2, direction: 'climb', rampIn: true, safeHeightMM }),
  'profile, no ramp': (safeHeightMM) => generateProfile(BOX, em, { side: 'outside', depthMM: 6, stepDownMM: 2, direction: 'climb', safeHeightMM }),
  'helical drill': (safeHeightMM) => generateHelicalDrill(5, 5, 3, em, { depthMM: 6, stepDownMM: 2, startZMM: -3, safeHeightMM }),
  'peck drill': (safeHeightMM) => generatePeckDrill([{ x: 1, y: 1 }, { x: 20, y: 9 }], em, { depthMM: 6, stepDownMM: 2, safeHeightMM }),
}

describe('restating the safe height gives the toolpath a generation would', () => {
  for (const [name, make] of Object.entries(kinds)) {
    it(name, async () => {
      const at5 = await make(5)
      expect(at5.some((s) => !s.rapid && s.z < 0)).toBe(true)
      expect(at5.some((s) => s.z === 5)).toBe(true)
      for (const h of [25, 2.5]) expect(segmentsAtSafeHeight(at5, 5, h)).toEqual(await make(h))
    })
  }

  it('leaves every other move alone, the approach over the stock included', () => {
    const segs: MotionSegment[] = [{ x: 0, y: 0, z: 5, rapid: true }, { x: 0, y: 0, z: 1, rapid: true }, { x: 0, y: 0, z: -3, rapid: false }]
    expect(segmentsAtSafeHeight(segs, 5, 25)!.map((s) => s.z)).toEqual([25, 1, -3])
  })

  it('says it cannot tell when the old height is no higher than the approach', () => {
    for (const from of [1, 2]) expect(segmentsAtSafeHeight([{ x: 0, y: 0, z: from, rapid: true }], from, 25)).toBeNull()
  })

  it('generates again for a height no higher than the approach, which has no approach in it', () => {
    expect(segmentsAtSafeHeight(generatePeckDrill([{ x: 1, y: 1 }], em, { depthMM: 6, stepDownMM: 2, safeHeightMM: 5 }), 5, 2)).toBeNull()
  })
})
