import { describe, it, expect, beforeEach } from 'vitest'
import {
  targetChipLoad, aimChipLoad, minChipLoad, rigidityChipFactor, rigidityFeedCeilingMmMin, toolChipCeilingMM,
  ratedChipInMaterialMM, materialFeedFactor, feedCeilingMmMin,
  feedsForTool, percentFor, fmtPercent, spindlePercentRange, effectiveStepDownMM, seedStepDownMM, trochoidalEngagementFraction,
} from './feeds'
import { useWorkpieceStore, MATERIAL_INFO } from '../store/workpieceStore'
import { pocketEngagementFraction } from './pocket/strategyIds'
import { maxCutRadiusMM, feedDiameterMM } from './geom'
import type { Tool } from '../store/toolStore'

const EM6: Tool = {
  id: 'em6', name: '6mm End Mill', type: 'endmill', diameterMM: 6, fluteCount: 2,
  rpm: 18000, xyFeedMmMin: 2500, zFeedMmMin: 500, maxDepthMM: 25,
}

// A taper's stored diameter is its 1 mm TIP; it cuts about 6 mm wide at its Max Z.
const TAPER: Tool = {
  id: 'tp', name: 'Taper', type: 'taper', diameterMM: 1, fluteCount: 2, vbitAngleDeg: 7.5,
  rpm: 18000, xyFeedMmMin: 2500, zFeedMmMin: 500, maxDepthMM: 20,
}

/** The machine/material state every number here is derived from. */
const machine = (over: Record<string, unknown> = {}) =>
  useWorkpieceStore.setState({
    material: 'oak', machineRigidity: 3, maxFeedMmMin: 0,
    minSpindleRpm: 8000, maxSpindleRpm: 24000, autoFeedEnabled: true, ...over,
  } as Parameters<typeof useWorkpieceStore.setState>[0])

beforeEach(() => machine())

describe('targetChipLoad', () => {
  it('is the material\'s own chart figure for a 6 mm end mill', () => {
    // A property of tool type + diameter + material ONLY — machine rigidity is
    // deliberately absent, because it trims the chip later, within the material's floor.
    for (const m of ['pine', 'oak', 'delrin', 'aluminum'] as const)
      expect(targetChipLoad('endmill', 6, m)).toBeCloseTo(MATERIAL_INFO[m].chipLoadMM, 9)
  })

  it('gives each tool type its share of an end mill\'s chip', () => {
    const em = targetChipLoad('endmill', 6, 'oak')
    expect(targetChipLoad('ballnose', 6, 'oak') / em).toBeCloseTo(0.8, 9)
    expect(targetChipLoad('taper', 6, 'oak') / em).toBeCloseTo(0.7, 9)
    expect(targetChipLoad('vbit', 6, 'oak') / em).toBeCloseTo(0.6, 9)
    expect(targetChipLoad('drill', 6, 'oak') / em).toBeCloseTo(1, 9)
  })

  it('scales in proportion to the diameter from 1/8" up, capped at twice the 6 mm chip', () => {
    // A bigger cutter takes a bigger bite; the cap stops a 60 mm surfacing bit being
    // handed an absurd one.
    const at6 = targetChipLoad('endmill', 6, 'oak')
    expect(targetChipLoad('endmill', 3.175, 'oak')).toBeCloseTo(at6 * 3.175 / 6, 9)
    expect(targetChipLoad('endmill', 12, 'oak')).toBeCloseTo(2 * at6, 9)
    expect(targetChipLoad('endmill', 60, 'oak')).toBeCloseTo(2 * at6, 9)
  })

  it('falls faster than the diameter below 1/8" — a small bit is weaker for its size', () => {
    // Ø^1.5 from the 1/8" chip down: halving the bit takes the chip to 35 %, not 50 %.
    // IDC's own chart: their 1/16" takes a third of their 1/8"'s chip.
    const at8th = targetChipLoad('endmill', 3.175, 'oak')
    expect(targetChipLoad('endmill', 3.175 / 2, 'oak') / at8th).toBeCloseTo(Math.pow(0.5, 1.5), 9)
    expect(targetChipLoad('endmill', 3.175 / 4, 'oak') / at8th).toBeCloseTo(Math.pow(0.25, 1.5), 9)
  })

  it('no longer feeds a tiny bit as a 1.8 mm one', () => {
    // Floored at 0.3× the 6 mm chip before, a 1/32" downcut in maple was fed at 4.6× its
    // maker's feed. It now takes under a quarter of that floored chip.
    expect(targetChipLoad('endmill', 0.79, 'oak')).toBeLessThan(0.3 * targetChipLoad('endmill', 6, 'oak') / 4)
  })

  it('keeps a stiff machine\'s aim at or under the maker\'s figure, whatever its rigidity factor', () => {
    const maker = targetChipLoad('endmill', 6, 'oak') / 2
    expect(aimChipLoad('endmill', 6, 'oak', 5, maker)).toBeLessThanOrEqual(maker)
  })

  it('in a hardwood, never goes above the bit maker\'s own chip load, where the tool carries one', () => {
    const free = targetChipLoad('endmill', 6, 'oak')
    expect(targetChipLoad('endmill', 6, 'oak', free / 2)).toBeCloseTo(free / 2, 12)
    expect(targetChipLoad('endmill', 6, 'oak', free * 2)).toBeCloseTo(free, 12)      // a looser maker figure changes nothing
    expect(targetChipLoad('endmill', 6, 'oak', 0)).toBeCloseTo(free, 12)             // 0 means no figure
  })

  it('reads the maker\'s figure as a hardwood one: a softwood takes more, a metal less, never over 1.3×', () => {
    // One rating per bit erased the material when it was a flat ceiling — every wood ran
    // the 1/4" end mill's 0.047 mm, which is a burning chip in cedar.
    const rated = 0.05
    expect(ratedChipInMaterialMM(rated, 'oak')).toBeCloseTo(rated, 12)
    expect(ratedChipInMaterialMM(rated, 'walnut')).toBeCloseTo(1.1 * rated, 12)
    expect(ratedChipInMaterialMM(rated, 'cedar')).toBeCloseTo(1.3 * rated, 12)   // 1.5× by the table, held to 1.3×
    expect(ratedChipInMaterialMM(rated, 'aluminum')).toBeCloseTo(0.5 * rated, 12)
    expect(targetChipLoad('endmill', 6, 'cedar', rated)).toBeGreaterThan(targetChipLoad('endmill', 6, 'oak', rated))
  })

  it('is set by the material, not its hardness — Delrin is harder than MDF and still takes a thicker chip', () => {
    // Under the old hardness-only model Delrin (0.9) got a thinner chip than MDF
    // (0.8). A plastic needs a THICK chip to carry its heat away.
    expect(MATERIAL_INFO.delrin.hardness).toBeGreaterThan(MATERIAL_INFO.mdf.hardness)
    expect(targetChipLoad('endmill', 6, 'delrin')).toBeGreaterThan(targetChipLoad('endmill', 6, 'mdf'))
  })
})

