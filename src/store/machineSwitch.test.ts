import { beforeEach, afterEach, describe, expect, it } from 'vitest'
import { useMachineStore } from '../machine/machineStore'
import { useMachineLibraryStore, neededBy, normalizeMachineDef } from './machineLibraryStore'
import { installMachineLibrary, machineNow, newMachine, switchMachine } from './machineSwitch'
import { usePostProcessorStore } from './postProcessorStore'
import { useSpindleStore } from './spindleStore'
import { useUIStore } from './uiStore'
import { useWorkpieceStore } from './workpieceStore'
import { DEFAULT_ROTARY, rotaryBox } from '../cam/rotary'

const lib = () => useMachineLibraryStore.getState()
const wp = () => useWorkpieceStore.getState()
const active = () => lib().machines.find((m) => m.id === lib().activeId)!
const said = () => useUIStore.getState().statusMessage
let off = () => {}

beforeEach(() => {
  useWorkpieceStore.setState(useWorkpieceStore.getInitialState(), true)
  useMachineStore.setState(useMachineStore.getInitialState(), true)
  usePostProcessorStore.setState(usePostProcessorStore.getInitialState(), true)
  useSpindleStore.setState({ spindles: [] })
  useMachineLibraryStore.setState({ machines: [], activeId: '' })
  useWorkpieceStore.setState({ machineName: 'Big', tableLimitWidthMM: 1500, maxFeedMmMin: 4321 })
  useMachineStore.setState({ address: '10.0.0.5', probePlateMM: 19 })
  off = installMachineLibrary()
})
afterEach(() => off())

