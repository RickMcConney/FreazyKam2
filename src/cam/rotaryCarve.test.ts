import { describe, it, expect } from 'vitest'
import { barSurface, Envelope, generateRotaryCarve, RadialMap, type CarveModel, type RotaryCarveParams } from './rotaryCarve'
import { maxCutRadiusMM, toolProfileHeightMM } from './geom'
import { RotaryField, type ToolSurface } from '../sim/rotaryField'
import type { Tool } from '../store/toolStore'
import type { MotionSegment } from '../store/toolpathStore'

const tool = (id: string, type: Tool['type'], diameterMM: number) => ({ id, name: id, type, diameterMM, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 40 }) as Tool
const BALL = tool('ball', 'ballnose', 3), MILL = tool('mill', 'endmill', 6)
const surface = (t: Tool, slimMM = 0): ToolSurface => {
  const R = maxCutRadiusMM(t) - slimMM, f = new Float32Array(514)
  for (let i = 0; i < 514; i++) f[i] = toolProfileHeightMM(t, Math.min(R, (i / 512) * R) + slimMM)
  return { R, f }
}

/** A block standing on Z: 12 x 8 across, 16 long. */
function block(name: string, atMM: number, turnDeg = 0): CarveModel {
  const [X, Y, Z] = [12, 8, 16]
  const c = (i: number) => [i & 1 ? X : 0, i & 2 ? Y : 0, i & 4 ? Z : 0]
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
  return { name, positions: new Float32Array(quads.flatMap(([a, b, d, e]) => [a, b, d, a, d, e].flatMap(c))), indices: null,
    bounds: { minX: 0, maxX: X, minY: 0, maxY: Y, minZ: 0, maxZ: Z }, place: { up: 'z+', turnDeg, scale: 1, atMM, across: true } }
}
/** A turned foot: Ø16 for 6 mm, then a square shoulder down to Ø8 for 10 more. Its base looks to the chuck. */
function foot(atMM: number): CarveModel {
  const n = 180, prof = [[0, 0], [0, 8], [6, 8], [6, 4], [16, 4], [16, 0]], pos: number[] = []
  const at = ([z, r]: number[], k: number) => [r * Math.cos(k / n * 2 * Math.PI), r * Math.sin(k / n * 2 * Math.PI), z]
  for (let i = 0; i + 1 < prof.length; i++) for (let k = 0; k < n; k++) {
    const a = at(prof[i], k), b = at(prof[i], k + 1), c = at(prof[i + 1], k + 1), d = at(prof[i + 1], k)
    pos.push(...a, ...c, ...b, ...a, ...d, ...c)
  }
  return { name: 'foot', positions: new Float32Array(pos), indices: null, bounds: { minX: -8, maxX: 8, minY: -8, maxY: 8, minZ: 0, maxZ: 16 }, place: { up: 'z+', turnDeg: 0, scale: 1, atMM, across: true } }
}
/** The block's own surface on the ray at `th`, away from its ends. */
const blockRadius = (th: number) => Math.min(6 / Math.max(1e-9, Math.abs(Math.sin(th))), 4 / Math.max(1e-9, Math.abs(Math.cos(th))))

const params = (over: Partial<RotaryCarveParams> = {}, bar: Partial<RotaryCarveParams['bar']> = {}): RotaryCarveParams => ({
  bar: { shape: 'round', lengthMM: 60, sizeMM: 18, chuckMM: 8, tailMM: 8, ...bar },
  direction: 'around', stepoverPercent: 12, stemMM: 4, safeHeightMM: 5,
  roughing: { tool: MILL, stepoverPercent: 40, stepDownMM: 2, allowanceMM: 0.4 }, ...over,
})

/** The bar after the program, the deepest an entry went straight down into it, and the most any rapid took off it. A rapid down beside a wall runs its
 *  side along it exactly, so rapids are judged with the tool a hair slimmer, as the app's own check does. */
