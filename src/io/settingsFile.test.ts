import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'

vi.mock('../cam/regenerate')
vi.mock('./download', () => ({ downloadText: vi.fn() }))

import { buildSettings, applySettings, exportMachineProfile, exportMachines, machinesOnly, libraryPlan, planMerge } from './settingsFile'
import { downloadText } from './download'
import { parseSettings } from './settingsMerge'
import { useToolStore } from '../store/toolStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useSpindleStore, type SpindleDef } from '../store/spindleStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { PERSISTED_UI_KEYS, useUIStore } from '../store/uiStore'
import { PERSISTED_MACHINE_KEYS, useMachineStore } from '../machine/machineStore'
import { useMachineLibraryStore } from '../store/machineLibraryStore'
import { installMachineLibrary, newMachine, switchMachine } from '../store/machineSwitch'
import { spindleInfo } from '../store/spindle'

describe('settings file round trip', () => {
  it('brings back replaced machine settings exactly as they were exported', () => {
    useWorkpieceStore.setState({ maxFeedMmMin: 4321, spindleType: 'dewalt-compact' })
    const file = parseSettings(buildSettings())
    useWorkpieceStore.setState({ maxFeedMmMin: 1000, spindleType: 'vfd' })
    applySettings(file, ['machine'])
    expect(useWorkpieceStore.getState()).toMatchObject({ maxFeedMmMin: 4321, spindleType: 'dewalt-compact' })
  })

  it('leaves a section alone unless it was chosen', () => {
    const file = parseSettings(buildSettings())
    useWorkpieceStore.setState({ maxFeedMmMin: 1234 })
    applySettings(file, ['tools'])
    expect(useWorkpieceStore.getState().maxFeedMmMin).toBe(1234)
  })

  it('adds a changed tool beside the user\'s own instead of overwriting it', () => {
    const file = parseSettings(buildSettings())
    const [first] = useToolStore.getState().tools
    useToolStore.getState().updateTool(first.id, { diameterMM: 9.99 })
    const before = useToolStore.getState().tools.length
    const lines = applySettings(file, ['tools'])
    const tools = useToolStore.getState().tools
    expect(tools.find((t) => t.id === first.id)?.diameterMM).toBe(9.99)
    expect(tools).toHaveLength(before + 1)
    expect(tools[tools.length - 1]).toMatchObject({ name: `${first.name} (imported)`, diameterMM: first.diameterMM })
    expect(lines[0]).toMatch(/1 brought in as a copy/)
  })

  it('the preview changes nothing, and names exactly what the import then adds', () => {
    const file = parseSettings(JSON.stringify({ format: 'freazykam-settings', version: 1, sections: { tools: [
      { ...useToolStore.getState().tools[0], id: 'x1', name: 'Preview Bit A' },
      { ...useToolStore.getState().tools[0], id: 'x2', name: 'Preview Bit B' },
    ] } }))
    const before = useToolStore.getState().tools
    const plan = planMerge(file, 'tools')
    expect(useToolStore.getState().tools).toBe(before)
    expect(plan.added).toEqual(['Preview Bit A', 'Preview Bit B'])
    applySettings(file, ['tools'])
    expect(useToolStore.getState().tools.slice(before.length).map((t) => t.name)).toEqual(plan.added)
  })

  it('brings back a spindle with its dial, once, without putting it in use', () => {
    useWorkpieceStore.setState({ spindleType: 'vfd' })
    const mine = { id: 'spn-k', name: 'Kress, measured', kind: 'dial' as const, minRpm: 5200, maxRpm: 24100, dialRpm: [5200, 11800, 24100] }
    useSpindleStore.setState({ spindles: [mine] })
    const file = parseSettings(buildSettings())
    useSpindleStore.setState({ spindles: [] })
    applySettings(file, ['spindles'])
    expect(useSpindleStore.getState().spindles).toEqual([mine])
    expect(useWorkpieceStore.getState().spindleType).toBe('vfd')
    expect(libraryPlan(file, 'spindles')).toMatchObject({ added: [], copied: [], same: 1 })
  })

  it('re-importing a library saved by an older build adds nothing, though its tools carry fields this build dropped', () => {
    const legacy = useToolStore.getState().tools.map((t) => ({ ...t, direction: 'climb', stepDownMM: 3 }))
    useToolStore.setState({ tools: legacy })
    const file = parseSettings(buildSettings())
    applySettings(file, ['tools'])
    expect(useToolStore.getState().tools).toHaveLength(legacy.length)
  })

  it('imports a shared post-processor and shows it, and a second import of the same file adds nothing', () => {
    const shared = { ...usePostProcessorStore.getState().profiles[0], id: 'pp-friend', name: 'Friend\'s FluidNC', startGcode: 'G21 G90\nM62 P0', builtin: true }
    const file = parseSettings(JSON.stringify({ format: 'freazykam-settings', version: 1, sections: { postProcessors: { profiles: [shared] } } }))
    applySettings(file, ['postProcessors'])
    const st = usePostProcessorStore.getState()
    const got = st.profiles.find((p) => p.name === 'Friend\'s FluidNC')
    expect(got).toMatchObject({ startGcode: 'G21 G90\nM62 P0' })
    expect(got?.builtin).toBeUndefined()
    expect(st.activeId).toBe(got?.id)
    const n = st.profiles.length
    applySettings(file, ['postProcessors'])
    expect(usePostProcessorStore.getState().profiles).toHaveLength(n)
  })

  it('leaves out a post-processor missing a template it needs, rather than writing half a program', () => {
    const { cutTemplate: _c, ...broken } = { ...usePostProcessorStore.getState().profiles[0], id: 'pp-broken', name: 'Broken' }
    const file = parseSettings(JSON.stringify({ format: 'freazykam-settings', version: 1, sections: { postProcessors: { profiles: [broken] } } }))
    applySettings(file, ['postProcessors'])
    expect(usePostProcessorStore.getState().profiles.some((p) => p.name === 'Broken')).toBe(false)
  })
})