describe('aimChipLoad', () => {
  it('trims the chip on a softer machine', () => {
    expect([1, 2, 3, 4, 5].map(rigidityChipFactor)).toEqual([0.6, 0.7, 0.8, 0.95, 1.05])
    expect(aimChipLoad('endmill', 6, 'oak', 5)).toBeGreaterThan(aimChipLoad('endmill', 6, 'oak', 1))
  })

  it('never trims below the material\'s floor, which for a plastic is most of its chip', () => {
    // The floor is what stops a light machine melting plastic: a hobby gantry gets
    // the SAME chip in Delrin as a prosumer one, and is protected by a lower feed instead.
    for (const R of [1, 2, 3, 4, 5])
      expect(aimChipLoad('endmill', 3, 'delrin', R)).toBeGreaterThanOrEqual(minChipLoad('endmill', 3, 'delrin'))
    expect(minChipLoad('endmill', 6, 'delrin') / targetChipLoad('endmill', 6, 'delrin')).toBeCloseTo(0.85, 9)
    expect(aimChipLoad('endmill', 6, 'delrin', 1)).toBe(aimChipLoad('endmill', 6, 'delrin', 3))
  })

  it('floors wood lower than plastic, and metal between them', () => {
    const frac = (m: 'pine' | 'delrin' | 'aluminum') => minChipLoad('endmill', 6, m) / targetChipLoad('endmill', 6, m)
    expect(frac('pine')).toBeLessThan(frac('aluminum'))
    expect(frac('aluminum')).toBeLessThan(frac('delrin'))
  })

  it('rounds and clamps a rigidity outside 1..5', () => {
    expect(rigidityChipFactor(0)).toBe(0.6)
    expect(rigidityChipFactor(9)).toBe(1.05)
    expect(rigidityChipFactor(3.4)).toBe(0.8)
    expect(rigidityChipFactor(3.6)).toBe(0.95)
  })
})

