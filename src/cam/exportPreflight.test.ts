// The export preflight — the report read while deciding whether to run a job. Every
// warning here is the last chance to say that the file is not what the user thinks it
// is: an operation missing from it, a cut outside the stock or through it, a feed that
// will break the bit. Each is checked both ways: it fires when it should, and it stays
// quiet on a clean job, since a report that always warns is one nobody reads.
import { describe, it, expect, beforeEach } from 'vitest'
import { buildExportPreflight } from './exportPreflight'
import { SHEET_GAP_MM } from './sheets'
import { aimChipLoad } from './feeds'
import { useToolpathStore, type AnyOperation, type MotionSegment } from '../store/toolpathStore'
import { useToolStore, type Tool } from '../store/toolStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'

const endmill = (over: Partial<Tool> = {}): Tool => ({
  id: 'em', name: 'Endmill 6', type: 'endmill', diameterMM: 6, fluteCount: 2,
  rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25, ...over,
})

// A tool whose programmed chip load is `ratio` × the target the preflight judges it by.
function toolAtChipLoad(ratio: number, over: Partial<Tool> = {}): Tool {
  const t = endmill(over)
  const { material, machineRigidity } = useWorkpieceStore.getState()
  const aim = aimChipLoad(t.type, t.diameterMM, material, machineRigidity)
  return { ...t, xyFeedMmMin: Math.round(aim * ratio * t.rpm * t.fluteCount) }
}

// A square pass around (x0,y0)-(x1,y1) at depth z, entered and left by rapids.
const square = (x0: number, y0: number, x1: number, y1: number, z = -3): MotionSegment[] => [
  { x: x0, y: y0, z: 5, rapid: true },
  { x: x0, y: y0, z, rapid: false },
  { x: x1, y: y0, z, rapid: false },
  { x: x1, y: y1, z, rapid: false },
  { x: x0, y: y1, z, rapid: false },
  { x: x0, y: y0, z, rapid: false },
  { x: x0, y: y0, z: 5, rapid: true },
]

let seq = 0
function op(over: Record<string, unknown> = {}): AnyOperation {
  seq++
  return {
    id: `op${seq}`, name: `Pocket ${seq}`, type: 'pocket', toolId: 'em', status: 'done',
    segments: square(10, 10, 50, 40), color: '#fff', visible: true,
    pathId: 'p', islandIds: [], depthMM: 3, stepDownMM: 3, stepoverPercent: 40, passAngleDeg: 0,
    direction: 'climb', strategy: 'raster', rampIn: false,
    ...over,
  } as AnyOperation
}

const setOps = (...operations: AnyOperation[]) => useToolpathStore.setState({ operations })
const texts = () => buildExportPreflight().warnings.map(w => `${w.level}: ${w.text}`)
const has = (re: RegExp) => texts().some(t => re.test(t))

beforeEach(() => {
  seq = 0
  useWorkpieceStore.setState({
    widthMM: 200, heightMM: 100, thicknessMM: 18, origin: 'bottom-left', zOrigin: 'top',
    units: 'mm', material: 'mdf', safeHeightMM: 5, maxFeedMmMin: 0,
    minSpindleRpm: 8000, maxSpindleRpm: 24000, machineRigidity: 3, autoFeedEnabled: false,
    tableLimitWidthMM: 0, tableLimitHeightMM: 0, tableLimitDepthMM: 0,
    // Acceleration off, so a fixture's feed is the feed it runs at: the corner warning has
    // its own tests below, and every other test here is about something else.
    accelXYMmS2: 0, accelZMmS2: 0, junctionDeviationMM: 0.01, maxRateZMmMin: 0,
  })
  useToolStore.setState({ tools: [toolAtChipLoad(1)] })
  const pp = usePostProcessorStore.getState()
  usePostProcessorStore.setState({ activeId: pp.profiles.find(p => p.unitMode === 'mm')!.id })
  setOps()
})

