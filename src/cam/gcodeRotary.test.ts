import { describe, it, expect, beforeEach } from 'vitest'
import { compactMotionLine, generateGcode, rotaryLetter, unknownModal, withoutRotaryWord, withRotaryWord } from './gcode'
import { programRapids } from './programFacts'
import { DEFAULT_ROTARY, rotaryFrame, type RotaryStock } from './rotary'
import { barOf, readBarComment } from './barComment'
import { BUILTIN_PROFILES, type PostProcessorProfile } from '../store/postProcessorStore'
import { machineMotionLimits, stockZOffsetMM, useWorkpieceStore } from '../store/workpieceStore'
import { parseGcode } from '../sim/gcodeParser'
import type { Tool } from '../store/toolStore'
import type { AnyOperation, MotionSegment } from '../store/toolpathStore'

const POST: PostProcessorProfile = {
  ...BUILTIN_PROFILES[0], id: 'p', modalOutput: false, unitMode: 'mm', commentStyle: 'semicolon', startGcode: 'G21\nG90', endGcode: 'M30',
  spindleOnTemplate: 'M3 S{s}', spindleOffGcode: 'M5', rapidTemplate: 'G0 X{x} Y{y} Z{z}', cutTemplate: 'G1 X{x} Y{y} Z{z} F{f}', outputArcs: true,
}
const TOOLS = { t: { id: 't', name: 'Ball', type: 'ballnose', diameterMM: 3, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 40 } as Tool }
const op = (segments: MotionSegment[], id = 'r') => ({ id, name: id, type: 'rotary3d', toolId: 't', pathId: 'm', direction: 'around', stepoverPercent: 10, stemMM: 8, status: 'done', visible: true, color: '#fff', segments }) as AnyOperation
const at = (x: number, z: number, a: number, rapid = false): MotionSegment => ({ x, y: 25, z, a, rapid })
const bar = (over: Partial<RotaryStock> = {}) => useWorkpieceStore.getState().setRotary({ ...DEFAULT_ROTARY, ...over, flat: { widthMM: 300, heightMM: 200, thicknessMM: 18, origin: 'bottom-left', zOrigin: 'top' } })
const lines = (ops: AnyOperation[], post = POST) => generateGcode(ops, TOOLS, 'p', post).split('\n')
const moves = (ops: AnyOperation[]) => lines(ops).filter((l) => /^G[01] X/.test(l))

beforeEach(() => {
  useWorkpieceStore.setState({ rotary: null, machineXDir: 'right', autoFeedEnabled: false, maxFeedMmMin: 0, spindleType: 'vfd', maxRateADegMin: 1e6, accelADegS2: 200, safeHeightMM: 5 })
  bar()
})