const chipOf = (f: { xyFeedMmMin: number; rpm: number }, tool: Tool) => f.xyFeedMmMin / (f.rpm * tool.fluteCount)

describe('toolChipCeilingMM — the tool\'s rated chip load', () => {
  it('is the rating the tool carries', () => {
    expect(toolChipCeilingMM({ ...EM6, chipLoadMM: 0.05 })).toBe(0.05)
  })

  it('is NOT moved by the feed, rpm or flutes it is there to judge', () => {
    const rated: Tool = { ...EM6, chipLoadMM: 0.05 }
    expect(toolChipCeilingMM({ ...rated, xyFeedMmMin: 9999 })).toBe(0.05)
    expect(toolChipCeilingMM({ ...rated, rpm: 9000 })).toBe(0.05)
    expect(toolChipCeilingMM({ ...rated, fluteCount: 4 })).toBe(0.05)
  })

  it('is none for an unrated tool and for a drill', () => {
    expect(toolChipCeilingMM(EM6)).toBeUndefined()
    expect(toolChipCeilingMM({ ...EM6, type: 'drill', chipLoadMM: 0.05 })).toBeUndefined()
  })
})

describe('feedsForTool — held to the tool\'s rated chip load', () => {
  it('runs at the rating when it is lighter than the material would take', () => {
    machine({ material: 'oak', machineRigidity: 5, maxFeedMmMin: 0 })
    const freeFz = chipOf(feedsForTool(EM6), EM6)
    const held: Tool = { ...EM6, chipLoadMM: freeFz / 3 }
    expect(chipOf(feedsForTool(held), held)).toBeLessThanOrEqual(freeFz / 3 + 1e-9)
  })

  it('is untouched by a rating heavier than its own aim', () => {
    expect(feedsForTool({ ...EM6, chipLoadMM: 10 })).toEqual(feedsForTool(EM6))
  })

  it('thins below the material\'s rubbing floor if the rating says so — a broken bit is worse than a warm one', () => {
    machine({ material: 'delrin', machineRigidity: 3 })
    const floorFree = minChipLoad('endmill', 6, 'delrin')
    const held: Tool = { ...EM6, chipLoadMM: floorFree / 3 }
    const rated = ratedChipInMaterialMM(floorFree / 3, 'delrin')
    expect(rated).toBeLessThan(floorFree)
    expect(chipOf(feedsForTool(held), held)).toBeLessThanOrEqual(rated + 1e-9)
  })
})

describe('feedsForTool — auto feeds OFF', () => {
  it('keeps the tool\'s own numbers', () => {
    machine({ autoFeedEnabled: false })
    expect(feedsForTool(EM6)).toEqual({
      xyFeedMmMin: 2500, plungeMmMin: 500, rpm: 18000, rpmAdjusted: false, spindleTooFast: false,
    })
  })

  it('still honours the machine\'s maximum feed, which is a hard limit', () => {
    // The one thing auto-off does not get to override: the gantry cannot go faster
    // than it can go.
    machine({ autoFeedEnabled: false, maxFeedMmMin: 1200 })
    const f = feedsForTool(EM6)
    expect(f.xyFeedMmMin).toBe(1200)
    expect(f.plungeMmMin).toBe(500)   // already under the cap
  })
})

describe('feedsForTool — the plunge never outruns Z', () => {
  // A plunge is a pure Z move, so Setup's Z Max Rate is its ceiling: past it the F word only
  // claims a rate the machine never reaches (1040 shown, on a machine whose Z tops out at 400).
  it('caps the auto plunge at the Z max rate', () => {
    machine({ maxFeedMmMin: 2599, maxRateZMmMin: 400 })
    const f = feedsForTool(EM6)
    expect(f.xyFeedMmMin).toBeGreaterThan(1000)   // 40% of it would be well past 400
    expect(f.plungeMmMin).toBe(400)
  })

  it('caps the tool\'s own plunge at it too, with auto feeds off', () => {
    machine({ autoFeedEnabled: false, maxRateZMmMin: 300 })
    expect(feedsForTool(EM6).plungeMmMin).toBe(300)
  })

  it('leaves a slower plunge alone, and a Z max rate of 0 (not known) caps nothing', () => {
    machine({ maxFeedMmMin: 2599, maxRateZMmMin: 0 })
    const free = feedsForTool(EM6).plungeMmMin
    expect(free).toBeGreaterThan(400)
    machine({ maxFeedMmMin: 2599, maxRateZMmMin: 10000 })
    expect(feedsForTool(EM6).plungeMmMin).toBe(free)
  })
})