describe('macros', () => {
  const park = { id: 'm1', name: 'Park', gcode: 'G53 G0 Z-5\nG53 G0 X0 Y-10' }
  const fileWith = (sections: Record<string, unknown>) => parseSettings(JSON.stringify({ format: 'freazykam-settings', version: 1, sections }))
  const macros = () => useMachineStore.getState().macros

  it('come back as exported, once', () => {
    useMachineStore.setState({ macros: [park] })
    const file = parseSettings(buildSettings())
    useMachineStore.setState({ macros: [] })
    applySettings(file, ['macros'])
    expect(macros()).toEqual([park])
    expect(libraryPlan(file, 'macros')).toMatchObject({ added: [], copied: [], same: 1 })
  })

  it('join the user\'s own: one of the same name that sends something else is a copy', () => {
    useMachineStore.setState({ macros: [park] })
    applySettings(fileWith({ macros: [{ ...park, gcode: 'G28' }] }), ['macros'])
    expect(macros()[0]).toEqual(park)
    expect(macros()[1]).toMatchObject({ name: 'Park (imported)', gcode: 'G28' })
    expect(macros()[1].id).not.toBe('m1')
  })

  it('are read from a file that still has them in its Machine tab section, which no longer replaces them', () => {
    useMachineStore.setState({ macros: [park] })
    const old = fileWith({ machineTab: { macros: [{ id: 'm2', name: 'Warm up', gcode: 'M3 S8000' }] } })
    applySettings(old, ['machineTab'])
    expect(macros()).toEqual([park])
    applySettings(old, ['macros'])
    expect(macros().map((m) => m.name)).toEqual(['Park', 'Warm up'])
  })

  it('are left out without a name or anything to send', () => {
    const file = fileWith({ macros: ['junk', null, { name: ' ', gcode: 'G28' }, { name: 'Note', gcode: '; nothing' }, { name: 'Number', gcode: 5 }] })
    expect(libraryPlan(file, 'macros')).toMatchObject({ added: [], copied: [], same: 0 })
  })
})