describe('a rotary carve in G-code', () => {
  it('says A on every move, measured from the work zero with Z from the centreline', () => {
    // The zero lies 25 mm along; the bar sweeps 25.
    expect(moves([op([at(40, 5, 0, true), at(40, -5, 0), at(50, -5, 90)])]).map((l) => l.replace(/ F.*/, ''))).toEqual([
      'G0 X15.000 Y0.000 Z30.000 A0.000', 'G1 X15.000 Y0.000 Z20.000 A0.000', 'G1 X25.000 Y0.000 Z20.000 A90.000'])
  })
  it('goes up before it goes anywhere', () => {
    const all = lines([op([at(40, 5, 0, true), at(40, -5, 0)])])
    expect(all.find((l) => /^G0/.test(l))).toBe('G0 Z30.000')
  })
  it('counts A back on a machine whose axis runs from the tail to the chuck', () => {
    useWorkpieceStore.getState().setMachineXDir('left')
    expect(moves([op([at(40, 5, 0, true), at(40, -5, 90)])])[1]).toMatch(/A-90\.000/)
  })
  it('raises F to keep the feed on the wood, a degree being a millimetre to the controller', () => {
    // A quarter turn at 20 mm out is 31.4 mm of wood and 90 counted.
    const f = (ls: string[]) => Number(/F([\d.]+)/.exec(ls[2])![1])
    const quarter = [op([at(40, 5, 0, true), at(40, -5, 0), at(40, -5, 90)])]
    expect(f(moves(quarter)) / (1000 * 90 / (Math.PI * 10))).toBeCloseTo(1, 2)
    useWorkpieceStore.setState({ maxRateADegMin: 1800 })
    expect(f(moves(quarter))).toBeCloseTo(1800, 0)
  })
  it('never unwinds: the next carve takes A up at the turn it stands on, and its zero is moved at the end', () => {
    const spin = [at(40, 5, 0, true), at(40, -5, 0), at(50, -5, 1090)]
    const all = lines([op(spin, 'one'), op(spin, 'two')])
    const as = all.flatMap((l) => (/^G[01] X.* A(-?[\d.]+)/.exec(l) ?? []).slice(1, 2).map(Number))
    expect(as).toEqual([0, 0, 1090, 1080, 1080, 2170])
    expect(all).toContain('G10 L20 P0 A10.000')
    expect(lines([op([at(40, 5, 0, true), at(50, -5, 90)])]).join('\n')).not.toMatch(/G10/)
  })
  it('leaves A out of a line that does not change it, in the compact output', () => {
    const st = unknownModal()
    expect(compactMotionLine('G1 X1.000 Y0.000 Z2.000 A90.000 F500', st)).toContain('A90.000')
    Object.assign(st, { g: 1, x: 1, y: 0, z: 2, a: 90, f: 500 })
    expect(compactMotionLine('G1 X3.000 Y0.000 Z2.000 A90.000 F500', st)).toBe('X3.000')
    expect(compactMotionLine('G1 X3.000 Y0.000 Z2.000 A95.000 F500', st)).toBe('A95.000')
  })
  it('names the bar it is for before any move, in either comment style and in an inch program too', () => {
    const ops = [op([at(40, 5, 0, true), at(40, -5, 0)])]
    for (const over of [{}, { commentStyle: 'parenthesis' as const }, { unitMode: 'in' as const }]) {
      const all = lines(ops, { ...POST, ...over }), named = all.findIndex((l) => l.includes('Rotary bar:'))
      expect(readBarComment(all.join('\n'))).toEqual(barOf(useWorkpieceStore.getState().rotary!))
      expect(named).toBeLessThan(all.findIndex((l) => /^G/.test(l)))
    }
  })
  it('a flat board never hears of A', () => {
    useWorkpieceStore.getState().setRotary(null)
    const flat = { ...op([]), type: 'profile', side: 'outside', depthMM: 1, stepDownMM: 1, direction: 'climb', rampIn: false, segments: [{ x: 0, y: 0, z: 5, rapid: true }, { x: 0, y: 0, z: -1, rapid: false }, { x: 9, y: 0, z: -1, rapid: false }] } as unknown as AnyOperation
    expect(moves([flat]).join()).not.toMatch(/A/)
    expect(lines([flat]).join('\n')).not.toContain('Rotary bar')
  })
})