describe('feedsForTool — auto feeds ON', () => {
  const chip = (f: { xyFeedMmMin: number; rpm: number }, t: Tool) => f.xyFeedMmMin / (f.rpm * t.fluteCount)

  it('holds the aimed chip load: feed = chip × flutes × rpm', () => {
    // The whole model in one identity. Chip load does not depend on depth of cut, so
    // when the machine should feed slower the fix is to slow the SPINDLE — which is
    // why rpm is an output here and not an input.
    const f = feedsForTool(EM6)
    // To the rpm's rounding: the spindle is a whole number, the feed target is not.
    expect(chip(f, EM6) / aimChipLoad('endmill', 6, 'oak', 3)).toBeCloseTo(1, 4)
  })

  it('cuts a 3 mm single-flute bit in Delrin on a hobby machine with a chip that clears its heat', () => {
    // The case that melted: hardness alone handed this bit 0.0097 mm/tooth at
    // 19,000 rpm = 185 mm/min. Acetal wants ~0.08 mm/tooth on a 1/8" O-flute.
    const O3: Tool = { ...EM6, id: 'o3', diameterMM: 3, fluteCount: 1, maxDepthMM: 12 }
    machine({ material: 'delrin', machineRigidity: 1, maxFeedMmMin: 3000, maxSpindleRpm: 19000 })
    const f = feedsForTool(O3)
    expect(chip(f, O3)).toBeGreaterThanOrEqual(minChipLoad('endmill', 3, 'delrin') - 1e-9)
    expect(chip(f, O3)).toBeGreaterThan(0.06)
    expect(f.xyFeedMmMin).toBeGreaterThan(1000)
  })

  it('protects a softer machine with a lower feed and a slower spindle', () => {
    machine({ machineRigidity: 1 })
    const soft = feedsForTool(EM6)
    machine({ machineRigidity: 5 })
    const stiff = feedsForTool(EM6)
    expect(stiff.xyFeedMmMin).toBeGreaterThan(soft.xyFeedMmMin)
    expect(stiff.rpm).toBeGreaterThan(soft.rpm)
    expect(soft.xyFeedMmMin).toBeCloseTo(feedCeilingMmMin(1, 'oak'), 0)
  })

  it('feeds a hardwood slower than a softwood on the same machine', () => {
    // Cutting force grows with hardness, so the rigidity's feed ceiling falls as
    // 1/√hardness above 1 — and is never raised for a soft material.
    expect(materialFeedFactor('oak')).toBeCloseTo(1 / Math.sqrt(1.4), 12)
    expect(materialFeedFactor('cedar')).toBe(1)
    for (const R of [1, 2, 3, 4, 5]) {
      machine({ material: 'cedar', machineRigidity: R })
      const cedar = feedsForTool(EM6)
      machine({ material: 'oak', machineRigidity: R })
      const oak = feedsForTool(EM6)
      expect(oak.xyFeedMmMin, `R${R}`).toBeLessThan(cedar.xyFeedMmMin)
    }
  })

  it('feeds a rated bit slower in a hardwood than a softwood, not the same feed in every wood', () => {
    // The reported bug: the IDC-rated 1/4" end mill at 0.047 mm/tooth ran 1797 mm/min at
    // 24,000 rpm in cedar, pine, walnut, oak and maple alike.
    const idc: Tool = { ...EM6, diameterMM: 6.35, chipLoadMM: 1778 / (19000 * 2) }
    const feed = (material: string) => { machine({ material, machineRigidity: 3, maxFeedMmMin: 3000 }); return feedsForTool(idc).xyFeedMmMin }
    expect(feed('oak')).toBeLessThan(feed('walnut'))
    expect(feed('walnut')).toBeLessThan(feed('cedar'))
    expect(feed('cedar')).toBeGreaterThan(1.2 * feed('oak'))
  })

  it('in a plastic, gives a softer machine the SAME chip at a slower spindle', () => {
    machine({ material: 'delrin', machineRigidity: 1, minSpindleRpm: 3000 })
    const soft = feedsForTool(EM6)
    machine({ material: 'delrin', machineRigidity: 3, minSpindleRpm: 3000 })
    const mid = feedsForTool(EM6)
    expect(chip(soft, EM6)).toBeCloseTo(chip(mid, EM6), 9)
    expect(soft.rpm).toBeLessThan(mid.rpm)
  })

  it('when the spindle cannot slow further, thins a wood chip only to its floor, then runs over the soft feed target', () => {
    // Pine at R1 on an 8000 rpm router: 8000 rpm at the aimed chip overshoots the
    // 1200 mm/min target, so the chip gives way first — but never into "rubbing".
    machine({ material: 'pine', machineRigidity: 1 })
    const f = feedsForTool(EM6)
    expect(f.rpm).toBe(8000)
    expect(f.xyFeedMmMin).toBeCloseTo(1200, 6)
    expect(chip(f, EM6)).toBeGreaterThanOrEqual(0.8 * aimChipLoad('endmill', 6, 'pine', 1) - 1e-9)
    // A plastic keeps its chip and exceeds the target instead.
    machine({ material: 'hdpe', machineRigidity: 1 })
    const p = feedsForTool(EM6)
    expect(p.rpm).toBe(8000)
    expect(chip(p, EM6)).toBeCloseTo(aimChipLoad('endmill', 6, 'hdpe', 1), 9)
    expect(p.xyFeedMmMin).toBeGreaterThan(rigidityFeedCeilingMmMin(1))
  })

  it('never thins its own chip into the band the simulator and preflight call rubbing', () => {
    // A router that idles at 20,000 rpm forces the thinning at every rigidity. The
    // gauge reads "rubbing" under 0.75× the aim, so auto feeds must stay above that.
    for (const R of [1, 2, 3, 4, 5]) {
      machine({ material: 'pine', machineRigidity: R, minSpindleRpm: 20000 })
      const f = feedsForTool(EM6)
      expect(chip(f, EM6) / aimChipLoad('endmill', 6, 'pine', R), `R${R}`).toBeGreaterThanOrEqual(0.8 - 1e-9)
    }
  })

  it('never exceeds the machine\'s maximum feed, and drops the rpm to stay under it', () => {
    machine({ maxFeedMmMin: 500, minSpindleRpm: 1000 })
    const f = feedsForTool(EM6)
    // Just UNDER, never over: the rpm is rounded to a whole number, and rounding down
    // is the only safe direction when the cap is what the gantry can physically do.
    expect(f.xyFeedMmMin).toBeLessThanOrEqual(500)
    expect(f.xyFeedMmMin).toBeCloseTo(500, 0)
    expect(f.rpm).toBeLessThan(24000)
    expect(f.rpm).toBeGreaterThanOrEqual(1000)
  })

  it('keeps the rpm inside the spindle\'s own range', () => {
    machine({ machineRigidity: 5, minSpindleRpm: 10000, maxSpindleRpm: 12000, maxFeedMmMin: 100000 })
    expect(feedsForTool(EM6).rpm).toBe(12000)
    machine({ minSpindleRpm: 10000, maxSpindleRpm: 12000, maxFeedMmMin: 1 })
    expect(feedsForTool(EM6).rpm).toBe(10000)
  })

  it('says when it changed the rpm the tool was saved with', () => {
    const f = feedsForTool(EM6)
    expect(f.rpmAdjusted).toBe(true)
    expect(feedsForTool({ ...EM6, rpm: f.rpm }).rpmAdjusted).toBe(false)
  })

  it('gives the plunge a floor so it never creeps to nothing', () => {
    machine({ maxFeedMmMin: 60 })
    expect(feedsForTool(EM6).plungeMmMin).toBe(50)
  })
})