describe('the machine profile alone', () => {
  const mine: SpindleDef = { id: 'spn-k', name: 'Kress, measured', kind: 'dial', minRpm: 5200, maxRpm: 24100, dialRpm: [5200, 11800, 24100] }
  const other: SpindleDef = { id: 'spn-k', name: 'Something else', kind: 'fixed', minRpm: 10000, maxRpm: 30000 }
  const exported = () => {
    exportMachineProfile()
    const [text, name] = vi.mocked(downloadText).mock.lastCall!
    return { file: parseSettings(text), name, text }
  }
  const profile = () => {
    useSpindleStore.setState({ spindles: [mine, { ...other, id: 'spn-unused' }] })
    useWorkpieceStore.setState({ machineName: 'Shop router', maxFeedMmMin: 4321, spindleType: 'spn-k', minSpindleRpm: 5200, maxSpindleRpm: 24100 })
    return exported()
  }
  // A built-in as it ships, which every FreazyKam has.
  beforeEach(() => usePostProcessorStore.setState(usePostProcessorStore.getInitialState(), true))
  const used = () => useSpindleStore.getState().spindles.find((d) => d.id === useWorkpieceStore.getState().spindleType)

  it('holds the machine and the spindle it runs, and never the controller\'s address', () => {
    useMachineStore.setState({ address: 'secret.local' })
    const { file, name, text } = profile()
    expect(Object.keys(file.sections).sort()).toEqual(['machine', 'machines', 'spindles'])
    expect(file.sections.spindles).toEqual([mine])
    expect(name).toBe('Shop router.fkset')
    expect(text).not.toContain('secret.local')
  })

  it('has no spindles in it when the machine runs a built-in', () => {
    useWorkpieceStore.setState({ spindleType: 'dewalt-compact' })
    expect(Object.keys(exported().file.sections).sort()).toEqual(['machine', 'machines'])
  })

  it.each([
    ['a browser without it', []],
    ['a browser that uses its id for another spindle', [other]],
    ['a browser that has it under another id', [{ ...mine, id: 'spn-z' }]],
    ['a browser with another of its name', [{ ...mine, id: 'spn-z', maxRpm: 25000, dialRpm: [5200, 11800, 25000] }]],
  ] as [string, SpindleDef[]][])('runs the right spindle in %s', (_, spindles) => {
    const { file } = profile()
    useSpindleStore.setState({ spindles })
    useWorkpieceStore.setState({ maxFeedMmMin: 1000, spindleType: 'vfd' })
    applySettings(file, ['spindles', 'machine'])
    expect(used()?.dialRpm).toEqual(mine.dialRpm)
    expect(useWorkpieceStore.getState()).toMatchObject({ maxFeedMmMin: 4321, maxSpindleRpm: 24100 })
  })

  it('keeps the spindle in use when its own was not brought in, though another has its id', () => {
    const { file } = profile()
    useSpindleStore.setState({ spindles: [other] })
    useWorkpieceStore.setState({ spindleType: 'vfd' })
    applySettings(file, ['machine'])
    expect(useWorkpieceStore.getState().spindleType).toBe('vfd')
  })
})