describe('a clean job', () => {
  it('reports no toolpaths and no warnings for an empty program', () => {
    const p = buildExportPreflight()
    expect(p.hasToolpaths).toBe(false)
    expect(p.job.extents).toBeNull()
    expect(p.job.estimatedTimeS).toBe(0)
    expect(p.warnings).toEqual([])
  })

  it('raises no warning for one in-stock operation with one well-fed tool', () => {
    setOps(op())
    const p = buildExportPreflight()
    expect(p.hasToolpaths).toBe(true)
    expect(p.job.operationCount).toBe(1)
    expect(p.warnings).toEqual([])
  })
})

describe('what the job summary counts', () => {
  it('counts only visible, generated operations with a toolpath — never imported G-code', () => {
    setOps(op(), op({ type: 'gcode' }), op({ visible: false }), op({ status: 'error' }), op({ segments: [] }))
    expect(buildExportPreflight().job.operationCount).toBe(1)
  })

  it('reports extents relative to the work origin, as the G-code writes them', () => {
    setOps(op({ segments: square(10, 20, 60, 70, -4) }))
    expect(buildExportPreflight().job.extents).toEqual({ minX: 10, maxX: 60, minY: 20, maxY: 70, minZ: -4, maxZ: 5 })
    useWorkpieceStore.setState({ origin: 'center' })
    expect(buildExportPreflight().job.extents).toEqual({ minX: -90, maxX: -40, minY: -30, maxY: 20, minZ: -4, maxZ: 5 })
  })

  it('reports the deepest cut as a positive depth', () => {
    setOps(op({ segments: square(10, 10, 20, 20, -2) }), op({ segments: square(30, 30, 40, 40, -7.5) }))
    expect(buildExportPreflight().job.deepestCutMM).toBe(7.5)
  })

  it('lists each tool once, in the order the job first uses it', () => {
    useToolStore.setState({ tools: [toolAtChipLoad(1), toolAtChipLoad(1, { id: 'small', name: 'Endmill 3', diameterMM: 3 })] })
    setOps(op({ toolId: 'small' }), op(), op({ toolId: 'small' }))
    expect(buildExportPreflight().job.tools.map(t => t.name)).toEqual(['Endmill 3', 'Endmill 6'])
  })

  it("counts a 3D profile's roughing tool only when the profile actually roughed", () => {
    useToolStore.setState({ tools: [toolAtChipLoad(1), toolAtChipLoad(1, { id: 'rough', name: 'Rougher' })] })
    const p3d = { type: 'profile3d', roughingToolId: 'rough' }
    setOps(op(p3d))
    expect(buildExportPreflight().job.tools.map(t => t.name)).toEqual(['Endmill 6'])
    setOps(op({ ...p3d, segments: [...square(10, 10, 20, 20), { x: 10, y: 10, z: 5, rapid: true, toolChange: 'em' }, ...square(10, 10, 20, 20)] }))
    expect(buildExportPreflight().job.tools.map(t => t.name)).toEqual(['Rougher', 'Endmill 6'])
  })

  it('estimates at least the time the cutting moves take at the programmed feed', () => {
    // 4 × 100 mm of cut at 1000 mm/min is 24 s; rapids and plunges only add to it.
    useToolStore.setState({ tools: [endmill({ xyFeedMmMin: 1000 })] })
    setOps(op({ segments: square(10, 0, 110, 100 - 0.001) }))
    const t = buildExportPreflight().job.estimatedTimeS
    expect(t).toBeGreaterThanOrEqual(24)
    expect(t).toBeLessThan(40)
  })
})