describe('feedsForTool — the surface-speed ceiling on metals', () => {
  it('caps the rpm so the edge does not burn in aluminium', () => {
    // rpm = Vc / (π·d), FLOORED so rounding can never nudge Vc over the limit.
    machine({ material: 'aluminum', minSpindleRpm: 3000 })
    const vcRpm = Math.floor((150 * 1000) / (Math.PI * 6))
    const f = feedsForTool(EM6)
    expect(f.rpm).toBe(vcRpm)
    expect(f.spindleTooFast).toBe(false)
  })

  it('flags a spindle that cannot go slow enough, rather than pretending', () => {
    // A trim router idling at 8000 rpm is already past aluminium's safe surface speed
    // for a 6 mm cutter. Nothing here can fix that — the answer is a smaller bit or a
    // VFD — so it is reported instead of being silently ignored.
    machine({ material: 'aluminum', minSpindleRpm: 8000 })
    const f = feedsForTool(EM6)
    expect(f.spindleTooFast).toBe(true)
    expect(f.rpm).toBe(8000)   // the machine's floor still wins; it cannot go slower
  })

  it('judges a taper by its widest cutting diameter, not its tip', () => {
    // Surface speed peaks where the tool is widest. Taken from the 1 mm tip, the
    // ceiling (~47,000 rpm) sat above the spindle's top speed and capped nothing.
    machine({ material: 'aluminum', minSpindleRpm: 3000 })
    const vcRpm = Math.floor((150 * 1000) / (Math.PI * 2 * maxCutRadiusMM(TAPER)))
    expect(vcRpm).toBeLessThan(24000)
    expect(feedsForTool(TAPER).rpm).toBe(vcRpm)
  })

  it('leaves wood alone — it has no Vc ceiling', () => {
    machine({ material: 'oak', machineRigidity: 5, minSpindleRpm: 8000, maxFeedMmMin: 100000 })
    expect(feedsForTool(EM6)).toMatchObject({ rpm: 24000, spindleTooFast: false })
  })
})