describe('machines in a settings file', () => {
  const lib = () => useMachineLibraryStore.getState()
  const reset = () => {
    useWorkpieceStore.setState(useWorkpieceStore.getInitialState(), true)
    useMachineStore.setState(useMachineStore.getInitialState(), true)
    usePostProcessorStore.setState(usePostProcessorStore.getInitialState(), true)
    useSpindleStore.setState({ spindles: [] })
    useMachineLibraryStore.setState({ machines: [], activeId: '' })
  }
  let off = () => {}
  beforeEach(() => { reset(); useWorkpieceStore.setState({ machineName: 'Mine' }); off = installMachineLibrary() })
  afterEach(() => { off(); reset() })
  const elsewhere = (name: string) => { off(); reset(); useWorkpieceStore.setState({ machineName: name }); off = installMachineLibrary() }
  const alone = () => { exportMachineProfile(); return parseSettings(vi.mocked(downloadText).mock.lastCall![0]) }

  it('come back whole from a backup, and a second time add nothing', () => {
    newMachine()
    useMachineStore.getState().setAddress('10.0.0.9')
    const all = lib().machines
    const file = parseSettings(buildSettings())
    applySettings(file, ['machines'])
    expect(lib().machines).toEqual(all)
    elsewhere('Other')
    const { activeId } = lib()
    applySettings(file, ['machines'])
    expect(lib().machines.slice(1)).toEqual(all)
    expect(lib().activeId).toBe(activeId)
    expect(useMachineStore.getState().address).toBe('fluidnc.local')
  })

  it('bring their own spindle and post-processor, and leave the machine in use its own', () => {
    const id = useSpindleStore.getState().addSpindle({ name: 'S', kind: 'vfd', minRpm: 5000, maxRpm: 9000 })
    useWorkpieceStore.getState().setSpindleType(id)
    usePostProcessorStore.getState().addProfile()
    const pp = usePostProcessorStore.getState().activeId
    usePostProcessorStore.getState().updateProfile(pp, { name: 'Shop post' })
    const file = alone()
    elsewhere('Other')
    // Both ids are something else here.
    useSpindleStore.setState({ spindles: [{ id, name: 'Not it', kind: 'fixed', minRpm: 1, maxRpm: 2 }] })
    usePostProcessorStore.setState((s) => ({ profiles: [...s.profiles, { ...s.profiles[0], id: pp, name: 'Not it either' }] }))
    applySettings(file, ['postProcessors', 'spindles', 'machines'])
    expect(usePostProcessorStore.getState().activeId).toBe('fluidnc-mm')
    const m = lib().machines.find((x) => x.name === 'Mine')!
    expect(switchMachine(m.id)).toBe(true)
    expect(spindleInfo(useWorkpieceStore.getState().spindleType).label).toBe('S copy')
    expect(usePostProcessorStore.getState().getActiveProfile().name).toBe('Shop post')
  })

  it('never take another spindle for their own when it was left out', () => {
    const id = useSpindleStore.getState().addSpindle({ name: 'S', kind: 'vfd', minRpm: 5000, maxRpm: 9000 })
    useWorkpieceStore.getState().setSpindleType(id)
    const file = alone()
    elsewhere('Other')
    useSpindleStore.setState({ spindles: [{ id, name: 'Not it', kind: 'fixed', minRpm: 1, maxRpm: 2 }] })
    applySettings(file, ['machines'])
    switchMachine(lib().machines[1].id)
    expect(useWorkpieceStore.getState().spindleType).toBe('vfd')
    expect(useUIStore.getState().statusMessage?.kind).toBe('warn')
  })

  it('exported together, take along what they run on and nothing else, and no address', () => {
    const id = useSpindleStore.getState().addSpindle({ name: 'S', kind: 'vfd', minRpm: 5000, maxRpm: 9000 })
    useSpindleStore.getState().addSpindle({ name: 'Unused', kind: 'vfd', minRpm: 5000, maxRpm: 9000 })
    useWorkpieceStore.getState().setSpindleType(id)
    newMachine()
    useMachineStore.getState().setAddress('secret.local')
    exportMachines()
    const text = vi.mocked(downloadText).mock.lastCall![0]
    const { sections } = parseSettings(text)
    expect(Object.keys(sections).sort()).toEqual(['machines', 'spindles'])
    expect(sections.machines).toHaveLength(2)
    expect(sections.spindles).toEqual([useSpindleStore.getState().spindles.find((d) => d.id === id)])
    expect(text).not.toContain('secret.local')
    expect(libraryPlan(parseSettings(text), 'machines')).toMatchObject({ added: [], copied: [], same: 2 })
  })

  it('taken from a full backup, leave the libraries they do not use behind', () => {
    const id = useSpindleStore.getState().addSpindle({ name: 'S', kind: 'vfd', minRpm: 5000, maxRpm: 9000 })
    useSpindleStore.getState().addSpindle({ name: 'Unused', kind: 'vfd', minRpm: 5000, maxRpm: 9000 })
    useWorkpieceStore.getState().setSpindleType(id)
    const { sections } = machinesOnly(parseSettings(buildSettings()))
    expect(Object.keys(sections).sort()).toEqual(['machines', 'postProcessors', 'spindles'])
    expect(sections.spindles).toHaveLength(1)
    expect((sections.postProcessors as { profiles: { id: string }[] }).profiles.map((p) => p.id)).toEqual(['fluidnc-mm'])
    expect(machinesOnly(parseSettings(JSON.stringify({ ...JSON.parse(buildSettings()), sections: { machines: [null, 3], spindles: [null] } }))).sections.spindles).toBeUndefined()
  })

  it('come from a file made before there was a list, beside the machine in use', () => {
    const def: SpindleDef = { id: 'spn-old', name: 'Kress', kind: 'dial', minRpm: 5200, maxRpm: 24100, dialRpm: [5200, 11800, 24100] }
    const file = machinesOnly(parseSettings(JSON.stringify({
      format: 'freazykam-settings', version: 1,
      sections: { machine: { machineName: 'Old router', maxFeedMmMin: 4321, spindleType: 'spn-old', minSpindleRpm: 5200, maxSpindleRpm: 24100 }, spindles: [def] },
    })))
    expect(libraryPlan(file, 'machines')).toMatchObject({ added: ['Old router'], copied: [], same: 0 })
    applySettings(file, ['postProcessors', 'spindles', 'machines'])
    expect(useWorkpieceStore.getState().machineName).toBe('Mine')
    expect(lib().machines[1]).toMatchObject({ name: 'Old router', postProcessorId: 'fluidnc-mm', settings: { maxFeedMmMin: 4321, spindleType: 'spn-old' } })
    expect(libraryPlan(file, 'machines')).toMatchObject({ added: [], copied: [], same: 1 })
  })

  it('take the post-processor that was active in a full backup from then', () => {
    usePostProcessorStore.getState().addProfile()
    const pp = usePostProcessorStore.getState().activeId
    const old = JSON.parse(buildSettings())
    delete old.sections.machines
    elsewhere('Other')
    const file = machinesOnly(parseSettings(JSON.stringify(old)))
    applySettings(file, ['postProcessors', 'spindles', 'machines'])
    expect(lib().machines[1]).toMatchObject({ name: 'Mine', postProcessorId: pp })
  })

  it('exported alone, are the same machine here whatever its address, and a copy when changed', () => {
    useMachineStore.getState().setAddress('10.0.0.9')
    const file = alone()
    expect(libraryPlan(file, 'machines')).toMatchObject({ added: [], copied: [], same: 1 })
    lib().setLook(lib().activeId, 'rotary')
    expect(libraryPlan(file, 'machines')).toMatchObject({ added: [], copied: [], same: 1 })
    useWorkpieceStore.getState().setMaxFeed(1234)
    expect(libraryPlan(file, 'machines')).toMatchObject({ added: [], copied: ['Mine (imported)'], same: 0 })
  })
})