describe('operations that will not be in the file', () => {
  it('names a failed operation, quotes its error, and says it is NOT in the file', () => {
    setOps(op(), op({ name: 'Tiny pocket', status: 'error', errorMessage: 'too small for the selected tool diameter' }))
    const w = buildExportPreflight().warnings.find(w => /failed to generate/.test(w.text))!
    expect(w.level).toBe('warn')
    expect(w.text).toContain('1 operation failed to generate and is NOT in this file — Tiny pocket.')
    expect(w.text).toContain('First error: "too small for the selected tool diameter"')
    expect(w.text).toContain('Whatever it was meant to cut will be left uncut.')
  })

  it('keeps its grammar at n > 1 and truncates a long list of names', () => {
    setOps(...Array.from({ length: 6 }, (_, i) => op({ name: `F${i}`, status: 'error' })))
    const t = texts().find(t => /failed to generate/.test(t))!
    expect(t).toContain('6 operations failed to generate and are NOT in this file — F0, F1, F2, F3, +2 more.')
    expect(t).toContain('Whatever they were meant to cut')
  })

  it('says an out-of-date operation WILL be regenerated, not that it is missing', () => {
    setOps(op({ name: 'Stale', status: 'needs-update' }))
    const w = buildExportPreflight().warnings
    expect(w).toHaveLength(1)
    expect(w[0].level).toBe('info')
    expect(w[0].text).toMatch(/^1 operation is out of date and will be regenerated before the file is written — Stale\./)
  })

  it('warns about every visible operation with no toolpath: pending, generating, or generated empty', () => {
    setOps(op({ name: 'A', status: 'pending' }), op({ name: 'B', status: 'generating' }), op({ name: 'C', segments: [] }))
    expect(texts()).toContain('warn: 3 operations have no toolpath and are NOT in this file — A, B, C.')
  })

  // Thin text: the V-bit's walls meet and take the whole socket, so the end-mill half
  // generates to nothing. That is right, and it must not be reported as a failure.
  const inlayPair = (endmillSegs: MotionSegment[]) => {
    const fields = { type: 'inlay', role: 'female', pathId: 'p', islandIds: [], pocketToolId: 'em', vbitToolId: 'em',
      angleDeg: 60, pocketDepthMM: 3, stepDownMM: 3, stepoverPercent: 40, glueLineMM: 0, clearanceMM: 0, rampIn: false }
    return [
      op({ ...fields, id: 'iv', name: 'Inlay Female (V-bit): Text', phase: 'vbit', linkedOpId: 'ie' }),
      op({ ...fields, id: 'ie', name: 'Inlay Female (End Mill): Text', phase: 'endmill', linkedOpId: 'iv', segments: endmillSegs }),
    ]
  }

  it('says an inlay half its partner cuts completely has nothing to cut — info, not a warning', () => {
    setOps(...inlayPair([]))
    expect(texts()).toEqual([
      'info: Inlay Female (End Mill): Text: nothing to cut — the V-bit clears it completely, so it is not in this file and its tool is not called for.',
    ])
  })

  it('still warns when BOTH halves of an inlay are empty — that pair cuts nothing', () => {
    const [v, e] = inlayPair([])
    setOps({ ...v, segments: [] } as AnyOperation, e)
    expect(has(/^warn: 2 operations have no toolpath/)).toBe(true)
  })

  it('reports hidden operations as a deliberate exclusion, and leaves them out of the extents', () => {
    setOps(op(), op({ name: 'Off', visible: false, segments: square(500, 500, 600, 600) }))
    const p = buildExportPreflight()
    expect(p.warnings).toEqual([{ level: 'info', text: '1 hidden operation is excluded from this file — Off.' }])
    expect(p.job.extents!.maxX).toBe(50)
  })

  it('does not report imported G-code, which is never exported by design', () => {
    setOps(op(), op({ type: 'gcode', status: 'error', visible: false }))
    expect(texts()).toEqual([])
  })
})