describe('effectiveStepDownMM', () => {
  it('sizes a taper\'s step-down by its mean cutting diameter, not its tip', () => {
    // The same cap an end mill of that diameter gets; the 1 mm tip gave a quarter of it.
    const asMill: Tool = { ...EM6, diameterMM: feedDiameterMM(TAPER), maxDepthMM: TAPER.maxDepthMM }
    expect(feedDiameterMM(TAPER)).toBeGreaterThan(3)
    expect(effectiveStepDownMM(TAPER, 0, 12)).toBeCloseTo(effectiveStepDownMM(asMill, 0, 12), 9)
  })

  it('hands back the user\'s own value when auto feeds are off', () => {
    machine({ autoFeedEnabled: false })
    expect(effectiveStepDownMM(EM6, 7.3, 20)).toBe(7.3)
  })

  it('never hands back a step-down no pass can take, even with auto feeds off', () => {
    // A 0 (hand-edited file, stale form default) looped inlay and profile3d forever.
    machine({ autoFeedEnabled: false })
    expect(effectiveStepDownMM(EM6, 0, 20)).toBe(0.01)
    expect(effectiveStepDownMM(EM6, NaN, 20)).toBe(0.01)
    expect(effectiveStepDownMM(EM6, -2, 20)).toBe(2)
  })

  it('divides the total depth into whole, even passes', () => {
    // 10 mm at a ~3 mm ideal comes out as three 3.33 mm passes, not three and a stub.
    const step = effectiveStepDownMM(EM6, 0, 10)
    expect(10 / step).toBeCloseTo(Math.round(10 / step), 9)
  })

  it('never overshoots the ideal depth by more than a tenth to get an even division', () => {
    // Rounding to the nearest pass count can overshoot badly — 4 mm at a 3.04 ideal
    // rounds to ONE 4 mm pass, a third deeper than the machine should take. The cap
    // forces another, shallower pass instead.
    const ideal = effectiveStepDownMM(EM6, 0, 0)   // no total depth = the raw ideal
    for (const total of [4, 7, 10, 13, 20, 100]) {
      const step = effectiveStepDownMM(EM6, 0, total)
      expect(step).toBeLessThanOrEqual(ideal * 1.1 + 1e-9)
      expect(total / step).toBeCloseTo(Math.round(total / step), 9)
    }
  })

  it('takes a shallower pass on a soft machine and in a hard material', () => {
    machine({ machineRigidity: 1 })
    const soft = effectiveStepDownMM(EM6, 0, 0)
    machine({ machineRigidity: 5 })
    const stiff = effectiveStepDownMM(EM6, 0, 0)
    expect(stiff).toBeGreaterThan(soft)

    machine({ machineRigidity: 3, material: 'pine' })
    const easy = effectiveStepDownMM(EM6, 0, 0)
    machine({ machineRigidity: 3, material: 'aluminum' })
    expect(effectiveStepDownMM(EM6, 0, 0)).toBeLessThan(easy)
  })

  it('limits a bit under 1/8" to half its diameter', () => {
    // Small cutters are far more fragile, so they never get the full-diameter pass a
    // bigger one may take.
    machine({ machineRigidity: 5, material: 'pine' })
    expect(effectiveStepDownMM({ ...EM6, diameterMM: 3, maxDepthMM: 15 }, 0, 0)).toBeLessThanOrEqual(1.5)
    expect(effectiveStepDownMM({ ...EM6, diameterMM: 6 }, 0, 0)).toBeGreaterThan(1.5)
  })

  it('steps deeper when the radial engagement is light', () => {
    // A trochoidal pass barely touches the wall and the unengaged flute sheds heat, so
    // the axial depth can climb well past what a full-slot cut allows.
    const slotting = effectiveStepDownMM(EM6, 0, 20)
    expect(effectiveStepDownMM(EM6, 0, 20, 0.2)).toBeGreaterThan(slotting)
    // Full engagement is the same as saying nothing.
    expect(effectiveStepDownMM(EM6, 0, 20, 1)).toBe(slotting)
  })

  it('lets the engagement boost climb only as far as the flute length', () => {
    // The boost is what allows a pass deeper than a diameter at all, and the tool's
    // usable flute length is where it stops. NOTE the floor: `fluteCap` is
    // max(diameterCap, maxDepthMM), so a tool whose stated max depth is SHORTER than
    // its diameter is still allowed a diameter-deep pass — maxDepthMM raises the
    // ceiling, it does not lower it.
    machine({ machineRigidity: 5, material: 'pine' })
    const deep = effectiveStepDownMM({ ...EM6, diameterMM: 6, maxDepthMM: 10 }, 0, 50, 0.05)
    expect(deep).toBeLessThanOrEqual(10)
    expect(deep).toBeGreaterThan(6)   // the boost really did take it past a diameter
  })
  it('uses a value the user typed over the auto one, with auto feeds still on', () => {
    // The override pins ONE operation's step-down without turning Auto Feeds off for all.
    expect(effectiveStepDownMM(EM6, 7.3, 20)).not.toBe(7.3)          // auto decides…
    expect(effectiveStepDownMM(EM6, 7.3, 20, undefined, true)).toBe(7.3) // …until typed over
    expect(effectiveStepDownMM(EM6, 7.3, 20, 0.2, true)).toBe(7.3)   // engagement cannot move it either
  })

  it('floors a typed-over value like any other — a 0 still cannot loop a generator', () => {
    expect(effectiveStepDownMM(EM6, 0, 20, undefined, true)).toBe(0.01)
    expect(effectiveStepDownMM(EM6, -2, 20, undefined, true)).toBe(2)
  })
})