describe('the Machine tab and the interface travel whole', () => {
  const sections = () => parseSettings(buildSettings()).sections as Record<string, Record<string, unknown>>
  const imported = (key: 'machineTab' | 'interface', value: Record<string, unknown>) =>
    applySettings(parseSettings(JSON.stringify({ format: 'freazykam-settings', version: 1, sections: { [key]: value } })), [key])

  it('carries everything either store keeps, but for a named few', () => {
    const left = (keys: readonly string[], section: Record<string, unknown>) => keys.filter((k) => !(k in section))
    expect(left(PERSISTED_MACHINE_KEYS, sections().machineTab)).toEqual(['cmdHistory', 'macros'])
    expect(left(PERSISTED_UI_KEYS, sections().interface)).toEqual(['railMode', 'projectTab', 'moveLockedBeforeCam', 'gridLock'])
  })

  it('brings back the touch plate and probe speeds: a default plate sets Z zero wrong by the difference', () => {
    const mine = { probePlateMM: 19.05, probeSearchMM: 40, probeFeedMmMin: 80, probeSlowMmMin: 15 }
    useMachineStore.setState(mine)
    const file = parseSettings(buildSettings())
    useMachineStore.setState({ probePlateMM: 10, probeSearchMM: 25, probeFeedMmMin: 100, probeSlowMmMin: 25 })
    applySettings(file, ['machineTab'])
    expect(useMachineStore.getState()).toMatchObject(mine)
  })

  it('brings back every interface preference', () => {
    const mine = { railView: 'list', narrowRailView: 'tiles', railCollapsed: true, programOpen: false, projectCollapsed: true, aspectLocked: true, moveLocked: true,
      alignTo: 'sheet', alignAsBlock: true, distributeGapMM: 12, sheetMarginMM: 25, darkMode: false, shapeFromCenter: true, penCurveType: 'arc-fit', lastShapeType: 'gear' } as const
    useUIStore.setState({ ...mine, moveLockedBeforeCam: null })
    useWorkpieceStore.setState({ feedTime: 's' })
    const file = parseSettings(buildSettings())
    useUIStore.setState(useUIStore.getInitialState())
    useWorkpieceStore.setState({ feedTime: 'min' })
    applySettings(file, ['interface'])
    expect(useUIStore.getState()).toMatchObject(mine)
    expect(useWorkpieceStore.getState().feedTime).toBe('s')
    // Null is a gap of its own kind, spread evenly, and replaces a figure.
    imported('interface', { distributeGapMM: null })
    expect(useUIStore.getState().distributeGapMM).toBeNull()
  })

  it('leaves alone a choice this build does not have, and a number that cannot be', () => {
    useUIStore.setState(useUIStore.getInitialState())
    useMachineStore.setState({ probePlateMM: 10, probeSearchMM: 25, jogStepIndex: 2 })
    imported('interface', { railView: 'carousel', narrowRailView: 'carousel', alignTo: 'moon', lastShapeType: 'dodecahedron', penCurveType: 'wavy', distributeGapMM: 'wide', sheetMarginMM: -4, darkMode: false })
    expect(useUIStore.getState()).toMatchObject({ railView: 'tiles', narrowRailView: 'list', alignTo: 'selection', lastShapeType: 'rectangle', penCurveType: 'catmull-rom', distributeGapMM: null, sheetMarginMM: 10, darkMode: false })
    imported('machineTab', { probePlateMM: -3, probeSearchMM: 0, jogStepIndex: 99, jogFeedXY: 1234 })
    expect(useMachineStore.getState()).toMatchObject({ probePlateMM: 10, probeSearchMM: 25, jogStepIndex: 2, jogFeedXY: 1234 })
  })

  it('takes the drag lock as the user has it, not as CAM holds it', () => {
    const ui = () => useUIStore.getState()
    useUIStore.setState(useUIStore.getInitialState())
    // Their own lock is off; CAM has it on.
    ui().setRailMode('cam')
    expect(ui().moveLocked).toBe(true)
    expect(sections().interface.moveLocked).toBe(false)
    // Brought in while in CAM, it is theirs again on the way out, and CAM's still holds meanwhile.
    imported('interface', { moveLocked: true })
    expect([ui().moveLocked, ui().moveLockedBeforeCam]).toEqual([true, true])
    imported('interface', { moveLocked: false })
    expect(ui().moveLocked).toBe(true)
    ui().setRailMode('draw')
    expect(ui().moveLocked).toBe(false)
    imported('interface', { moveLocked: true })
    expect([ui().moveLocked, ui().moveLockedBeforeCam]).toEqual([true, null])
  })
})