function carve(segs: MotionSegment[], p: RotaryCarveParams, across = true, finish = BALL, cellMM = 0.25) {
  const field = new RotaryField(p.bar, cellMM), swept = p.bar.shape === 'round' ? p.bar.sizeMM / 2 : p.bar.sizeMM * Math.SQRT1_2
  const HAIR = 0.1
  let t = surface(p.roughing ? MILL : finish), slim = surface(p.roughing ? MILL : finish, HAIR), rapidTook = 0, plungeTook = 0
  for (let i = 1; i < segs.length; i++) {
    const s = segs[i], q = segs[i - 1]
    if (s.toolChange) { t = surface(finish); slim = surface(finish, HAIR); continue }
    if (s.z >= 0 && q.z >= 0) continue
    const go = (tool: ToolSurface) => field.carve(across ? q.x : q.y, q.a! * Math.PI / 180, swept + q.z, across ? s.x : s.y, s.a! * Math.PI / 180, swept + s.z, tool, s.rapid)
    if (s.rapid) rapidTook = Math.max(rapidTook, go(slim))
    if (!s.rapid && q.rapid && s.x === q.x && s.y === q.y && s.a === q.a) {
      const turn = ((s.a! % 360) + 360) % 360, k = Math.round((turn * Math.PI / 180) / field.dth) % field.na
      const stands = field.r[Math.round((across ? s.x : s.y) / field.du) * field.na + k]
      plungeTook = Math.max(plungeTook, stands - (swept + s.z))
    }
    go(t)
  }
  return { field, rapidTook, plungeTook }
}
const row = (f: RotaryField, u: number) => Array.from({ length: f.na }, (_, k) => f.r[Math.round(u / f.du) * f.na + k])