describe('where the tool goes', () => {
  it('warns when a cut goes wholly off the stock — its 6 mm cutter clear of the edge — on any side', () => {
    for (const segs of [square(-3.5, 10, 20, 20), square(10, -3.5, 20, 20), square(10, 10, 203.5, 20), square(10, 10, 20, 103.5)]) {
      setOps(op({ segments: segs }))
      expect(has(/^warn: Toolpath extends outside the stock \(200\.0 mm × 100\.0 mm\)/)).toBe(true)
    }
  })

  it('does not warn when the centre runs up to its radius past the edge: the cutter\'s edge reaches it', () => {
    // An outside profile round a part on the edge, or a 3D Profile clearing beside a model
    // that fills its stock.
    for (const segs of [square(-3, 10, 20, 20), square(10, -3, 20, 20), square(10, 10, 203, 20), square(10, 10, 20, 103)]) {
      setOps(op({ segments: segs }))
      expect(has(/outside the stock/)).toBe(false)
    }
  })

  it('reads a taper by the widest it cuts, not the tip it stores', () => {
    // 1 mm tip, 5° a side, 25 mm long: 2.7 mm out from its centre at the top.
    useToolStore.setState({ tools: [toolAtChipLoad(1, { type: 'taper', diameterMM: 1, vbitAngleDeg: 5, maxDepthMM: 25 })] })
    setOps(op({ type: 'profile', side: 'outside', segments: square(-1.4, 10, 20, 20) }))
    expect(has(/outside the stock/)).toBe(false)
    setOps(op({ type: 'profile', side: 'outside', segments: square(-3.2, 10, 20, 20) }))
    expect(has(/outside the stock/)).toBe(true)
  })

  it('does not warn about rapids off the stock, or moves above its top', () => {
    setOps(op({ segments: [...square(10, 10, 20, 20), { x: -50, y: -50, z: 5, rapid: true }, ...square(-20, 10, -10, 20, 0.5)] }))
    expect(has(/outside the stock/)).toBe(false)
  })

  it('allows a toolpath that runs exactly along the stock edge', () => {
    setOps(op({ segments: square(0, 0, 200, 100) }))
    expect(has(/outside the stock/)).toBe(false)
  })

  it('warns when the job spans more than the table can travel, and ignores a limit of 0', () => {
    setOps(op({ segments: square(0, 0, 150, 80, -30) }))
    useWorkpieceStore.setState({ tableLimitWidthMM: 100, tableLimitHeightMM: 50, tableLimitDepthMM: 20 })
    expect(texts()).toEqual(expect.arrayContaining([
      'warn: Toolpath X span 150.0 mm exceeds the table travel of 100.0 mm.',
      'warn: Toolpath Y span 80.0 mm exceeds the table travel of 50.0 mm.',
      'warn: Deepest cut 30.0 mm exceeds the max Z travel of 20.0 mm.',
    ]))
    useWorkpieceStore.setState({ tableLimitWidthMM: 0, tableLimitHeightMM: 0, tableLimitDepthMM: 0 })
    expect(has(/table travel|Z travel/)).toBe(false)
  })

  it('says when a cut goes through the stock, and not when it stops at the bottom face', () => {
    setOps(op({ segments: square(10, 10, 20, 20, -18) }))
    expect(has(/goes through/)).toBe(false)
    setOps(op({ segments: square(10, 10, 20, 20, -18.5) }))
    expect(texts()).toContain('info: Deepest cut 18.5 mm goes through the 18.0 mm stock — use a spoilboard or tabs to hold the part.')
  })

  it('warns when anything but another through-cut runs after a through-cut, and names it', () => {
    const through = (name: string) => op({ name, type: 'profile', side: 'outside', depthMM: 18 })
    setOps(op({ name: 'Pocket A' }), through('Cut out'))
    expect(has(/after a through-cut/)).toBe(false)
    setOps(through('Cut out'), op({ name: 'Pocket A' }), through('Cut out 2'))
    expect(texts()).toContain('warn: 1 operation runs after a through-cut — Pocket A. The part may have moved by then: put the through-cuts last (Group by tool in the Program list does it).')
  })

  it('does not send you to Group by tool where that cannot put it right', () => {
    // The pocket covers the whole part: cut first, it is the floor the cut-out would start from.
    usePathsStore.setState({ paths: [
      { id: 'part', name: 'Part', d: 'M 20 20 L 60 20 L 60 60 L 20 60 Z', visible: true, color: '#fff' },
      { id: 'wide', name: 'Wide', d: 'M 5 5 L 90 5 L 90 90 L 5 90 Z', visible: true, color: '#fff' }] })
    setOps(op({ name: 'Cut out', type: 'profile', side: 'outside', depthMM: 18, pathId: 'part', startFrom: { mode: 'auto' } }),
      op({ name: 'Pocket A', type: 'pocket', pathId: 'wide', islandIds: [], depthMM: 5 }))
    expect(texts()).toContain('warn: 1 operation runs after a through-cut — Pocket A. The part may have moved by then: put the through-cuts last.')
    usePathsStore.setState({ paths: [] })
  })

  it('does not count an inside profile through the stock, or a hidden operation, as cut after it', () => {
    setOps(op({ name: 'Hole', type: 'profile', side: 'inside', depthMM: 18 }), op({ name: 'Pocket A' }))
    expect(has(/after a through-cut/)).toBe(false)
    setOps(op({ name: 'Cut out', type: 'profile', side: 'outside', depthMM: 18 }), op({ name: 'Pocket A', visible: false }))
    expect(has(/after a through-cut/)).toBe(false)
  })

  it("warns when the post's own end block goes home below the safe height, and not once it says {safeZ}", () => {
    const pp = usePostProcessorStore.getState()
    const mine = { ...pp.getActiveProfile(), id: 'mine', name: 'Mine', builtin: false, endGcode: 'M5\nG0 Z10\nG0 X0 Y0\nM30' }
    usePostProcessorStore.setState({ profiles: [...pp.profiles, mine], activeId: 'mine' })
    const home = /end G-code of "Mine" goes down to 10\.0 mm .* below the safe height of 25\.0 mm.*Z\{safeZ\}/
    useWorkpieceStore.setState({ safeHeightMM: 25 })
    expect(has(home)).toBe(false)   // nothing to export
    setOps(op())
    expect(has(home)).toBe(true)
    useWorkpieceStore.setState({ safeHeightMM: 5 })
    expect(has(/goes down to/)).toBe(false)
    useWorkpieceStore.setState({ safeHeightMM: 25 })
    usePostProcessorStore.setState({ profiles: [...pp.profiles, { ...mine, endGcode: 'G0 Z{safeZ}\nG0 X0 Y0' }] })
    expect(has(/goes down to/)).toBe(false)
    usePostProcessorStore.setState({ profiles: pp.profiles, activeId: pp.activeId })
  })

  it('sees a through-cut that starts on the floor of a recess', () => {
    const onFloor = op({ name: 'Cut out', type: 'profile', side: 'outside', depthMM: 6, generatedWith: { safeHeightMM: 5, startZMM: -12 } })
    setOps(onFloor, op({ name: 'Pocket A' }))
    expect(has(/after a through-cut — Pocket A/)).toBe(true)
  })

  it('does not say a FAILED cut-out freed its part, nor that anything runs after it — but an out-of-date one will', () => {
    usePathsStore.setState({ paths: [{ id: 'part', name: 'Part', d: 'M 10 10 L 60 10 L 60 60 L 10 60 Z', visible: true, color: '#fff' }] })
    const cut = (status: string, segments = square(5, 5, 65, 65, -18)) => op({ name: 'Cut out', type: 'profile', side: 'outside', depthMM: 18, pathId: 'part', status, segments })
    setOps(cut('error', []), op({ name: 'Pocket A' }))
    expect(has(/cut free/)).toBe(false)
    expect(has(/after a through-cut/)).toBe(false)
    for (const status of ['done', 'needs-update']) {
      setOps(cut(status), op({ name: 'Pocket A' }))
      expect(has(/cut free with nothing holding it \(Part\)/)).toBe(true)
      expect(has(/after a through-cut/)).toBe(true)
    }
    usePathsStore.setState({ paths: [] })
  })

  it('warns when the cut round one part runs into another, naming both, and when one cut is made twice', () => {
    const box = (id: string, x: number) => ({ id, name: id, d: `M${x},20 L${x + 30},20 L${x + 30},50 L${x},50 Z`, visible: true }) as unknown as ImportedPath
    const cut = (pathId: string, x: number) => op({ name: `Cut ${pathId}`, type: 'profile', side: 'outside', pathId, segments: square(x - 3, 17, x + 33, 53) })
    const before = usePathsStore.getState().paths
    try {
      usePathsStore.setState({ paths: [box('Lid', 20), box('Base', 54)] })
      setOps(cut('Lid', 20), cut('Base', 54))
      expect(texts()).toContain('warn: Parts overlap or are too close together: the cut round Lid goes 2.00 mm into Base. Move them apart, or use a smaller tool.')
      expect(has(/more than once/)).toBe(false)
      usePathsStore.setState({ paths: [box('Lid', 20), box('Base', 100)] })
      setOps(cut('Lid', 20), cut('Base', 100))
      expect(has(/too close/)).toBe(false)
      setOps(cut('Lid', 20), cut('Lid', 20))
      expect(has(/^warn: The same cut is made more than once: Cut Lid, Cut Lid\./)).toBe(true)
    } finally { usePathsStore.setState({ paths: before }) }
  })

  it('speaks inches when the display is in inches', () => {
    useWorkpieceStore.setState({ units: 'in', widthMM: 254, heightMM: 127 })
    setOps(op({ segments: square(-4, 10, 20, 20) }))
    expect(has(/outside the stock \(10\.000" × 5\.000"\)/)).toBe(true)
  })

  it('warns when an inlay plug is cut on top of its own socket, and not when it is moved clear', () => {
    const female = op({ type: 'inlay', role: 'female', segments: square(10, 10, 50, 50) })
    setOps(female, op({ type: 'inlay', role: 'male', segments: square(15, 15, 55, 55) }))
    expect(has(/inlay plug \(male\) and pocket \(female\) toolpath overlap/)).toBe(true)
    setOps(female, op({ type: 'inlay', role: 'male', segments: square(100, 10, 140, 50) }))
    expect(has(/inlay plug/)).toBe(false)
  })
})