describe('pocketEngagementFraction — which pockets may step down as a light cut', () => {
  it('is the stepover for an adaptive pocket and nothing for every other strategy', () => {
    // Only adaptive HOLDS its engagement; raster, contour, morph and auto slot their first
    // pass full width, so letting them step deeper would bury the cutter.
    expect(pocketEngagementFraction('adaptive', 20)).toBeCloseTo(0.2, 12)
    for (const s of ['raster', 'contour', 'morph', 'hybrid', undefined]) expect(pocketEngagementFraction(s, 20)).toBeUndefined()
  })

  it('counts the retired adaptive ids as adaptive', () => {
    expect(pocketEngagementFraction('adaptive2', 15)).toBeCloseTo(0.15, 12)
    expect(pocketEngagementFraction('adaptiveFC', 15)).toBeCloseTo(0.15, 12)
  })

  it('lets an adaptive pocket step down deeper than a raster pocket at the same stepover', () => {
    const raster = effectiveStepDownMM(EM6, 0, 20, pocketEngagementFraction('raster', 20))
    const adaptive = effectiveStepDownMM(EM6, 0, 20, pocketEngagementFraction('adaptive', 20))
    expect(adaptive).toBeGreaterThan(1.5 * raster)
    expect(adaptive).toBeLessThanOrEqual(EM6.maxDepthMM)
  })
})

describe('seedStepDownMM', () => {
  it('seeds half a diameter for a mill and a whole one for a drill', () => {
    // A conservative full-slot pass for a cutter; a drill pecks a diameter at a time.
    expect(seedStepDownMM(EM6)).toBe(3)
    expect(seedStepDownMM({ ...EM6, type: 'drill' })).toBe(6)
  })

  it('never seeds a depth the tool cannot reach', () => {
    expect(seedStepDownMM({ ...EM6, maxDepthMM: 2 })).toBe(2)
  })

  it('falls back to 3 mm with no usable tool', () => {
    expect(seedStepDownMM(null)).toBe(3)
    expect(seedStepDownMM(undefined)).toBe(3)
    expect(seedStepDownMM({ ...EM6, diameterMM: 0 })).toBe(3)
  })
})

describe('trochoidalEngagementFraction', () => {
  it('is the forward advance per loop as a fraction of the diameter', () => {
    expect(trochoidalEngagementFraction(EM6, 1)).toBeCloseTo(1 / 6, 9)
    expect(trochoidalEngagementFraction(EM6, 6)).toBeCloseTo(1, 9)
  })

  it('reads a zero-diameter tool as full engagement, the safe answer', () => {
    expect(trochoidalEngagementFraction({ ...EM6, diameterMM: 0 }, 1)).toBe(1)
  })
})