describe('a model carved on the bar', () => {
  for (const direction of ['around', 'along'] as const) for (const shape of ['round', 'square'] as const) {
    it(`comes out as it was drawn, neither cut into nor left thick: passes ${direction}, ${shape} bar`, () => {
      const p = params({ direction }, { shape, sizeMM: shape === 'round' ? 18 : 16 })
      const { field, rapidTook } = carve(generateRotaryCarve([block('b', 30)], BALL, true, p), p)
      let deepest = 0, proud = 0
      for (let u = 24; u <= 36; u += 1) row(field, u).forEach((r, k) => {
        const want = blockRadius(k * field.dth)
        deepest = Math.max(deepest, want - r); proud = Math.max(proud, r - want)
      })
      expect(deepest).toBeLessThan(0.08)
      expect(proud).toBeLessThan(0.2)
      expect(rapidTook).toBeLessThan(0.05)
    })
  }

  for (const shape of ['round', 'square'] as const) it(`comes out the same climbing as conventional, ${shape} bar`, () => {
    const p = params({ climb: true }, { shape, sizeMM: shape === 'round' ? 18 : 16 })
    p.roughing!.climb = true
    const { field, rapidTook, plungeTook } = carve(generateRotaryCarve([block('b', 30, 20)], BALL, true, p), p)
    let deepest = 0, proud = 0
    for (let u = 24; u <= 36; u += 1) row(field, u).forEach((r, k) => {
      const want = blockRadius(k * field.dth - 20 * Math.PI / 180), other = blockRadius(k * field.dth + 20 * Math.PI / 180)
      deepest = Math.max(deepest, Math.min(want, other) - r); proud = Math.max(proud, r - Math.max(want, other))
    })
    const same = carve(generateRotaryCarve([block('b', 30, 20)], BALL, true, { ...p, climb: false }), p).field
    for (let u = 24; u <= 36; u += 1) row(field, u).forEach((r, k) => expect(Math.abs(r - row(same, u)[k])).toBeLessThan(0.2))
    expect(deepest).toBeLessThan(0.08); expect(proud).toBeLessThan(0.2)
    expect(rapidTook).toBeLessThan(0.05); expect(plungeTook).toBeLessThan(2.5)
  })

  it('cuts with the wood left standing on the left of the tool, and on its right when it climbs, as for any M3 spindle', () => {
    // Over the top of the bar, seen from above: A up brings the -Y side to the top (the frame in
    // rotaryModel: theta turns from W towards -V), so it carries the wood towards +Y, so the tool goes
    // over it towards -Y. The side it has yet to cut is the way it creeps, +X.
    const hand = (climb: boolean) => {
      const cuts = generateRotaryCarve([block('b', 30)], BALL, true, params({ climb, roughing: undefined })).filter((s) => !s.rapid)
      const a = cuts[cuts.length - 1].a! - cuts[0].a!, creep = cuts[cuts.length - 1].x - cuts[0].x
      const fy = -Math.sign(a)
      return Math.sign(fy * Math.sign(creep)) > 0 ? 'right' : 'left'
    }
    expect(hand(false)).toBe('left'); expect(hand(true)).toBe('right')
  })

  it('is roughed a layer to the chuck and a layer back, A turning back with it, and finished one way only', () => {
    for (const climb of [false, true]) {
      const p = params({ climb }, { sizeMM: 24 })
      p.roughing!.climb = climb
      const segs = generateRotaryCarve([foot(30)], BALL, true, p), at = segs.findIndex((s) => s.toolChange)
      // Every cut along the bar: which way it creeps, against which way A turns.
      const ways = (s: MotionSegment[]) => s.flatMap((q, i) => {
        const o = s[i - 1], du = o ? q.x - o.x : 0, da = o ? q.a! - o.a! : 0
        return o && !q.rapid && Math.abs(du) > 1e-6 && Math.abs(da) > 1 ? [[Math.sign(du), Math.sign(du * da)]] : []
      })
      const rough = ways(segs.slice(0, at)), finish = ways(segs.slice(at + 1))
      expect(rough[0][0]).toBe(-1)   // from the tail first
      expect(new Set(rough.map((w) => w[0]))).toEqual(new Set([-1, 1]))
      // The wood still to cut stays on one hand of the tool whichever way it goes. (A ramp backs over its own start.)
      const hand = climb ? -1 : 1
      expect(rough.filter((w) => w[1] !== hand).length).toBe(0)
      expect(new Set(finish.map((w) => w[0]))).toEqual(new Set([1]))
      // Over the piece A never winds up more than a layer or two of turns. (The base's two spirals, last, go one way.)
      const base = segs.findIndex((s) => !s.rapid && s.x < 19.5)
      expect(base).toBeGreaterThan(at / 2)
      const a = segs.slice(0, base).map((s) => s.a!), all = rough.length / 100
      expect(all).toBeGreaterThan(1)
      expect(Math.max(...a) - Math.min(...a)).toBeLessThan(2 * 360 * 12)
    }
  })

  it('leaves the stem at the base thick until the rest of the piece is roughed, and starts with the piece nearest the tail', () => {
    for (const direction of ['around', 'along'] as const) {
      const p = params({ direction }, { lengthMM: 100 })
      const segs = generateRotaryCarve([block('one', 28), block('two', 62)], BALL, true, p)
      const cuts = segs.slice(0, segs.findIndex((s) => s.toolChange)).filter((s) => !s.rapid)
      const first = (a: number, b: number) => cuts.findIndex((s) => s.x > a && s.x < b), last = (a: number, b: number) => cuts.length - 1 - [...cuts].reverse().findIndex((s) => s.x > a && s.x < b && s.z < -2)
      // The mill is 6 mm: 3 off a piece's end it is over the stem alone. Pieces lie 20 to 36 and 54 to 70.
      expect(last(56, 74)).toBeLessThan(first(46, 51))
      expect(last(38, 74)).toBeLessThan(first(12, 33))
      expect(last(22, 33)).toBeLessThan(first(12, 17))
      // Far enough apart for a rib to stand between them, too.
      const far = generateRotaryCarve([block('one', 28), block('two', 82)], BALL, true, params({ direction }, { lengthMM: 120 }))
      const rough = far.slice(0, far.findIndex((s) => s.toolChange)).filter((s) => !s.rapid)
      expect(rough.findIndex((s) => s.x < 50)).toBeGreaterThan(rough.length - 1 - [...rough].reverse().findIndex((s) => s.x > 60))
    }
  })

  it('goes from layer to layer and down a square face without lifting', () => {
    const p = params({}, { sizeMM: 24 }), segs = generateRotaryCarve([foot(30)], BALL, true, p)
    const rough = segs.slice(0, segs.findIndex((s) => s.toolChange))
    // Four or five layers over the piece, as many over its base, and three square faces: to each of the five once.
    expect(rough.filter((s, i) => i > 0 && s.rapid && s.z > rough[i - 1].z + 0.01).length).toBeLessThanOrEqual(5)
    // No deeper into the wood at once than its step for it.
    const { plungeTook, rapidTook } = carve(rough, p)
    expect(plungeTook).toBeLessThan(0.5); expect(rapidTook).toBeLessThan(0.05)
  })

  it('cuts the stem at the base one mill wide off the base by the allowance, then once more down against it, the bar turning one way', () => {
    for (const [climb, bit] of [[false, MILL], [true, MILL], [false, tool('round', 'ballnose', 6)]] as const) {
      const p = params({ climb }, { sizeMM: 24 })
      p.roughing!.climb = climb; p.roughing!.tool = bit
      const segs = generateRotaryCarve([foot(30)], BALL, true, p), rough = segs.slice(0, segs.findIndex((s) => s.toolChange))
      // The base lies at 22, the mill's middle 3 off it. Everything nearer the chuck than its edge on the piece:
      const at = rough.findIndex((s) => !s.rapid && s.x < 19.5), base = rough.slice(at).filter((s) => s.x < 19.5 && !s.rapid)
      const places = [...new Set(base.map((s) => s.x))]
      expect(places.length).toBe(2)
      expect(places[0]).toBeCloseTo(18.6, 2); expect(places[1]).toBeCloseTo(18.99, 2)
      const ways = new Set(base.slice(1).map((s, i) => (s.x !== base[i].x ? 0 : Math.sign(s.a! - base[i].a!))).filter(Boolean))
      expect(ways).toEqual(new Set([climb ? -1 : 1]))
      // Down all the way, a step's depth to a turn at most.
      for (let i = 1; i < base.length; i++) if (base[i].x === base[i - 1].x) expect(base[i].z).toBeLessThanOrEqual(base[i - 1].z + 1e-3)
      const steepest = Math.max(...base.slice(1).map((s, i) => (s.x !== base[i].x ? 0 : base[i].z - s.z) / Math.max(1e-9, Math.abs(s.a! - base[i].a!)) * 360))
      expect(steepest).toBeLessThanOrEqual(2 + 1e-6)
      const { field } = carve(rough, p)
      const bare = barSurface('round', 24)
      expect(Math.max(...row(field, 19))).toBeLessThan(2.6)
      row(field, 15.25).forEach((r, k) => expect(r).toBeCloseTo(bare(k * field.dth), 5))
    }
  })

  it('leaves room at the base for a finishing bit wider than the mill', () => {
    const wide = tool('wide', 'ballnose', 10), p = params({}, { sizeMM: 24 })
    const { field, rapidTook } = carve(generateRotaryCarve([foot(32)], wide, true, p), p, true, wide)
    expect(Math.max(...row(field, 20))).toBeLessThan(3.2)
    expect(rapidTook).toBeLessThan(0.05)
  })

  it('keeps the edge of a shoulder whole beside pieces that stand close, passes along', () => {
    const p = params({ direction: 'along' }, { lengthMM: 100, sizeMM: 20 })
    const segs = generateRotaryCarve([block('a', 25), block('b', 47), foot(69)], BALL, true, p)
    const { field, rapidTook } = carve(segs.slice(0, segs.findIndex((s) => s.toolChange)), p, true, BALL, 0.1)
    // The foot's base lies at 61: a tenth of a millimetre in from it.
    expect(Math.min(...row(field, 61.1))).toBeGreaterThan(7.95)
    expect(rapidTook).toBeLessThan(0.05)
  }, 20000)

  it('hangs on its stems, and what is held by the chuck and the tailstock is not touched', () => {
    const p = params()
    const { field } = carve(generateRotaryCarve([block('b', 30)], BALL, true, p), p)
    for (const u of [20, 40]) for (const r of row(field, u)) { expect(r).toBeGreaterThan(1.95); expect(r).toBeLessThan(2.6) }
    const bare = barSurface('round', 18)
    for (const u of [3, 7, 53, 57]) row(field, u).forEach((r, k) => expect(r).toBeCloseTo(bare(k * field.dth), 5))
  })

  it('is roughed by a mill that ramps into the wood at every entry, never straight down its step', () => {
    for (const direction of ['around', 'along'] as const) {
      const p = params({ direction }), segs = generateRotaryCarve([block('b', 30)], BALL, true, p)
      expect(carve(segs.slice(0, segs.findIndex((s) => s.toolChange)), p).plungeTook).toBeLessThan(0.3)
    }
  })

  it('is cut right off the end of a bar with no tailstock', () => {
    const p = params({}, { tailMM: 0, freeEnd: true })
    const { field } = carve(generateRotaryCarve([block('b', 50)], BALL, true, p), p)
    expect(Math.max(...row(field, 59.75))).toBeLessThan(0.2)
    expect(Math.min(...row(field, 50))).toBeGreaterThan(3.9)
  })

  it('stays over the centreline, turning, whichever way the bar lies', () => {
    const p = params()
    const across = generateRotaryCarve([block('b', 30)], BALL, true, p), up = generateRotaryCarve([block('b', 30)], BALL, false, p)
    expect(new Set(across.map((s) => s.y))).toEqual(new Set([9]))
    expect(up.map((s) => [s.y, s.x, s.z, s.a])).toEqual(across.map((s) => [s.x, s.y, s.z, s.a]))
    expect(Math.max(...across.map((s) => s.a!)) - Math.min(...across.map((s) => s.a!))).toBeGreaterThan(3600)
  })

  it('roughs every piece before the one tool change, and starts and ends clear of the bar', () => {
    const p = params({}, { lengthMM: 100 })
    const segs = generateRotaryCarve([block('one', 28), block('two', 62)], BALL, true, p)
    const at = segs.findIndex((s) => s.toolChange)
    expect(segs.filter((s) => s.toolChange).map((s) => s.toolChange)).toEqual(['ball'])
    const cuts = segs.slice(0, at).filter((s) => !s.rapid).map((s) => s.x)
    expect([Math.min(...cuts) < 28, Math.max(...cuts) > 62]).toEqual([true, true])
    for (const s of [segs[0], segs[at], segs[segs.length - 1]]) expect(s.z).toBeCloseTo(5)
  })

  it('refuses pieces that overlap or run into an end that is held', () => {
    expect(() => generateRotaryCarve([block('one', 28), block('two', 36)], BALL, true, params())).toThrow(/one and two overlap/)
    expect(() => generateRotaryCarve([block('b', 12)], BALL, true, params())).toThrow(/end of the bar that is held/)
    expect(() => generateRotaryCarve([], BALL, true, params())).toThrow(/no model/)
  })

  // A taper's side leans 5 degrees, so what it finishes square across the bar comes out a cone.
  const TAPER = { ...tool('taper', 'taper', 1), vbitAngleDeg: 5, maxDepthMM: 25 } as Tool
  /** Where along the bar the wood of a face stands at each radius, all round: the spread is how far it is from flat. */
  const face = (f: RotaryField, from: number, to: number, radii: number[]) => {
    const at: number[] = [], step = Math.sign(to - from)
    for (const r of radii) for (let k = 0; k < f.na; k += 9) {
      let i = Math.round(from / f.du)
      while (i !== Math.round(to / f.du) && f.r[i * f.na + k] < r) i += step
      at.push(i * f.du)
    }
    return { min: Math.min(...at), max: Math.max(...at) }
  }
  for (const direction of ['around', 'along'] as const) for (const climb of [false, true]) {
    it(`has a flat base and flat shoulders under a tapered finish: the mill cuts them to size, passes ${direction}${climb ? ', climbing' : ''}`, () => {
      const p = params({ direction, climb, stepoverPercent: 30 }); p.roughing!.climb = climb
      const { field, rapidTook } = carve(generateRotaryCarve([foot(30)], TAPER, true, p), p, true, TAPER, 0.1)
      const base = face(field, 18, 26, [3, 4, 5, 6, 7, 7.7]), shoulder = face(field, 34, 24, [5, 6, 7, 7.7])
      expect(base.min).toBeGreaterThan(21.85); expect(base.max).toBeLessThan(22.15)
      expect(shoulder.min).toBeGreaterThan(27.85); expect(shoulder.max).toBeLessThan(28.15)
      expect(rapidTook).toBeLessThan(0.05)
    }, 20000)
  }

  it('is finished past a flat end after all where a held end leaves no room for the mill beside it', () => {
    const p = params({ stepoverPercent: 30 }), near = foot(20)   // its base 4 mm from the chuck's stock, the mill 6 across
    const { field } = carve(generateRotaryCarve([near], TAPER, true, p), p, true, TAPER, 0.1)
    expect(Math.min(...row(field, 14))).toBeGreaterThan(7.8)
    expect(Math.max(...row(field, 11.4))).toBeLessThan(7.5)   // the finish has been down beside the base
  }, 20000)
})