describe('the list of machines', () => {
  it('starts with the machine there was, unchanged', () => {
    expect(lib().machines).toHaveLength(1)
    expect(active()).toMatchObject({ name: 'Big', settings: { tableLimitWidthMM: 1500, maxFeedMmMin: 4321 }, controller: { address: '10.0.0.5', probePlateMM: 19 } })
    expect(wp()).toMatchObject({ machineName: 'Big', tableLimitWidthMM: 1500 })
  })

  it('gives every setting back after going to another machine and returning', () => {
    const big = lib().activeId
    const before = machineNow()
    newMachine()
    wp().setMachineName('Small')
    wp().setTableLimitWidth(300)
    wp().setMachineXDir('up')
    wp().setMachineRigidity(1)
    useMachineStore.getState().setProbe({ probePlateMM: 3 })
    const other = usePostProcessorStore.getState().profiles.find((p) => p.id !== before.postProcessorId)!.id
    usePostProcessorStore.getState().setActiveId(other)
    const small = lib().activeId, smallNow = machineNow()

    expect(switchMachine(big)).toBe(true)
    expect(machineNow()).toEqual(before)
    expect(switchMachine(small)).toBe(true)
    expect(machineNow()).toEqual(smallNow)
    expect(smallNow).toMatchObject({ name: 'Small', postProcessorId: other, controller: { probePlateMM: 3 } })
  })

  it('keeps an edit with the machine in use only, and shares Auto Feeds', () => {
    const big = lib().activeId
    newMachine(true)
    expect(active().name).toBe('Big copy')
    wp().setMaxFeed(999)
    wp().setAutoFeedEnabled(false)
    expect(active().settings.maxFeedMmMin).toBe(999)
    expect(lib().machines.find((m) => m.id === big)!.settings.maxFeedMmMin).toBe(4321)
    switchMachine(big)
    expect(wp().autoFeedEnabled).toBe(false)
  })

  it('gives each new machine a name of its own', () => {
    newMachine(); newMachine(); newMachine()
    expect(lib().machines.map((m) => m.name)).toEqual(['Big', 'New machine', 'New machine 2', 'New machine 3'])
  })

  it('changes the workpiece once, so toolpaths are generated again once', () => {
    const big = lib().activeId
    newMachine()
    let n = 0
    const stop = useWorkpieceStore.subscribe(() => { n++ })
    switchMachine(big)
    stop()
    expect(n).toBe(1)
  })

  it('stays on this machine while its controller is connected', () => {
    const big = lib().activeId
    newMachine()
    const small = lib().activeId
    useMachineStore.setState({ link: 'connected' })
    expect(switchMachine(big)).toBe(false)
    newMachine()
    expect(lib().machines).toHaveLength(2)
    expect(lib().activeId).toBe(small)
    expect(said()?.kind).toBe('warn')
  })

  it('leaves nothing of the last machine\'s job', () => {
    useMachineStore.setState({ job: { dir: '/', name: 'a.nc', preview: {} as never }, sdPath: '/x', zeroed: { x: true, y: true, z: true } })
    newMachine()
    expect(useMachineStore.getState()).toMatchObject({ job: null, sdPath: '/', zeroed: { x: false, y: false, z: false } })
  })

  it('says so when its post-processor or spindle is gone', () => {
    const big = lib().activeId
    newMachine()
    useMachineLibraryStore.setState((s) => ({ machines: s.machines.map((m) => (m.id === big
      ? { ...m, postProcessorId: 'pp-gone', settings: { ...m.settings, spindleType: 'spn-gone' } } : m)) }))
    expect(switchMachine(big)).toBe(true)
    expect(said()).toMatchObject({ kind: 'warn' })
    expect(said()!.text).toMatch(/post-processor.*spindle/)
    expect(wp().spindleType).toBe('vfd')
  })

  it('holds a range to a spindle edited meanwhile', () => {
    const big = lib().activeId
    const id = useSpindleStore.getState().addSpindle({ name: 'S', kind: 'vfd', minRpm: 6000, maxRpm: 24000 })
    wp().setSpindleType(id)
    newMachine()
    expect(neededBy({ spindle: id })).toBe('Big')
    useSpindleStore.getState().updateSpindle(id, { maxRpm: 12000 })
    switchMachine(big)
    expect(wp()).toMatchObject({ minSpindleRpm: 6000, maxSpindleRpm: 12000 })
    expect(neededBy({ spindle: id })).toBeNull()
  })

  it('turns a bar with the axes', () => {
    const big = lib().activeId
    newMachine()
    wp().setMachineXDir('up')
    const rotary = { ...DEFAULT_ROTARY, flat: { widthMM: 300, heightMM: 200, thicknessMM: 18, origin: 'center', zOrigin: 'top' } } as never
    wp().setRotary(rotary)
    switchMachine(big)
    expect(wp()).toMatchObject(rotaryBox(wp().rotary!, 'right'))
    wp().setRotary(null)
  })

  it('at start, has what the list says over what another tab left', () => {
    off()
    useMachineStore.setState({ probePlateMM: 1 })
    off = installMachineLibrary()
    expect(useMachineStore.getState().probePlateMM).toBe(19)
    expect(lib().machines).toHaveLength(1)
  })

  it('keeps its icon through edits and switches', () => {
    const big = lib().activeId
    lib().setLook(big, 'mill')
    wp().setMaxFeed(999)
    expect(active().look).toBe('mill')
    newMachine()
    expect(active().look).toBe('gantry')
    switchMachine(big)
    expect(active().look).toBe('mill')
    expect(normalizeMachineDef({ ...active(), look: 'spaceship' })!.look).toBe('gantry')
  })

  it('never deletes the one in use', () => {
    lib().deleteMachine(lib().activeId)
    expect(lib().machines).toHaveLength(1)
  })

  it('reads a damaged machine with defaults for what is wrong', () => {
    expect(normalizeMachineDef({ id: 'x' })).toBeNull()
    const m = normalizeMachineDef({ id: 'x', settings: { maxFeedMmMin: 'fast', machineXDir: 'sideways', accelZMmS2: 9 }, controller: { probePlateMM: null } })!
    expect(m.settings).toMatchObject({ maxFeedMmMin: 3000, machineXDir: 'right', accelZMmS2: 9 })
    expect(m.controller.probePlateMM).toBe(10)
  })
})
