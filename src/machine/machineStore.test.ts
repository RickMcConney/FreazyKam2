import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { AnyOperation } from '../store/toolpathStore'
import type { HttpRequest, HttpResponse, RelayHandlers } from './relayClient'

vi.mock('../cam/regenerate')
const played = vi.hoisted(() => [] as string[])
vi.mock('./jobSound', () => ({ playJobSound: (end: string) => { played.push(end) }, unlockSound: () => {} }))

// THE CONTROLLER, FAKED AT THE RELAY. The store talks to a RelayLink; this one answers
// as FluidNC does over the relay — [ESP800] names the socket port, commands answer "ok",
// /upload keeps an in-memory SD card — and hands the test the socket callbacks, so a
// status report or a dropped socket can be delivered exactly when a test wants one.
interface FakeLink {
  handlers: RelayHandlers
  calls: HttpRequest[]
  wsOpens: unknown[][]
  isOpen: boolean
  closed: boolean
}
const g = globalThis as unknown as {
  __link: FakeLink | null
  __openError: Error | null
  __respond: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>
}

vi.mock('./relayClient', () => {
  class RelaySetupError extends Error {}
  class RelayLink {
    calls: HttpRequest[] = []
    wsOpens: unknown[][] = []
    isOpen = false
    closed = false
    constructor(public address: string, public handlers: RelayHandlers) { g.__link = this as unknown as FakeLink }
    open() {
      if (g.__openError) return Promise.reject(g.__openError)
      this.isOpen = true
      return Promise.resolve()
    }
    http(req: HttpRequest) { this.calls.push(req); return Promise.resolve(g.__respond(req)) }
    wsOpen(...a: unknown[]) { this.wsOpens.push(a) }
    wsSend() {}
    wsClose() {}
    setTitle() {}
    setTheme() {}
    close() { this.isOpen = false; this.closed = true }
  }
  return { RelayLink, RelaySetupError, RELAY_CLOSED: 'relay closed' }
})

const ESP800 = JSON.stringify({ cmd: '800', status: 'ok', data: { FWVersion: '3.9.1', WebCommunication: 'Synchronous', WebSocketPort: '82' } })
const PROGRAM = 'G21 G90\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F300\nG1 X10 Y0 F1000\nG1 X10 Y10\nG0 Z5\n'

// The SD card and the controller's answers. Tests replace pieces of `respond` per case.
let card: Map<string, string>
const listing = (dir: string) => JSON.stringify({
  path: dir, status: 'Ok', total: '7 GB', used: '1 MB', occupation: '1',
  files: [...card.keys()].filter((k) => k.startsWith(dir === '/' ? '/' : `${dir}/`)).map((k) => ({ name: k.slice(k.lastIndexOf('/') + 1), size: '1 KB' })),
})
async function controller(req: HttpRequest): Promise<HttpResponse> {
  if (req.path === '/command') {
    if (req.query?.cmd === '[ESP800]json=yes') return { status: 200, body: ESP800 }
    return { status: 200, body: 'ok' }
  }
  if (req.path === '/upload') {
    const dir = req.query?.path ?? (req.form?.find((f) => f[0] === 'path')?.[1] as string) ?? '/'
    if (req.method === 'POST') {
      // The file field is named by its FULL path on the card, as sdUploadForm sends it.
      const file = req.form!.find((f) => typeof f[1] !== 'string')!
      card.set(file[2]!, await (file[1] as Blob).text())
    } else if (req.query?.action === 'delete') {
      card.delete(`${dir === '/' ? '' : dir}/${req.query.filename}`)
    }
    return { status: 200, body: listing(dir) }
  }
  if (req.path.startsWith('/sd/')) {
    const text = card.get(decodeURIComponent(req.path.slice(3)))
    return text === undefined ? { status: 404, body: 'not found' } : { status: 200, body: text }
  }
  return { status: 404, body: '' }
}

type Store = typeof import('./machineStore')['useMachineStore']
let useMachineStore: Store
let workpiece: typeof import('../store/workpieceStore')['useWorkpieceStore']

const link = () => g.__link!
const flush = () => vi.advanceTimersByTimeAsync(0)
const store = () => useMachineStore.getState()

/** A status report arriving on the socket, as the controller's serial stream. */
function report(line: string) {
  link().handlers.onWsBinary!(new TextEncoder().encode(`${line}\n`).buffer as ArrayBuffer)
}

/** The commands sent since the last call, the background traffic (`?`, $Report, [ESP…]) left out. */
let seen = 0
function sent(): string[] {
  const cmds = link().calls.slice(seen)
    .filter((c) => c.path === '/command' && c.query?.cmd !== undefined)
    .map((c) => c.query!.cmd)
    .filter((c) => c !== '?' && !c.startsWith('$Report') && !c.startsWith('[ESP'))
  seen = link().calls.length
  return cmds
}

/** Connect, have the socket name our session, and report the machine Idle at `mpos` with offset `wco`. */
async function connect(mpos = '0.000,0.000,0.000', wco = '0.000,0.000,0.000') {
  const p = store().connect()
  await flush()
  await p
  link().handlers.onWsText!('CURRENTID:7')
  await flush()
  report(`<Idle|MPos:${mpos}|FS:0,0|WCO:${wco}>`)
  await flush()
  seen = link().calls.length
}

const zeroAll = async () => { store().zero(['x', 'y', 'z']); await flush(); sent() }

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  g.__link = null
  g.__openError = null
  g.__respond = controller
  card = new Map([['/a.nc', PROGRAM]])
  seen = 0
  // An empty localStorage per test: the store persists its settings, and under node with
  // none zustand warns on every set, which buries any real output.
  const mem = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v) },
    removeItem: (k: string) => { mem.delete(k) },
  })
  // A fresh module per test: the store keeps its session (and the zeros it may restore)
  // in module variables that would otherwise carry from one test to the next.
  useMachineStore = (await import('./machineStore')).useMachineStore
  workpiece = (await import('../store/workpieceStore')).useWorkpieceStore
  workpiece.setState({ safeHeightMM: 5, zOrigin: 'top' })
})