describe('feedsForTool — one operation\'s override', () => {
  it('scales cutting feed and plunge together, and leaves the spindle alone', () => {
    for (const autoFeedEnabled of [true, false]) {
      machine({ autoFeedEnabled, maxRateZMmMin: 0 })
      const plain = feedsForTool(EM6), slow = feedsForTool(EM6, { feedPercent: 70 })
      expect(slow.xyFeedMmMin).toBeCloseTo(plain.xyFeedMmMin * 0.7, 9)
      expect(slow.plungeMmMin).toBeCloseTo(plain.plungeMmMin * 0.7, 9)
      expect(slow.rpm).toBe(plain.rpm)
    }
  })

  it('gives the plunge its own, when it has one, and leaves the cutting feed to the feed\'s', () => {
    machine({ autoFeedEnabled: false, maxRateZMmMin: 0 })
    const plain = feedsForTool(EM6)
    const both = feedsForTool(EM6, { feedPercent: 70, plungePercent: 40 })
    expect(both.xyFeedMmMin).toBeCloseTo(plain.xyFeedMmMin * 0.7, 9)
    expect(both.plungeMmMin).toBeCloseTo(plain.plungeMmMin * 0.4, 9)
    const alone = feedsForTool(EM6, { plungePercent: 40 })
    expect(alone.xyFeedMmMin).toBe(plain.xyFeedMmMin)
    expect(alone.plungeMmMin).toBeCloseTo(plain.plungeMmMin * 0.4, 9)
    // Held at 100 while the feed is slowed: it does not follow.
    expect(feedsForTool(EM6, { feedPercent: 50, plungePercent: 100 }).plungeMmMin).toBe(plain.plungeMmMin)
  })

  it('runs at the very figure that was typed', () => {
    machine({ autoFeedEnabled: true, maxFeedMmMin: 0, maxRateZMmMin: 0 })
    const plain = feedsForTool(EM6)
    for (const want of [777, 1234, 1501.5]) expect(feedsForTool(EM6, { feedPercent: percentFor(want, plain.xyFeedMmMin) }).xyFeedMmMin).toBeCloseTo(want, 6)
    const rpm = plain.rpm - 1111
    expect(feedsForTool(EM6, { spindlePercent: percentFor(rpm, plain.rpm) }).rpm).toBe(rpm)
  })

  it('reads the rounded figure on screen, typed back, as no override', () => {
    expect(percentFor(1235, 1234.6)).toBe(100)
    expect(percentFor(1236, 1234.6)).not.toBe(100)
    expect(percentFor(900, 0)).toBe(100)   // nothing to be a percentage of
  })

  it('writes a slider\'s percentage whole and a typed one to a decimal', () => {
    expect([80, 102.8333, 99.96].map(fmtPercent)).toEqual(['80 %', '102.8 %', '100 %'])
  })

  it('never asks for more than the machine\'s max feed and Z rate', () => {
    machine({ autoFeedEnabled: false, maxFeedMmMin: 2600, maxRateZMmMin: 520 })
    expect(feedsForTool(EM6, { feedPercent: 150 })).toMatchObject({ xyFeedMmMin: 2600, plungeMmMin: 520 })
  })

  it('never asks the spindle for a speed outside its range', () => {
    machine({ autoFeedEnabled: false, minSpindleRpm: 16000, maxSpindleRpm: 20000 })
    expect(feedsForTool(EM6, { spindlePercent: 95 }).rpm).toBe(17100)
    expect(feedsForTool(EM6, { spindlePercent: 50 }).rpm).toBe(16000)
    expect(feedsForTool(EM6, { spindlePercent: 150 }).rpm).toBe(20000)
  })

  it('offers the spindle\'s own range as percentages, and every one of them is honoured', () => {
    machine({ autoFeedEnabled: false, minSpindleRpm: 16000, maxSpindleRpm: 27000 })
    const r = spindlePercentRange(EM6)   // 18000 rpm
    expect(r).toEqual({ min: 89, max: 150 })
    for (const pct of [r.min, r.max]) expect(feedsForTool(EM6, { spindlePercent: pct }).rpm).toBe(Math.round(18000 * pct / 100))
    // Three times the tool's speed is still reached.
    machine({ autoFeedEnabled: false, minSpindleRpm: 6000, maxSpindleRpm: 54000 })
    expect(feedsForTool(EM6, { spindlePercent: spindlePercentRange(EM6).max }).rpm).toBe(54000)
  })
})