describe('the rotary in a profile\'s own templates', () => {
  const SPIN = [op([at(40, 5, 0, true), at(40, -5, 0), at(40, -5, 1090)])]
  const inPost = (over: Partial<PostProcessorProfile>) => lines(SPIN, { ...POST, ...over })
  it('is added to a template that leaves it out, before the feed and before any comment', () => {
    expect(withRotaryWord('G1 X{x} Y{y} Z{z} F{f}')).toBe('G1 X{x} Y{y} Z{z} A{a} F{f}')
    expect(withRotaryWord('G1 X{x} Y{y} Z{z} F{f} ; cut')).toBe('G1 X{x} Y{y} Z{z} A{a} F{f} ; cut')
    expect(withRotaryWord('G1 X{x} Y{y} Z{z} F{f} (cut)')).toBe('G1 X{x} Y{y} Z{z} A{a} F{f} (cut)')
    expect(withRotaryWord('G0 X{x} Y{y} Z{z};go')).toBe('G0 X{x} Y{y} Z{z} A{a};go')
    expect(withRotaryWord('G1 F{f} X{x} Y{y} Z{z}')).toBe('G1 F{f} X{x} Y{y} Z{z} A{a}')
  })
  it('turns the bar in a program whose moves carry comments', () => {
    const p = parseGcode(inPost({ cutTemplate: 'G1 X{x} Y{y} Z{z} F{f} ; cut' }).join('\n'))
    expect(p.segments[p.segments.length - 1].a).toBe(1090)
  })
  it('goes where {a} is, once, under the letter the profile gives it, in the rapids and the last reset too', () => {
    const all = inPost({ cutTemplate: 'G1 B{a} X{x} Y{y} Z{z} F{f}' })
    expect(all.filter((l) => /^G1/.test(l))[1]).toMatch(/^G1 B1090\.000 X\S+ Y\S+ Z\S+ F\S+$/)
    expect(all.find((l) => /^G0 X/.test(l))).toMatch(/ B0\.000$/)
    expect(all).toContain('G10 L20 P0 B10.000')
    expect(all.filter((l) => /^G/.test(l)).join()).not.toMatch(/A/)
    expect(rotaryLetter(POST)).toBe('A')
  })
  it('keeps a move that only turns, and turns the simulator, when the axis is called B', () => {
    const p = parseGcode(inPost({ cutTemplate: 'G1 X{x} Y{y} Z{z} B{a} F{f}', modalOutput: true }).join('\n'))
    expect(p.segments[p.segments.length - 1]).toMatchObject({ prevA: 0, a: 1090 })
  })
  it('is left out whole on a flat job, so one profile does for both', () => {
    expect(withoutRotaryWord('G1 X{x} Y{y} Z{z} A{a} F{f}')).toBe('G1 X{x} Y{y} Z{z} F{f}')
    useWorkpieceStore.getState().setRotary(null)
    const flat = { ...op([]), type: 'profile', side: 'outside', depthMM: 1, stepDownMM: 1, direction: 'climb', rampIn: false, segments: [{ x: 0, y: 0, z: 5, rapid: true }, { x: 0, y: 0, z: -1, rapid: false }, { x: 9, y: 0, z: -1, rapid: false }] } as unknown as AnyOperation
    const own = lines([flat], { ...POST, rapidTemplate: 'G0 X{x} Y{y} Z{z} A{a}', cutTemplate: 'G1 X{x} Y{y} Z{z} A{a} F{f}' }).filter((l) => /^G[01] X/.test(l))
    expect(own).toEqual(moves([flat]))
  })
})

describe('the program read back', () => {
  it('follows one rotary axis: the first it meets', () => {
    const last = (g: string) => { const s = parseGcode(g).segments; return s[s.length - 1].a }
    expect(last('G21 G90\nG0 X0 Y0 Z5 B0\nG1 B90 F500')).toBe(90)
    expect(last('G21 G90\nG0 X0 Y0 Z5 A0\nG1 A45 B90 F500')).toBe(45)
  })
  it('knows where A is at each end of a move, and times a turn by what A can do', () => {
    useWorkpieceStore.setState({ maxRateADegMin: 3600 })
    const p = parseGcode('G21 G90\nG0 X0 Y0 Z5 A0\nG1 X1 A360 F100000', undefined, machineMotionLimits())
    const last = p.segments[p.segments.length - 1]
    expect([last.prevA, last.a]).toEqual([0, 360])
    // 60 degrees a second.
    expect(p.totalTimeS).toBeGreaterThan(6)
    expect(p.totalTimeS).toBeLessThan(7)
  })
  it('finds a rapid that turns the bar into the tool, and none in one that lifts first', () => {
    const w = useWorkpieceStore.getState()
    const hits = (segs: MotionSegment[]) => programRapids({
      gcode: generateGcode([op(segs)], TOOLS, 'p', POST), opStarts: [{ opId: 'r', line: 0 }], zOffMM: stockZOffsetMM(w), xDir: 'right',
      stock: { widthMM: 200, heightMM: 50, thicknessMM: 50, orgX: 25, orgY: 25 }, rotary: rotaryFrame(w.rotary!, 'right'),
    }).length
    expect(hits([at(60, 5, 0, true), at(60, -5, 0), at(60, -5, 180, true), at(60, 5, 180, true)])).toBeGreaterThan(0)
    expect(hits([at(60, 5, 0, true), at(60, -5, 0), at(60, 5, 0, true), at(60, 5, 180, true)])).toBe(0)
  })
})