describe('tools, speeds and feeds', () => {
  it('lists a tool the program comes back to again, in load order, and counts the change', () => {
    // A 3D profile roughs with the 6 mm and finishes with the taper; the 6 mm then cuts the
    // part out. Listed once each, the taper read as the last tool of the job.
    useToolStore.setState({ tools: [toolAtChipLoad(1), toolAtChipLoad(1, { id: 'fin', name: 'Finisher' })] })
    const seg = square(10, 10, 50, 40)
    setOps(
      op({ type: 'profile3d', toolId: 'fin', roughingToolId: 'em',
        segments: [...seg, { x: 10, y: 10, z: 5, rapid: true, toolChange: 'fin' }, ...seg] }),
      op(),
    )
    const p = buildExportPreflight()
    expect(p.job.toolSequence!.map(t => t.name)).toEqual(['Endmill 6', 'Finisher', 'Endmill 6'])
    expect(p.job.tools.map(t => t.name)).toEqual(['Endmill 6', 'Finisher'])
    expect(has(/uses 2 tools — 2 tool changes required/)).toBe(true)
  })

  it('goes on naming a rapid that cuts after a change of feed, and only until the moves or the stock change', () => {
    const into = [{ x: 10, y: 10, z: 5, rapid: true }, { x: 10, y: 10, z: -3, rapid: false }, { x: 60, y: 10, z: -3, rapid: true }, { x: 60, y: 10, z: 5, rapid: true }]
    const found = /1 rapid \(G0\) move runs into stock/
    setOps(op({ id: 'one', segments: into }))
    expect(has(found)).toBe(true)
    setOps(op({ id: 'one', segments: into, feedPercent: 60, spindlePercent: 90 }))
    expect(has(found)).toBe(true)
    setOps(op({ id: 'one', segments: into.map((s) => ({ ...s, z: Math.max(s.z, 1) })) }))
    expect(has(found)).toBe(false)
    setOps(op({ id: 'one', segments: into }))
    expect(has(found)).toBe(true)
    // The same moves in a board that has none of its wood there.
    useWorkpieceStore.setState({ widthMM: 5, heightMM: 5 })
    expect(has(found)).toBe(false)
  })

  it('judges a 3D Profile\'s two bits each at its own feed override', () => {
    useToolStore.setState({ tools: [toolAtChipLoad(1), toolAtChipLoad(1, { id: 'fin', name: 'Finisher' })] })
    const seg = square(10, 10, 50, 40)
    const p3d = { type: 'profile3d', toolId: 'fin', roughingToolId: 'em', segments: [...seg, { x: 10, y: 10, z: 5, rapid: true, toolChange: 'fin' }, ...seg] }
    setOps(op({ ...p3d, roughingFeeds: { feedPercent: 30 } }))
    expect(has(/Endmill 6 · feed 30 %/)).toBe(true)
    expect(has(/Finisher · feed/)).toBe(false)
    setOps(op({ ...p3d, feedPercent: 30 }))
    expect(has(/Finisher · feed 30 %/)).toBe(true)
    expect(has(/Endmill 6 · feed/)).toBe(false)
  })

  it('says how many tool changes the job needs, and how many spindle speeds', () => {
    useToolStore.setState({ tools: [toolAtChipLoad(1), toolAtChipLoad(1, { id: 'b', name: 'B', rpm: 12000 })] })
    setOps(op(), op({ toolId: 'b' }))
    expect(texts()).toEqual(expect.arrayContaining([
      "info: This job uses 2 different spindle speeds (12000, 18000 RPM). If your machine can't set spindle speed from G-code, set it by hand at each change.",
      'info: This job uses 2 tools — 1 tool change required. Swap the tool and re-zero Z when the program pauses.',
    ]))
  })

  it('warns when the chip load is too high to be safe', () => {
    useToolStore.setState({ tools: [toolAtChipLoad(1.5)] })
    setOps(op())
    expect(has(/^warn: Chip load is too high on 1 tool \(Endmill 6\) — .* \(or turn on auto feeds & speeds\)\.$/)).toBe(true)
  })

  it('warns when the chip load is so low the tool will rub', () => {
    useToolStore.setState({ tools: [toolAtChipLoad(0.6)] })
    setOps(op())
    expect(has(/^warn: Chip load is too low on 1 tool \(Endmill 6\)/)).toBe(true)
  })

  it('judges a manual feed against the bit\'s RATED chip load where that is lighter than the material would take', () => {
    // Fed exactly at the material-and-size aim — fine for an unrated bit, but three times
    // what this bit is rated for, so too hot.
    const t = toolAtChipLoad(1)
    const { material, machineRigidity } = useWorkpieceStore.getState()
    const rating = aimChipLoad(t.type, t.diameterMM, material, machineRigidity) / 3
    useToolStore.setState({ tools: [t] })
    setOps(op())
    expect(has(/Chip load/)).toBe(false)
    useToolStore.setState({ tools: [{ ...t, chipLoadMM: rating }] })
    setOps(op())
    expect(has(/Chip load is too high/)).toBe(true)
  })

  it('accepts a chip load inside the band either side of the target', () => {
    for (const ratio of [0.8, 1, 1.35]) {
      useToolStore.setState({ tools: [toolAtChipLoad(ratio)] })
      setOps(op())
      expect(has(/Chip load/), `ratio ${ratio}`).toBe(false)
    }
  })

  it('does not judge a drill by chip load — it cuts by plunging', () => {
    useToolStore.setState({ tools: [toolAtChipLoad(5, { type: 'drill' })] })
    setOps(op())
    expect(has(/Chip load/)).toBe(false)
  })

  it('warns when the spindle cannot turn slowly enough for the material', () => {
    // Aluminium's surface speed ceiling puts a 6 mm bit at ~7960 RPM, under the 8000 floor.
    useWorkpieceStore.setState({ material: 'aluminum', autoFeedEnabled: true })
    setOps(op())
    expect(has(/^warn: The spindle can't run slow enough for the material's safe surface speed on 1 tool/)).toBe(true)
    useWorkpieceStore.setState({ minSpindleRpm: 5000 })
    expect(has(/can't run slow enough/)).toBe(false)
  })
})

describe('chip load lost to the machine slowing down', () => {
  // 1920 mm/min: the aimed chip at 8000 rpm. At 200 mm/s² the machine needs ~1.4 mm
  // either side of a square corner to get back above the rubbing band.
  const slowTool = () => toolAtChipLoad(1, { rpm: 8000 })
  const accel = () => useWorkpieceStore.setState({ accelXYMmS2: 200, accelZMmS2: 50, junctionDeviationMM: 0.01 })

  it('warns when a small, cornered cut spends much of its length too slow for its chip — and names it', () => {
    accel()
    useToolStore.setState({ tools: [slowTool()] })
    setOps(op({ segments: square(10, 10, 16, 16) }))
    expect(has(/^warn: The machine slows below a cutting chip on part of 1 operation \(Pocket 1 \d+% of the cut\) — .* That is where it burns\./)).toBe(true)
  })

  it('says so in melting terms in a plastic', () => {
    accel()
    useWorkpieceStore.setState({ material: 'delrin' })
    useToolStore.setState({ tools: [toolAtChipLoad(1, { rpm: 8000 })] })
    setOps(op({ segments: square(10, 10, 16, 16) }))
    expect(has(/In Delrin that is where it melts\./)).toBe(true)
  })

  it('stays quiet on long sides, where the corners are a small share of the cut', () => {
    accel()
    useToolStore.setState({ tools: [slowTool()] })
    setOps(op({ segments: square(10, 10, 190, 90) }))
    expect(has(/The machine slows/)).toBe(false)
  })

  it('stays quiet with acceleration switched off — every move then runs at its feed', () => {
    useToolStore.setState({ tools: [slowTool()] })
    setOps(op({ segments: square(10, 10, 16, 16) }))
    expect(has(/The machine slows/)).toBe(false)
  })

  it('leaves a feed that is too slow on its own to the plain low-chip warning', () => {
    accel()
    useToolStore.setState({ tools: [toolAtChipLoad(0.6, { rpm: 8000 })] })
    setOps(op({ segments: square(10, 10, 16, 16) }))
    expect(has(/Chip load is too low/)).toBe(true)
    expect(has(/The machine slows/)).toBe(false)
  })
})

it('notes when the file will be written in different units than the display', () => {
  const inch = usePostProcessorStore.getState().profiles.find(p => p.unitMode === 'in')!
  usePostProcessorStore.setState({ activeId: inch.id })
  setOps(op())
  expect(texts()).toContain('info: Display units (mm) differ from the post-processor output units (in). The file will be in in.')
})

describe('a job on more than one sheet is judged one sheet program at a time', () => {
  // Each sheet is its own file, starting at that sheet's corner. Moved one sheet pitch right
  // (the 200 mm stock plus SHEET_GAP_MM), a square lies at the same place on the second sheet.
  const shifted = (s: MotionSegment[], dx: number) => s.map((m) => ({ ...m, x: m.x + dx }))

  it('estimates the sum of its sheet programs, with no transit between sheets', () => {
    setOps(op({ segments: square(10, 10, 50, 40) }))
    const a = buildExportPreflight().job.estimatedTimeS
    setOps(op({ segments: square(20, 20, 80, 60) }))
    const b = buildExportPreflight().job.estimatedTimeS
    setOps(op({ segments: square(10, 10, 50, 40) }), op({ segments: shifted(square(20, 20, 80, 60), 200 + SHEET_GAP_MM) }))
    const both = buildExportPreflight()
    expect(both.job.sheetsWithCuts).toBe(2)
    expect(both.job.estimatedTimeS).toBeCloseTo(a + b, 6)
  })

  it('still finds a slow, cornered cut on the second sheet', () => {
    useWorkpieceStore.setState({ accelXYMmS2: 200, accelZMmS2: 50, junctionDeviationMM: 0.01 })
    useToolStore.setState({ tools: [toolAtChipLoad(1, { rpm: 8000 })] })
    setOps(op({ segments: square(10, 10, 190, 90) }), op({ segments: shifted(square(10, 10, 16, 16), 200 + SHEET_GAP_MM) }))
    expect(has(/^warn: The machine slows below a cutting chip on part of 1 operation \(Pocket 2 \d+% of the cut\)/)).toBe(true)
  })
})