describe('the sliced target', () => {
  const TAU = 2 * Math.PI
  const near = (a: number, b: number) => { const d = Math.abs(a - b) % TAU; return Math.min(d, TAU - d) }
  /** The foot (see above) lying on the bar from u = 5, in the bar's frame: along, V, W. */
  const lying = () => { const p = foot(0).positions, q = new Float32Array(p.length); for (let i = 0; i < p.length; i += 3) { q[i] = p[i + 2] + 5; q[i + 1] = p[i]; q[i + 2] = p[i + 1] } return q }
  const sliced = (p: Float32Array) => { const m = new RadialMap(0, 26, 600, 0.09); m.addMesh(p, null); m.finish(); return m }

  it('has every cell the surface runs through, at the radius it has there', () => {
    const m = sliced(lying())
    for (let i = 0; i < m.nu; i++) {
      const u = (i + 0.5) * m.du, want = u < 5 || u > 21 ? 0 : u < 11 ? 8 : 4
      if (Math.min(...[5, 11, 21].map((e) => Math.abs(u - e))) < m.du) continue
      for (let k = 0; k < m.na; k++) expect(Math.abs(m.rho[i * m.na + k] - want)).toBeLessThan(0.01)
    }
  })

  it('keeps the rim of a face square across the bar where it is drawn, though no slice meets it', () => {
    const at = 5.02, n = 90, p: number[] = []
    for (let k = 0; k < n; k++) p.push(at, 0, 0, at, 8 * Math.cos(k / n * TAU), 8 * Math.sin(k / n * TAU), at, 8 * Math.cos((k + 1) / n * TAU), 8 * Math.sin((k + 1) / n * TAU))
    const m = sliced(new Float32Array(p)), i = Math.floor(at / m.du)
    expect(Math.abs((i + 0.5) * m.du - at)).toBeGreaterThan(1e-3)
    for (let k = 0; k < m.na; k++) { expect(m.su[i * m.na + k]).toBeCloseTo(at, 4); expect(Math.abs(m.rho[i * m.na + k] - 8)).toBeLessThan(0.01) }
  })

  it('reads a face that hides another from the centreline as both of them', () => {
    // Two square plates across one ray, one above the other.
    const plate = (w: number) => [[5, -3, w], [9, -3, w], [9, 3, w], [5, -3, w], [9, 3, w], [5, 3, w]].flat()
    const m = sliced(new Float32Array([...plate(6), ...plate(3)])), at = Math.floor(7 / m.du) * m.na
    expect(m.rho[at]).toBeCloseTo(6, 2); expect(m.inner[at]).toBeCloseTo(3, 2)
  })

  for (const [name, t, grow] of [['a taper', { ...tool('t', 'taper', 1), vbitAngleDeg: 5, maxDepthMM: 25 } as Tool, 0], ['a ball', BALL, 0], ['a mill with its allowance', MILL, 0.4]] as const) {
    it(`gives ${name} the height that looking at every cell gives, wherever it is asked and in any order`, () => {
      // Lumps of every size with gaps between, a second surface under some: nothing for a bound to be lucky with.
      let seed = 7
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
      const m = new RadialMap(0, 12, 250, 0.2)
      for (let n = 0; n < 9000; n++) { const th = rnd() * TAU, r = 1 + 6 * rnd() * (Math.sin(3 * th) > 0 ? 1 : 0.4); m.add(rnd() * 12, -r * Math.sin(th), r * Math.cos(th)) }
      m.finish()
      const env = new Envelope(m, t, grow), R = maxCutRadiusMM(t), narrow = R / (R + grow)
      const f = new Float32Array(1026)
      for (let i = 0; i < 1026; i++) f[i] = toolProfileHeightMM(t, Math.min(R, (i / 1024) * R))
      const every = (u: number, th: number) => {
        let best = 0
        for (let q = 0; q < m.rho.length; q++) for (const [r, a, w] of [[m.rho[q], m.sth[q], m.su[q]], [m.inner[q], m.innerTh[q], m.innerU[q]]]) {
          // A near surface a hair behind the far one is the same one, steep (HIDDEN_MM).
          if (r === 0 || near(a, th) >= Math.PI / 2 || (r === m.inner[q] && r !== m.rho[q] && m.rho[q] - r < 0.3)) continue
          const d = Math.hypot(r * Math.sin(near(a, th)) * narrow, w - u)
          if (d <= R) best = Math.max(best, r * Math.cos(near(a, th)) - f[Math.floor((d / R) * 1024)])
        }
        return best > 0 ? best + grow : 0
      }
      for (let n = 0; n < 1500; n++) {
        const u = rnd() * 13 - 0.5, th = n % 5 === 0 ? TAU - 1e-3 * rnd() : rnd() * TAU
        expect(Math.abs(env.at(u, th) - every(u, th))).toBeLessThan(1e-4)
      }
    })
  }
})