afterEach(() => {
  store().disconnect()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('connecting', () => {
  it('asks [ESP800] for the socket port, opens the socket there, and reads the SD card', async () => {
    const p = store().connect()
    await flush(); await p
    expect(link().calls[0].query).toEqual({ cmd: '[ESP800]json=yes' })
    expect(link().wsOpens[0][0]).toBe(82)
    expect(link().calls.some((c) => c.path === '/upload' && c.query?.action === 'list')).toBe(true)
    expect(store().sdListing?.files.map((f) => f.name)).toEqual(['a.nc'])
  })

  it('is connected only once the socket names the session, and every command then carries that PAGEID', async () => {
    const p = store().connect()
    await flush(); await p
    expect(store().link).toBe('connecting')
    link().handlers.onWsText!('CURRENTID:7')
    expect(store().link).toBe('connected')
    store().command('$X')
    await flush()
    expect(link().calls[link().calls.length - 1].query).toEqual({ cmd: '$X', PAGEID: '7' })
  })

  it('gives up, closing the relay, when [ESP800] names no socket', async () => {
    g.__respond = (req) => (req.query?.cmd === '[ESP800]json=yes' ? { status: 200, body: '{"status":"error"}' } : controller(req))
    const p = store().connect()
    await flush(); await p
    expect(store().link).toBe('disconnected')
    expect(store().error).toMatch(/did not name a WebSocket port/)
    expect(link().closed).toBe(true)
  })

  it('offers the relay setup when the relay never answers', async () => {
    const { RelaySetupError } = await import('./relayClient')
    g.__openError = new RelaySetupError('No answer from the relay')
    await store().connect()
    expect(store()).toMatchObject({ link: 'disconnected', relayMissing: true })
  })

  it('drops the connection when another WebUI session takes the controller over', async () => {
    await connect()
    link().handlers.onWsText!('ACTIVEID:9')
    expect(store().link).toBe('disconnected')
    expect(store().error).toMatch(/Another WebUI session/)
  })

  it('a reconnect whose socket drops before it is named does not later read as connected', async () => {
    // Its "live after 2 s without a session id" timer used to fire into the NEXT attempt:
    // connected with no socket, the retry count back to 0, never giving up on a controller
    // that drops every socket.
    await connect()
    link().handlers.onWsState!('closed', 1006)
    expect(store().link).toBe('connecting')
    await vi.advanceTimersByTimeAsync(2000)             // the reconnect opens a socket…
    link().handlers.onWsState!('open')
    await vi.advanceTimersByTimeAsync(500)
    link().handlers.onWsState!('closed', 1006)          // …which drops half a second later
    await vi.advanceTimersByTimeAsync(1600)             // past where the first socket's wait ran out
    expect(store().link).toBe('connecting')
    expect(store().log.some((l) => /Reconnected/.test(typeof l === 'string' ? l : JSON.stringify(l)))).toBe(false)
    expect(store().error).toMatch(/reconnecting \(2\//)
  })

  it('starts a reopened socket on a fresh line — half a report from the dropped one is not glued on', async () => {
    await connect()
    link().handlers.onWsBinary!(new TextEncoder().encode('<Run|MPos:1.000,').buffer as ArrayBuffer)
    link().handlers.onWsState!('closed', 1006)
    await vi.advanceTimersByTimeAsync(2000)
    link().handlers.onWsState!('open')
    link().handlers.onWsText!('CURRENTID:8')
    await flush()
    report('<Idle|MPos:5.000,6.000,7.000|FS:0,0>')
    expect(store().position).toMatchObject({ state: 'Idle', mpos: [5, 6, 7] })
  })

  it('a Disconnect while [ESP800] is still pending is just a disconnect, not an error', async () => {
    let answer!: (r: HttpResponse) => void
    g.__respond = (req) => req.query?.cmd === '[ESP800]json=yes'
      ? new Promise<HttpResponse>((res) => { answer = res })
      : controller(req)
    const p = store().connect()
    await flush()
    store().disconnect()
    answer({ status: 0, body: 'relay closed' })     // what the relay hands back to a pending request
    await p
    await flush()
    expect(store().link).toBe('disconnected')
    expect(store().error).toBeNull()
    expect(link().wsOpens).toEqual([])
  })

  it('reads a status report split across two socket frames', async () => {
    await connect()
    const bytes = new TextEncoder().encode('<Run|MPos:1.000,2.000,3.000|FS:500,0>\n')
    link().handlers.onWsBinary!(bytes.slice(0, 9).buffer as ArrayBuffer)
    expect(store().position.state).toBe('Idle')
    link().handlers.onWsBinary!(bytes.slice(9).buffer as ArrayBuffer)
    expect(store().position).toMatchObject({ state: 'Run', mpos: [1, 2, 3] })
  })
})

describe('work zero', () => {
  it('zeroes in the active coordinate system and marks the axes zeroed', async () => {
    await connect()
    store().zero(['x', 'y'])
    await flush()
    expect(sent()).toEqual(['G10 L20 P0 X0 Y0'])
    expect(store().zeroed).toEqual({ x: true, y: true, z: false })
  })

  it('sends nothing and marks nothing while not connected', () => {
    store().zero(['x'])
    expect(store().zeroed.x).toBe(false)
  })

  it('clears every zero on an Alarm — steps may have been lost', async () => {
    await connect()
    await zeroAll()
    report('<Alarm|MPos:0.000,0.000,0.000|FS:0,0>')
    expect(store().zeroed).toEqual({ x: false, y: false, z: false })
  })

  it('clears every zero when the motors are released — the axes can be pushed by hand', async () => {
    await connect()
    await zeroAll()
    store().setMotors(false)
    await flush()
    expect(sent()).toEqual(['$MD'])
    expect(store().zeroed).toEqual({ x: false, y: false, z: false })
  })

  it('refuses $ME/$MD while a job runs — FluidNC takes them only Idle or in Alarm', async () => {
    await connect()
    report('<Run|MPos:0.000,0.000,0.000|FS:500,0>')
    store().setMotors(false)
    await flush()
    expect(sent()).toEqual([])
  })

  it('does not trust any zero after a disconnect', async () => {
    await connect()
    await zeroAll()
    store().disconnect()
    expect(store().zeroed).toEqual({ x: false, y: false, z: false })
  })
})

describe('jogging and Go to', () => {
  it('a jog with Z in it runs at the Z feed, an XY jog at the XY feed', async () => {
    await connect()
    store().jog({ x: 10 }); store().jog({ z: -1 }); await flush()
    expect(sent()).toEqual(['$J=G91 G21 X10 F1000', '$J=G91 G21 Z-1 F300'])
  })

  it('Go to lifts the tool to the safe height FIRST when it is below it, so it is not dragged through the stock', async () => {
    await connect()
    await zeroAll()
    report('<Idle|MPos:0.000,0.000,-2.000|FS:0,0>')
    await store().goTo(40, 30)
    expect(sent()).toEqual(['$J=G90 G21 Z5 F300', '$J=G90 G21 X40 Y30 F1000'])
  })

  it('Go to measures the safe height from the stock bottom when the Z origin is there', async () => {
    workpiece.setState({ zOrigin: 'bottom', thicknessMM: 19 })
    await connect()
    await zeroAll()
    await store().goTo(40, 30)
    expect(sent()).toEqual(['$J=G90 G21 Z24 F300', '$J=G90 G21 X40 Y30 F1000'])
  })

  it('Go to leaves Z alone when the tool is already above the safe height', async () => {
    await connect()
    await zeroAll()
    report('<Idle|MPos:0.000,0.000,20.000|FS:0,0>')
    await store().goTo(40, 30)
    expect(sent()).toEqual(['$J=G90 G21 X40 Y30 F1000'])
  })

  it('Go to does not lift without a Z zero — there is no knowing where the safe height is', async () => {
    await connect()
    store().zero(['x', 'y']); await flush(); sent()
    await store().goTo(40, 30)
    expect(sent()).toEqual(['$J=G90 G21 X40 Y30 F1000'])
  })

  it('Go to goes nowhere until X and Y are zeroed', async () => {
    await connect()
    await store().goTo(40, 30)
    expect(sent()).toEqual([])
  })

  it('Go to origin needs all three zeros and an Idle machine', async () => {
    await connect()
    store().zero(['x', 'y']); await flush(); sent()
    await store().goToOrigin()
    expect(sent()).toEqual([])
    store().zero(['z']); await flush(); sent()
    report('<Jog|MPos:0.000,0.000,0.000|FS:500,0>')
    await store().goToOrigin()
    expect(sent()).toEqual([])
  })

  it('Go to origin moves Z to the safe height, down as well as up, then to X0 Y0', async () => {
    await connect()
    await zeroAll()
    report('<Idle|MPos:0.000,0.000,30.000|FS:0,0>')
    await store().goToOrigin()
    expect(sent()).toEqual(['$J=G90 G21 Z5 F300', '$J=G90 G21 X0 Y0 F1000'])
  })
})

describe('typing a position', () => {
  it('Set makes the spot that number and ticks the axis, moving nothing', async () => {
    await connect('100.000,0.000,0.000')
    store().setWork('x', 3.175); await flush()
    expect(sent()).toEqual(['G10 L20 P0 X3.175'])
    expect(store().zeroed).toEqual({ x: true, y: false, z: false })
  })
  it('a Set on a homed axis comes back when re-homing finds its offset unchanged', async () => {
    await connect('100.000,0.000,0.000')
    const home = (wcoX: string) => { store().home('x'); report('<Home|MPos:0,0,0|FS:0,0>'); report(`<Idle|MPos:100.000,0.000,0.000|FS:0,0|WCO:${wcoX},0.000,0.000>`) }
    home('0.000')
    store().setWork('x', 3); await flush()
    report('<Alarm|MPos:100.000,0.000,0.000|FS:0,0>')
    expect(store().zeroed.x).toBe(false)
    home('97.000')
    expect(store().zeroed.x).toBe(true)
  })
  it('Go moves that axis alone, up to the safe height first', async () => {
    await connect('0.000,0.000,1.000'); useMachineStore.setState({ zeroed: { x: true, y: false, z: true } })
    await store().goToAxis('x', -20)
    expect(sent()).toEqual(['$J=G90 G21 Z5 F300', '$J=G90 G21 X-20 F1000'])
    await store().goToAxis('z', 2)
    expect(sent()).toEqual(['$J=G90 G21 Z2 F300'])
  })
  it('Go does nothing on an axis that is not zeroed, nor while moving', async () => {
    await connect()
    await store().goToAxis('y', 5)
    useMachineStore.setState({ zeroed: { x: true, y: true, z: true } })
    report('<Jog|MPos:0.000,0.000,0.000|FS:500,0>')
    await store().goToAxis('y', 5); store().setWork('y', 5); await flush()
    expect(sent()).toEqual([])
  })
})

describe('homing', () => {
  it('a homing cycle that ends Idle asks for the axes to be zeroed — homing alone zeroes nothing', async () => {
    await connect()
    store().home()
    await flush()
    expect(sent()).toEqual(['$H'])
    report('<Home|MPos:0.000,0.000,0.000|FS:0,0>')
    report('<Idle|MPos:0.000,0.000,0.000|FS:0,0|WCO:0.000,0.000,0.000>')
    expect(store().zeroed).toEqual({ x: false, y: false, z: false })
    expect(store().log[store().log.length - 1]).toMatch(/now zero X, Y, Z/)
  })

  it('brings back a zero set on a homed axis when re-homing finds the controller\'s offset unchanged', async () => {
    await connect()
    store().home(); await flush()
    report('<Home|MPos:0.000,0.000,0.000|FS:0,0>')
    report('<Idle|MPos:10.000,20.000,-5.000|FS:0,0|WCO:0.000,0.000,0.000>')
    await zeroAll()       // G10 L20 makes the offset the machine position: 10, 20, -5
    store().disconnect()
    await connect('0.000,0.000,0.000', '10.000,20.000,-5.000')
    expect(store().zeroed).toEqual({ x: false, y: false, z: false })
    store().home(); await flush()
    report('<Home|MPos:0.000,0.000,0.000|FS:0,0>')
    report('<Idle|MPos:0.000,0.000,0.000|FS:0,0|WCO:10.000,20.000,-5.000>')
    expect(store().zeroed).toEqual({ x: true, y: true, z: true })
  })

  it('does not bring a zero back when the controller\'s offset has changed since', async () => {
    await connect()
    store().home(); await flush()
    report('<Home|MPos:0.000,0.000,0.000|FS:0,0>')
    report('<Idle|MPos:10.000,20.000,-5.000|FS:0,0|WCO:0.000,0.000,0.000>')
    await zeroAll()
    store().disconnect()
    await connect('0.000,0.000,0.000', '99.000,20.000,-5.000')
    store().home(); await flush()
    report('<Home|MPos:0.000,0.000,0.000|FS:0,0>')
    report('<Idle|MPos:0.000,0.000,0.000|FS:0,0|WCO:99.000,20.000,-5.000>')
    expect(store().zeroed).toEqual({ x: false, y: true, z: true })
  })

  it('STOP during homing soft-resets — homing ignores a feed hold', async () => {
    await connect()
    report('<Home|MPos:0.000,0.000,0.000|FS:0,0>')
    store().stopMotion(); await flush()
    expect(sent()).toEqual(['\x18'])
  })
})

describe('a machine without homing switches', () => {
  beforeEach(() => { useMachineStore.setState({ hasHoming: false }) })

  it('keeps its zeros across a reconnect when it comes back exactly where it was', async () => {
    await connect('12.000,34.000,-2.000', '12.000,34.000,-2.000')
    await zeroAll()
    store().disconnect()
    await connect('12.000,34.000,-2.000', '12.000,34.000,-2.000')
    expect(store().zeroed).toEqual({ x: true, y: true, z: true })
  })

  it('drops its zeros when it comes back anywhere else (a restart wakes at machine 0)', async () => {
    await connect('12.000,34.000,-2.000', '12.000,34.000,-2.000')
    await zeroAll()
    store().disconnect()
    await connect('0.000,0.000,0.000', '12.000,34.000,-2.000')
    expect(store().zeroed).toEqual({ x: false, y: false, z: false })
  })
})

describe('running a job', () => {
  async function loaded() {
    await connect()
    await store().sdLoad('a.nc')
    sent()
  }

  it('loading a file reads it off the card, previews it and shows it on the map', async () => {
    await loaded()
    expect(store().job).toMatchObject({ dir: '/', name: 'a.nc' })
    expect(store().job!.preview.segments).toBeGreaterThan(0)
  })

  it('runs the loaded file by its full path once X, Y and Z are zeroed', async () => {
    await loaded()
    await zeroAll()
    store().runJob(); await flush()
    expect(sent()).toEqual(['$SD/Run=/a.nc'])
  })

  it('will not run before all three axes are zeroed', async () => {
    await loaded()
    store().zero(['x', 'y']); await flush(); sent()
    store().runJob(); await flush()
    expect(sent()).toEqual([])
  })

  it('will not run once the job is unloaded — the map is bare and there is nothing to run', async () => {
    await loaded()
    await zeroAll()
    store().unloadJob()
    expect(store().job).toBeNull()
    store().runJob(); await flush()
    expect(sent()).toEqual([])
  })

  it('will not run while the card is busy — the file may still be the one being replaced', async () => {
    await loaded()
    await zeroAll()
    useMachineStore.setState({ sdBusy: 'Loading b.nc…' })
    store().runJob(); await flush()
    expect(sent()).toEqual([])
  })

  it('will not run unless the machine is Idle', async () => {
    await loaded()
    await zeroAll()
    report('<Jog|MPos:0.000,0.000,0.000|FS:500,0>')
    store().runJob(); await flush()
    expect(sent()).toEqual([])
  })
})

describe('the sound when a job ends', () => {
  const run = () => report('<Run|MPos:0.000,0.000,0.000|FS:500,0|SD:10.00,/a.nc>')
  const idle = () => report('<Idle|MPos:0.000,0.000,0.000|FS:0,0>')
  beforeEach(() => { played.length = 0 })

  it('tells done from stopped early', async () => {
    await connect(); run(); idle()
    expect(played).toEqual(['finished'])
    run(); report('<Alarm|MPos:0.000,0.000,0.000|FS:0,0>')
    expect(played).toEqual(['finished', 'interrupted'])
  })
  it('is silent when turned off', async () => {
    await connect(); store().setJobSound(false); run(); idle()
    expect(played).toEqual([])
  })
  it('is silent for a job the user stopped or cancelled, and for a Disconnect', async () => {
    await connect(); run(); store().softReset(); report('<Alarm|MPos:0.000,0.000,0.000|FS:0,0>')
    idle(); run(); report('<Hold:0|MPos:0.000,0.000,0.000|FS:0,0>'); store().cancelJob(); idle()
    run(); store().disconnect(); await flush()
    expect(played).toEqual([])
  })
  it('sounds when the connection is given up while a job runs', async () => {
    await connect(); run()
    link().handlers.onClosed!()
    expect(played).toEqual(['interrupted'])
  })
})

describe('stopping and cancelling', () => {
  it('STOP is a feed hold while running — decelerates and keeps position, no alarm', async () => {
    await connect()
    report('<Run|MPos:0.000,0.000,0.000|FS:500,0>')
    store().stopMotion(); await flush()
    expect(sent()).toEqual(['!'])
  })

  it('Cancel does nothing while the hold is still decelerating (Hold:1), where a reset would alarm', async () => {
    await connect()
    report('<Hold:1|MPos:0.000,0.000,0.000|FS:0,0>')
    store().cancelJob(); await flush()
    expect(sent()).toEqual([])
  })

  it('Cancel at Hold:0 resets, then lifts the tool to the safe height once Idle', async () => {
    await connect()
    await zeroAll()
    report('<Hold:0|MPos:0.000,0.000,-3.000|FS:0,0|WCO:0.000,0.000,0.000>')
    store().cancelJob(); await flush()
    expect(sent()).toEqual(['\x18'])
    report('<Idle|MPos:0.000,0.000,-3.000|FS:0,0>')
    await flush()
    expect(sent()).toEqual(['$J=G90 G21 Z5 F300'])
  })

  it('a Cancel that ends in Alarm does not lift', async () => {
    await connect()
    await zeroAll()
    report('<Hold:0|MPos:0.000,0.000,-3.000|FS:0,0|WCO:0.000,0.000,0.000>')
    store().cancelJob(); await flush(); sent()
    report('<Alarm|MPos:0.000,0.000,-3.000|FS:0,0>')
    await flush()
    expect(sent()).toEqual([])
  })
})

describe('why the machine stands still', () => {
  const run = () => report('<Run|MPos:0.000,0.000,0.000|FS:500,0|SD:10.00,/a.nc>')
  const hold = () => report('<Hold:0|MPos:0.000,0.000,0.000|FS:0,0>')
  const change = '[MSG:INFO: MSG, T2 V-bit - change tool]'

  it('a tool change shows the program\'s message until it is resumed', async () => {
    await connect(); run(); report(change)
    expect(store().holdMessage).toBeNull()
    hold()
    expect(store().holdMessage).toBe('T2 V-bit - change tool')
    run()
    expect(store().holdMessage).toBeNull()
  })
  it('takes a message that comes just after the hold', async () => {
    await connect(); run(); hold(); report(change)
    expect(store().holdMessage).toBe('T2 V-bit - change tool')
  })
  it('our own pause shows none, and keeps it for the M0 still to come', async () => {
    await connect(); run(); report(change)
    store().feedHold(); hold()
    expect(store().holdMessage).toBeNull()
    run(); hold()
    expect(store().holdMessage).toBe('T2 V-bit - change tool')
  })
  it('a pause that came to nothing does not hide the next job\'s message', async () => {
    await connect(); run(); store().stopMotion()
    report('<Idle|MPos:0.000,0.000,0.000|FS:0,0>')
    run(); report(change); hold()
    expect(store().holdMessage).toBe('T2 V-bit - change tool')
  })
  it('is not the first tool\'s note, nor a message the program has gone on from', async () => {
    await connect(); run(); report('[MSG:INFO: MSG, T1 V-bit - start with this tool]'); hold()
    expect(store().holdMessage).toBeNull()
    run(); report(change); report('[MSG:INFO: PRINT, Op 2 of 2: Pocket]'); hold()
    expect(store().holdMessage).toBeNull()
  })

  const alarm = (code: number) => { report('<Alarm|MPos:0.000,0.000,0.000|FS:0,0>'); report(`ALARM:${code}`) }
  it('leaves a soft limit by a reset, and the unhomed alarm that follows by $X', async () => {
    await connect(); alarm(2)
    expect(store().alarmCode).toBe(2)
    store().clearAlarm(); await flush()
    expect(sent()).toEqual(['\x18'])
    alarm(14)
    store().clearAlarm(); await flush()
    expect(sent()).toEqual(['$X'])
    report('<Idle|MPos:0.000,0.000,0.000|FS:0,0>')
    expect(store().alarmCode).toBeNull()
  })
  it('keeps the reason when it comes before the report that says Alarm', async () => {
    await connect(); report('ALARM:1'); run()
    report('<Alarm|MPos:0.000,0.000,0.000|FS:0,0>')
    expect(store().alarmCode).toBe(1)
  })
})

describe('overrides', () => {
  it('a step goes to the next multiple of 10 — one +10 byte from a round number', async () => {
    await connect()
    await store().overrideStep('feed', 1)
    expect(sent()).toEqual(['\x91'])                   // 100 → 110
    report('<Idle|MPos:0.000,0.000,0.000|FS:0,0|Ov:110,100,100>')
    await store().overrideStep('feed', -1)
    expect(sent()).toEqual(['\x92'])                   // 110 → 100
  })

  it('lands on the round number from anywhere, in 1 % bytes for the remainder', async () => {
    await connect()
    report('<Idle|MPos:0.000,0.000,0.000|FS:0,0|Ov:103,100,100>')
    await store().overrideStep('feed', 1)
    expect(sent()).toEqual(Array(7).fill('\x93'))      // 103 → 110
  })

  it('a second press before the controller reports the first builds on where the first was heading', async () => {
    await connect()
    report('<Idle|MPos:0.000,0.000,0.000|FS:0,0|Ov:103,100,100>')
    await store().overrideStep('feed', 1); sent()
    await store().overrideStep('feed', 1)              // the report still says 103 %
    expect(sent()).toEqual(['\x91'])                   // 110 → 120, not 103 → 110 again
  })
})

describe('the SD card', () => {
  it('a failed load says why and keeps the job that was loaded', async () => {
    await connect()
    await store().sdLoad('a.nc')
    await store().sdLoad('missing.nc')
    expect(store().sdError).toMatch(/Could not read missing.nc: HTTP 404/)
    expect(store().job?.name).toBe('a.nc')
  })

  it('deleting the loaded job unloads it, leaving the map clear', async () => {
    await connect()
    await store().sdLoad('a.nc')
    await store().sdDelete('a.nc')
    expect(store().job).toBeNull()
    expect(store().sdListing?.files).toEqual([])
  })

  it('uploading over the loaded job replaces its preview with the new contents', async () => {
    await connect()
    await store().sdLoad('a.nc')
    const before = store().job!.preview.segments
    await store().sdUpload(new File([`${PROGRAM}G1 X0 Y10\nG1 X0 Y0\n`], 'a.nc'))
    expect(store().job!.preview.segments).toBeGreaterThan(before)
    expect(card.get('/a.nc')).toContain('G1 X0 Y10')
  })

  it('an upload lands in the folder shown and lists it', async () => {
    await connect()
    await store().sdUpload(new File(['G0 X0\n'], 'b.nc'))
    expect(store().sdListing?.files.map((f) => f.name)).toEqual(['a.nc', 'b.nc'])
    expect(store().sdBusy).toBeNull()
  })

  it('an uploaded file becomes the job and the map shows it, as Send to card does', async () => {
    await connect()
    await store().sdUpload(new File([PROGRAM], 'b.nc'))
    expect(store().job).toMatchObject({ dir: '/', name: 'b.nc' })
    expect(store().job!.preview.segments).toBeGreaterThan(0)
  })

  it('an upload that never reaches the card does not become the job, and says so', async () => {
    await connect()
    await store().sdLoad('a.nc')
    g.__respond = (req) => (req.method === 'POST' ? { status: 200, body: listing('/') } : controller(req))
    await store().sdUpload(new File(['G0 X0\n'], 'lost.nc'))
    expect(store().job?.name).toBe('a.nc')
    expect(store().sdError).toMatch(/did not appear on the card/)
  })

  it('a FAILED upload of a file already on the card leaves the loaded job as the card has it', async () => {
    // Re-uploading an edited a.nc is the usual case. The POST times out (status 0), so the
    // card still holds the OLD a.nc and Run would start that — but the listing from before
    // the upload still named a.nc, and success was judged from it: the job swapped to the
    // NEW program's preview, so the map showed one program while the machine would cut
    // another.
    await connect()
    await store().sdLoad('a.nc')
    const before = store().job!.preview
    g.__respond = (req) => (req.method === 'POST' ? { status: 0, body: 'timeout' } : controller(req))
    await store().sdUpload(new File([`${PROGRAM}G1 X0 Y10\nG1 X0 Y0\n`], 'a.nc'))
    expect(card.get('/a.nc')).toBe(PROGRAM)
    expect(store().job!.preview).toBe(before)
    expect(store().sdError).toMatch(/HTTP 0/)
  })

  it('an upload answered with something other than a listing is not judged landed either', async () => {
    await connect()
    await store().sdLoad('a.nc')
    const before = store().job!.preview
    g.__respond = (req) => (req.method === 'POST' ? { status: 200, body: '<html>busy</html>' } : controller(req))
    await store().sdUpload(new File([`${PROGRAM}G1 X0 Y10\n`], 'a.nc'))
    expect(store().job!.preview).toBe(before)
    expect(store().sdError).toMatch(/did not answer with a listing/)
  })

  it('sending the design with no toolpaths says so and uploads nothing', async () => {
    await connect()
    await store().sendDesignToCard()
    expect(store().sdError).toMatch(/no toolpaths/)
    expect(link().calls.some((c) => c.method === 'POST')).toBe(false)
  })

  describe('with a G-code file open', () => {
    const opened = (filename: string, more = {}) => ({ id: filename, type: 'gcode', name: filename, filename, gcode: PROGRAM, visible: true, status: 'done', toolId: 'x', color: '#fff',
      segments: [{ x: 0, y: 0, z: 0, rapid: false }], ...more }) as unknown as AnyOperation
    // The store as the machine's own copy of the modules has it.
    const open = async (...ops: AnyOperation[]) => (await import('../store/toolpathStore')).useToolpathStore.setState({ operations: ops })
    afterEach(() => open())

    it('sends that file as it is, under its own name, and loads it', async () => {
      await connect()
      await open(opened('My part.nc'))
      await store().sendFileToCard('My part.nc')
      expect(store().sdError).toBeNull()
      expect(card.get('/My_part.nc')).toBe(PROGRAM)
      expect(store().job?.name).toBe('My_part.nc')
      expect(store().sdBusy).toBeNull()
    })
    it('sends the one asked for of several, and never the toolpaths they were split from', async () => {
      await connect()
      const own = { ...opened('whole'), type: 'profile', filename: undefined, gcode: undefined } as unknown as AnyOperation
      await open(own, opened('t1.nc'), opened('t2.nc'))
      const had = card.size
      await store().sendFileToCard('t2.nc')
      expect([...card.keys()].slice(had)).toEqual(['/t2.nc'])
      expect(store().job?.name).toBe('t2.nc')
      await store().sendFileToCard('t1.nc')
      expect(store().job?.name).toBe('t1.nc')
    })
    it('never puts the whole design on the card over an opened file of its name', async () => {
      await connect()
      const [{ useToolStore }, { useProjectStore }] = await Promise.all([import('../store/toolStore'), import('../store/projectStore')])
      useProjectStore.setState({ name: 'box' })
      const own = { ...opened('cut'), type: 'surface', toolId: useToolStore.getState().tools[0].id, depthMM: 1, stepDownMM: 1, stepoverPercent: 40, filename: undefined, gcode: undefined,
        segments: [{ x: 5, y: 5, z: 5, rapid: true }, { x: 5, y: 5, z: -1, rapid: false }, { x: 20, y: 5, z: -1, rapid: false }] } as unknown as AnyOperation
      await open(own, opened('box.nc'))
      await store().sendFileToCard('box.nc')
      await store().sendDesignToCard()
      expect(store().sdError).toBeNull()
      expect(card.get('/box.nc')).toBe(PROGRAM)
      expect(store().job?.name).toBe('box_whole.nc')
    })
    it('sends nothing for one that was hidden', async () => {
      await connect()
      await open(opened('a1.nc', { visible: false }))
      await store().sendFileToCard('a1.nc')
      expect(card.has('/a1.nc')).toBe(false)
    })
    it('asks for the file again when a saved project brought it back without its text', async () => {
      await connect()
      await open(opened('old.nc', { gcode: undefined }))
      await store().sendFileToCard('old.nc')
      expect(store().sdError).toMatch(/Open old\.nc again/)
    })
  })
})

describe('a dropped socket', () => {
  it('reopens the socket after a pause, keeping the relay window', async () => {
    await connect()
    link().handlers.onWsState!('closed', 1006)
    expect(store().link).toBe('connecting')
    await vi.advanceTimersByTimeAsync(2000)
    expect(link().wsOpens).toHaveLength(2)
    link().handlers.onWsText!('CURRENTID:8')
    expect(store().link).toBe('connected')
  })

  it('gives up after four reconnects', async () => {
    await connect()
    for (let i = 0; i < 5; i++) {
      link().handlers.onWsState!('closed', 1006)
      await vi.advanceTimersByTimeAsync(2000)
    }
    expect(store().link).toBe('disconnected')
    expect(store().error).toMatch(/gave up after 4 reconnects/)
  })

  it('keeps the zeros when the machine reports itself where it was', async () => {
    await connect('5.000,5.000,0.000', '5.000,5.000,0.000')
    await zeroAll()
    link().handlers.onWsState!('closed', 1006)
    await vi.advanceTimersByTimeAsync(2000)
    link().handlers.onWsText!('CURRENTID:8')
    report('<Idle|MPos:5.000,5.000,0.000|FS:0,0>')
    expect(store().zeroed).toEqual({ x: true, y: true, z: true })
  })

  it('drops the zeros when the idle machine moved while the socket was down', async () => {
    await connect('5.000,5.000,0.000', '5.000,5.000,0.000')
    await zeroAll()
    link().handlers.onWsState!('closed', 1006)
    await vi.advanceTimersByTimeAsync(2000)
    link().handlers.onWsText!('CURRENTID:8')
    report('<Idle|MPos:0.000,0.000,0.000|FS:0,0>')
    expect(store().zeroed).toEqual({ x: false, y: false, z: false })
  })

  it('reconnects when the socket has carried nothing for 12 s — a half-open connection the browser has not noticed', async () => {
    await connect()
    await vi.advanceTimersByTimeAsync(15000)
    expect(store().link).toBe('connecting')
    expect(store().log.some((l) => /silent/.test(l))).toBe(true)
  })

    it('reconnects when the controller says the socket a command named is dead', async () => {
    await connect()
    g.__respond = (req) => (req.query?.cmd === '$X' ? { status: 500, body: 'WebSocket dead' } : controller(req))
    store().command('$X'); await flush()
    expect(store().link).toBe('connecting')
  })
})

describe('status polling', () => {
  const polls = () => link().calls.filter((c) => c.query?.cmd === '?').length

  it('polls `?` when the controller never confirmed auto-reporting', async () => {
    await connect()
    await vi.advanceTimersByTimeAsync(1500)
    expect(polls()).toBeGreaterThan(0)
  })

  it('stays quiet while Idle once auto-reporting is confirmed — an idle machine reports only changes', async () => {
    await connect()
    report('[MSG: Auto report interval set to 200 ms]')
    await vi.advanceTimersByTimeAsync(3000)
    expect(polls()).toBe(0)
  })

  it('polls an unsettled hold even with auto-reporting — Hold:1 → Hold:0 changes no state, so nothing is pushed', async () => {
    await connect()
    report('[MSG: Auto report interval set to 200 ms]')
    report('<Hold:1|MPos:0.000,0.000,0.000|FS:0,0>')
    await vi.advanceTimersByTimeAsync(1000)
    expect(polls()).toBeGreaterThan(0)
  })
})

describe('the console\'s command history', () => {
  it('remembers typed commands oldest first, a repeat of the last one once', () => {
    store().rememberCommand('$X')
    store().rememberCommand('G0 X10')
    store().rememberCommand('G0 X10')
    store().rememberCommand('  ')
    expect(store().cmdHistory).toEqual(['$X', 'G0 X10'])
  })

  it('keeps only the last fifty', () => {
    for (let i = 0; i < 60; i++) store().rememberCommand(`G0 X${i}`)
    expect(store().cmdHistory).toHaveLength(50)
    expect(store().cmdHistory[0]).toBe('G0 X10')
  })
})

describe('macros', () => {
  const park = 'G53 G0 Z-5\n; lift first\n\nG53 G0 X0 Y-10\n(done)'

  it('sends only the commands — blank lines and whole-line comments are left out', async () => {
    const { macroLines } = await import('./machineStore')
    expect(macroLines(park)).toEqual(['G53 G0 Z-5', 'G53 G0 X0 Y-10'])
  })

  it('sends its lines in order', async () => {
    await connect()
    store().addMacro({ name: 'Park', gcode: park })
    await store().runMacro(store().macros[0].id)
    expect(sent()).toEqual(['G53 G0 Z-5', 'G53 G0 X0 Y-10'])
    expect(store().macroRunning).toBeNull()
  })

  it('stops at STOP: the lines after it are never sent', async () => {
    await connect()
    store().addMacro({ name: 'Three moves', gcode: 'G0 X1\nG0 X2\nG0 X3' })
    // The controller takes the first line; the user presses STOP while it does.
    g.__respond = (req) => {
      if (req.query?.cmd === 'G0 X1') store().stopMotion()
      return controller(req)
    }
    await store().runMacro(store().macros[0].id)
    expect(sent()).toEqual(['G0 X1', '!'])
  })

  it('will not run while a job runs, or while another macro is still sending', async () => {
    await connect()
    store().addMacro({ name: 'A', gcode: 'G0 X1' })
    const id = store().macros[0].id
    report('<Run|MPos:0.000,0.000,0.000|FS:500,0|SD:10.00,/a.nc>')
    await store().runMacro(id)
    expect(sent()).toEqual([])
    report('<Idle|MPos:0.000,0.000,0.000|FS:0,0>')
    useMachineStore.setState({ macroRunning: 'other' })
    await store().runMacro(id)
    expect(sent()).toEqual([])
  })

  it('edits and deletes by id', () => {
    store().addMacro({ name: 'A', gcode: 'G0 X1' })
    const id = store().macros[0].id
    store().updateMacro(id, { name: 'B' })
    expect(store().macros[0]).toMatchObject({ id, name: 'B', gcode: 'G0 X1' })
    store().deleteMacro(id)
    expect(store().macros).toEqual([])
  })
})

describe('probing Z with a touch plate', () => {
  // The fake controller's side of a probe cycle: a G38.2 is answered with the PRB line a
  // touch gives (machine Z, the TRIGGER point), and the back-off jog with the machine at rest
  // 2 mm above where it actually STOPPED — 0.03 mm past the trigger, as a real axis
  // decelerates (an MPCNC Z at 50 mm/s² and 100 mm/min). Without the overshoot the test
  // passed while the first real machine hung waiting for an exact height.
  const line = (l: string) => link().handlers.onWsBinary!(new TextEncoder().encode(`${l}\n`).buffer as ArrayBuffer)
  function plateAt(machineZ: number, opts: { miss?: boolean; noPin?: boolean } = {}) {
    let touches = 0
    g.__respond = (req) => {
      const c = req.query?.cmd ?? ''
      if (c.includes('G38.2')) {
        touches++
        if (opts.noPin) line('[MSG:ERR: Probe pin is not configured]')
        else if (opts.miss) { line('ALARM:5'); line('[PRB:0.000,0.000,0.000:0]') }
        else line(`[PRB:0.000,0.000,${(machineZ - (touches - 1) * 0.005).toFixed(3)}:1]`)
      } else if (c.startsWith('$J=G91 G21 Z2 ')) {
        report(`<Jog|MPos:0.000,0.000,${(machineZ - 0.03 + 1).toFixed(3)}|FS:100,0>`)
        report(`<Idle|MPos:0.000,0.000,${(machineZ - 0.03 + 2).toFixed(3)}|FS:0,0>`)
      }
      return controller(req)
    }
  }

  it('touches fast, backs off, touches slowly, sets Z0 on the stock top from the slow touch, lifts, and marks Z zeroed', async () => {
    await connect()
    plateAt(-10)
    await store().probeZ()
    expect(sent()).toEqual([
      'G90 G21 G38.2 Z-25 F100',          // 25 mm down from work Z 0, fast
      '$J=G91 G21 Z2 F100',               // off the plate
      'G90 G21 G38.2 Z-12.03 F25',        // from where it really came to rest (−8.03), 4 mm, slowly
      'G10 L2 P0 Z-20.005',               // the slow touch, less the 10 mm plate
      '$J=G91 G21 Z5 F100',               // clear of the plate
    ])
    expect(store().zeroed.z).toBe(true)
    expect(store().probeError).toBeNull()
    expect(store().probing).toBe(false)
  })

  it('with Z already zeroed, tells the Z bar where the tool started in work Z, so it can be drawn from the start', async () => {
    await connect('0.000,0.000,0.000', '0.000,0.000,-30.000')     // work Z 30 above the old zero
    store().zero(['z']); await flush(); sent()
    useMachineStore.setState({ zeroed: { x: false, y: false, z: true } })
    report('<Idle|MPos:0.000,0.000,0.000|FS:0,0|WCO:0.000,0.000,-30.000>')
    plateAt(-10)
    const p = store().probeZ()
    expect(store().probeView).toMatchObject({ startZ: 0, startWorkZ: 30, contactZ: null })
    await p
  })

  it('with a bottom-of-stock origin, puts Z0 on the table the plate lies on — not a stock thickness lower', async () => {
    // The plate sits on the surface Z0 is measured from: here the table, flush with the
    // stock's bottom. So Z0 is the plate's underside either way.
    workpiece.setState({ zOrigin: 'bottom', thicknessMM: 19 })
    await connect()
    plateAt(-10)
    await store().probeZ()
    expect(sent()).toContain('G10 L2 P0 Z-20.005')
  })

  it('on a rotary bar, puts Z0 on the centreline half the bar below its top, or on the top when that is Z0', async () => {
    const { DEFAULT_ROTARY } = await import('../cam/rotary')
    const flat = { widthMM: 300, heightMM: 200, thicknessMM: 18, origin: 'bottom-left', zOrigin: 'top' } as const
    await connect()
    const probed = async (over: object) => {
      workpiece.getState().setRotary({ ...DEFAULT_ROTARY, sizeMM: 50, ...over, flat })
      report('<Idle|MPos:0.000,0.000,0.000|FS:0,0>'); plateAt(-10); sent()
      await store().probeZ()
      return sent().find((c) => c.startsWith('G10'))
    }
    // The touch at -10.005, less the 10 mm plate, less 25 mm of bar: a square bar's FACE, not its corner.
    expect(await probed({ zZero: 'centre' })).toBe('G10 L2 P0 Z-45.005')
    expect(await probed({ zZero: 'centre', shape: 'square' })).toBe('G10 L2 P0 Z-45.005')
    expect(await probed({ zZero: 'surface' })).toBe('G10 L2 P0 Z-20.005')
  })

  it('gives the Z bar the start, the search and the slow touch, in machine Z, until the lift off the plate ends', async () => {
    await connect()
    plateAt(-10)
    await store().probeZ()
    expect(store().probeView).toEqual({ startZ: 0, startWorkZ: null, searchMM: 25, contactZ: -10.005 })
    report('<Jog|MPos:0.000,0.000,-7.000|FS:100,0>')
    expect(store().probeView).not.toBeNull()
    report('<Idle|MPos:0.000,0.000,-5.005|FS:0,0>')
    expect(store().probeView).toBeNull()
  })

  it('reports a miss in plain words, sets nothing, and keeps the X and Y zeros — a probe alarm loses no steps', async () => {
    await connect()
    store().zero(['x', 'y']); await flush(); sent()
    plateAt(-10, { miss: true })
    const p = store().probeZ()
    report('<Alarm|MPos:0.000,0.000,-25.000|FS:0,0>')
    await p
    expect(store().probeError).toMatch(/never touched in 25 mm/)
    expect(store().probeView).toBeNull()
    expect(sent().some((c) => c.startsWith('G10'))).toBe(false)
    expect(store().zeroed).toEqual({ x: true, y: true, z: false })
  })

  it('will not start while the probe already reads touching', async () => {
    await connect()
    report('<Idle|MPos:0.000,0.000,0.000|FS:0,0|Pn:P>')
    await store().probeZ()
    expect(sent()).toEqual([])
    expect(store().probeError).toMatch(/already reads touching/)
  })

  it('stops at STOP, partway, without setting Z', async () => {
    await connect()
    g.__respond = (req) => {
      if (req.query?.cmd?.includes('G38.2')) store().stopMotion()
      return controller(req)
    }
    await store().probeZ()
    expect(store().probeError).toMatch(/Probing stopped/)
    expect(sent()).toEqual(['G90 G21 G38.2 Z-25 F100', '!'])
    expect(store().zeroed.z).toBe(false)
  })

  it('says so at once when the controller has no probe input set up', async () => {
    await connect()
    plateAt(-10, { noPin: true })
    await store().probeZ()
    expect(store().probeError).toMatch(/no probe input set up/)
  })
})

describe("a rotary's A axis", () => {
  const FOUR = '0.000,0.000,0.000,12.500'
  const FLAT = { widthMM: 300, heightMM: 200, thicknessMM: 18, origin: 'bottom-left', zOrigin: 'top' } as const
  const bar = async (shape: 'round' | 'square') => {
    const { DEFAULT_ROTARY } = await import('../cam/rotary')
    workpiece.getState().setRotary({ ...DEFAULT_ROTARY, shape, flat: { ...FLAT } })
  }
  const load = (turnsA: boolean) => useMachineStore.setState({ job: { dir: '/', name: 'a.nc', preview: { turnsA } } as never, sdBusy: null })

  it('is there only when the controller reports a fourth axis', async () => {
    const { hasRotaryAxis } = await import('./machineStore')
    await connect()
    expect(hasRotaryAxis(store().position)).toBe(false)
    report(`<Idle|MPos:${FOUR}|FS:0,0|WCO:0,0,0,10.000>`)
    expect(hasRotaryAxis(store().position)).toBe(true)
    expect(store().position.wpos[3]).toBeCloseTo(2.5)
  })
  it('is zeroed by itself, leaving X, Y and Z as they were', async () => {
    await connect(FOUR, '0,0,0,0')
    store().zero(['a'])
    await flush()
    expect(sent()).toEqual(['G10 L20 P0 A0'])
    expect(store().zeroed).toEqual({ x: false, y: false, z: false, a: true })
  })
  it('loses its zero to an Alarm and to the motors being released, even as the only one zeroed', async () => {
    await connect(FOUR, '0,0,0,0')
    store().zero(['a']); await flush()
    report(`<Alarm|MPos:${FOUR}|FS:0,0>`)
    expect(store().zeroed.a).toBeFalsy()
    report(`<Idle|MPos:${FOUR}|FS:0,0>`)
    store().zero(['a']); store().setMotors(false); await flush()
    expect(store().zeroed.a).toBeFalsy()
  })
  it('is jogged in degrees, at its own rate', async () => {
    workpiece.setState({ maxRateADegMin: 1800 })
    await connect(FOUR, '0,0,0,0')
    store().jog({ a: -90 }); await flush()
    expect(sent()).toEqual(['$J=G91 G21 A-90 F1800'])
  })
  describe('spinning', () => {
    const at = (state: string, a: number) => report(`<${state}|MPos:0,0,0,${a}|FS:0,0>`)
    const CANCEL = '\x85'
    beforeEach(async () => {
      workpiece.setState({ maxRateADegMin: 3600 })
      await connect('0,0,0,0', '0,0,0,0')
      store().setSpinRpm(5)
    })
    const spinning = async (dir: 1 | -1 = 1) => { store().startSpin(dir); await flush(); at('Jog', 1); sent() }

    it('is a long jog at the speed asked for, even over the profile\'s max rate: the controller has its own', async () => {
      store().startSpin(-1); await flush()
      expect(sent()).toEqual(['$J=G91 G21 A-18000 F1800'])
      at('Jog', -1); store().stopMotion(); at('Idle', -2)
      store().setSpinRpm(50); store().startSpin(1); await flush()
      expect(sent()).toEqual(['!', '$J=G91 G21 A36000 F18000'])
    })
    it('goes on past one jog: the next is queued once half of it is left, and only one', async () => {
      await spinning()
      at('Jog', 8000); await vi.advanceTimersByTimeAsync(10000)
      expect(sent()).toEqual([])
      at('Jog', 9100); await vi.advanceTimersByTimeAsync(30000)
      expect(sent()).toEqual(['$J=G91 G21 A18000 F1800'])
    })
    it('queues ten minutes at the speed the controller really turns, not the one asked for', async () => {
      store().setSpinRpm(60); store().startSpin(1); await flush(); sent()
      report('<Jog|MPos:0,0,0,20000|FS:7200,0>'); await vi.advanceTimersByTimeAsync(10000)
      expect(sent()).toEqual(['$J=G91 G21 A72000 F21600'])
    })
    it('changes speed or direction by stopping first, and starts again only once stopped', async () => {
      await spinning()
      store().setSpinRpm(8); store().startSpin(-1); await flush()
      expect(sent()).toEqual([CANCEL])
      at('Jog', 5); await flush()
      expect(sent()).toEqual([])
      at('Idle', 6); await flush()
      expect(sent()).toEqual(['$J=G91 G21 A-28800 F2880'])
    })
    it('stays stopped when STOP is pressed in the middle of a change of speed', async () => {
      await spinning()
      store().setSpinRpm(8); store().stopMotion(); at('Idle', 6); await vi.advanceTimersByTimeAsync(60000)
      expect(sent().filter((c) => c.startsWith('$J'))).toEqual([])
      expect(store().spin).toBeNull()
    })
    it('holds back every other jog, which would only queue behind it', async () => {
      await spinning()
      store().jog({ x: 10 }); await flush()
      expect(sent()).toEqual([])
      store().jogCancel(); at('Idle', 6); store().jog({ x: 10 }); await flush()
      expect(sent()).toEqual([CANCEL, '$J=G91 G21 X10 F1000'])
    })
    it('is over when the machine stops for any reason, or never started', async () => {
      await spinning(); at('Alarm', 5)
      expect(store().spin).toBeNull()
      at('Idle', 5); store().startSpin(1); await vi.advanceTimersByTimeAsync(4000)
      expect(store().spin).toBeNull()
    })
    it('is stopped before a Disconnect closes the link', async () => {
      await spinning()
      const l = link()
      store().disconnect(); await flush()
      expect(sent()).toEqual([CANCEL])
      expect(l.closed).toBe(true); expect(store().link).toBe('disconnected')
    })
    it('needs an A axis and an idle machine', async () => {
      at('Run', 0); store().startSpin(1); await flush()
      expect(sent()).toEqual([]); expect(store().spin).toBeNull()
    })
  })
  it('drops the whole turns a stopped job left, keeping the angle, and sends nothing when there are none', async () => {
    await connect('0,0,0,5072.250', '0,0,0,0')
    store().dropTurns(); await flush()
    expect(sent()).toEqual(['G10 L20 P0 A32.25'])
    report('<Idle|MPos:0,0,0,5072.250|FS:0,0|WCO:0,0,0,5040.000>')
    store().dropTurns(); await flush()
    expect(sent()).toEqual([])
  })
  it('holds back a job that turns a SQUARE bar until it is zeroed, and no other', async () => {
    await connect(FOUR, '0,0,0,0'); await zeroAll()
    const runs = async () => { store().runJob(); await flush(); return sent().some((c) => /SD\/Run/i.test(c)) }
    await bar('square'); load(true)
    expect(await runs()).toBe(false)
    store().zero(['a']); await flush(); sent()
    expect(await runs()).toBe(true)
    useMachineStore.setState({ zeroed: { x: true, y: true, z: true } })
    load(false)
    expect(await runs()).toBe(true)
    await bar('round'); load(true)
    expect(await runs()).toBe(true)
  })
})
