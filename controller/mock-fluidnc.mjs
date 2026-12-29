// A stand-in FluidNC controller, for exercising the machine-control relay without
// the machine:  node controller/mock-fluidnc.mjs   then connect the app to localhost:8080
//
// Speaks just enough of the WebUI 3 protocol to drive the relay end to end:
//   http://localhost:8080/freazykam      the relay, served as FluidNC serves it — see FLASH below
//   GET /<a file on flash>               sent as a DOWNLOAD (Content-Disposition: attachment)
//   GET /<anything else>                 the flash's 404.htm, inline: that is where the relay lives
// `$Mock/Drop` (from the console) cuts the WebSockets uncleanly, for testing reconnect.
// MOCK_RELAY=0 starts with no 404.htm on the flash, to see FreazyKam's "set up the relay" path.
//   GET /command?cmd=[ESP800]json=yes    JSON naming the WebSocket port (8082, synchronous)
//   GET /command?cmd=…&PAGEID=<id>       output goes to THAT session's socket, as binary frames
//   ws://localhost:8082/  (webui-v3)     sends CURRENTID:<id>, and ACTIVEID:<id> to the others
// The "machine": G0/G1/$J moves (G90/G91) animated at the feed, G10 L20 work zero, $H,
// feed hold (!, Hold:1 then Hold:0) / resume (~) / reset (0x18 — an alarm unless at Hold:0), `?` and $Report/Interval status reports.
// An in-memory SD card: GET /upload?action=list|delete, multipart POST /upload,
// Homing: $H (Z, then X, then Y) and $HX/$HY/$HZ, in state Home. X and Y seek to
// machine 0. Z has a switch at the TOP of its travel, as a real machine does, starting
// MOCK_Z_TOP mm (default 30) above the power-up position: Z can never be driven above
// it, homing Z always goes UP to it, and reaching it sets machine Z to its max —
// MOCK_Z_MPOS (default MOCK_Z_TOP), as FluidNC's homing/mpos_mm does — never to 0,
// so a Z zero set below it leaves room to lift above work Z0.
// Overrides: feed 0x90–0x94, rapid 0x95–0x97, spindle 0x99–0x9D, reported as Ov:;
// they rescale a move in progress, and jogs ignore them (as Grbl's do).
// MOCK_HOMING=0 plays a machine with no switches: every $H is refused with error:5.
// GET /sd/<file>, and $SD/Run=<file> playing it line by line with SD:<pct>,<file>
// in the status reports. M0 holds until ~, and (MSG, …) / (PRINT, …) comments are sent as
// [MSG:INFO: …]. G2/G3 arcs (I/J centre form, XY plane, helical Z) are run
// as short chords, as FluidNC's own arc planner does; R-form arcs run straight.
// Probing: a touch plate whose top is at machine Z MOCK_PLATE_Z (default 10 below the
// power-up height). G38.2 / G38.3 move toward it at the feed and stop on contact with
// `[PRB:x,y,z:1]` (machine coordinates, as Grbl reports them); a G38.2 that never touches
// gives ALARM:5 then `[PRB:…:0]`, and one that starts touching ALARM:4 (the order and the
// stale PRB position are FluidNC's own — MotionControl.cpp mc_probe_cycle). The status report
// carries `Pn:P` while the probe is touching. `$Mock/Touch=1` (or 0) holds the probe
// input on by hand — the bit touched to the plate, to check the wiring.
// MOCK_A=1 gives it a rotary A axis: a fourth number in every report, moved, jogged and zeroed
// like the others, a degree planned as a millimetre.
// No dependencies — the WebSocket server is hand-rolled (server frames are unmasked).

import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HTTP_PORT = Number(process.env.HTTP_PORT ?? 8080)
const WS_PORT = HTTP_PORT + 2
const HOMING = process.env.MOCK_HOMING !== '0'
const AXES = process.env.MOCK_A === '1' ? ['X', 'Y', 'Z', 'A'] : ['X', 'Y', 'Z']
const HOMING_SEEK_MM_MIN = 1500
const Z_TOP_START = Number(process.env.MOCK_Z_TOP ?? 30)
const Z_HOME_MPOS = Number(process.env.MOCK_Z_MPOS ?? Z_TOP_START)
const PLATE_Z = Number(process.env.MOCK_PLATE_Z ?? -10)   // machine Z of the touch plate's top
const RELAY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'relay.html')

// ─── the machine ────────────────────────────────────────────────────────────
const m = {
  state: 'Idle', mpos: AXES.map(() => 0), wco: AXES.map(() => 0), feed: 0,
  move: null,          // { from, to, t0, ms, state }
  held: null,          // remaining ms of a held move
  jogQueue: [],        // jogs sent while one runs: FluidNC plans them in order, back to back
  homeQueue: [],       // the axes of a homing cycle still to seek, one move each
  zTop: Z_TOP_START,   // machine Z of the top-of-travel switch; Z_HOME_MPOS once Z has homed
  ov: [100, 100, 100], ovDirty: true,
  holdAt: 0,           // when the feed hold began (see holdSub)   // feed, rapid, spindle override %
  spindleRpm: 0,       // programmed S while M3/M4 is on
  absolute: true, wcoDirty: true, reports: 0,
  job: null,           // { name, lines, i, motion, feed, inch } while an SD file runs
  touchByHand: false,  // $Mock/Touch=1: the probe input held on, as when testing the clip
}

// The probe input: on while the bit RESTS ON the plate's top, or by hand. Not anywhere below
// it: the mock's plate never goes away and a jog passes through it, so "below the plate" is
// where a real bit goes once the plate has been taken off after probing — down to the stock
// top Z0 is now on. Counting that as touching left the probe stuck on for good after a probe.
// A probe stops a little PAST the plate's top (see PROBE_ACCEL below), pressing on it — still
// touching. Further below than that, the plate has been taken away.
const PLATE_TOUCH_MM = 0.02
const PLATE_PRESS_MM = 0.5
// Nor while a job runs, which cuts straight through that height: the plate is off by then.
const probeTouching = () => m.touchByHand || (!m.job && m.mpos[2] <= PLATE_Z + PLATE_TOUCH_MM && m.mpos[2] >= PLATE_Z - PLATE_PRESS_MM)
// A real axis cannot stop dead at the trigger: it decelerates past it, v²/2a, and the PRB line
// reports the TRIGGER, not where it stopped. An MPCNC Z (acceleration 50 mm/s²) at 100 mm/min
// overshoots 0.03 mm — enough that waiting to come to rest at exactly trigger + back-off never
// ended, on the first real machine. The mock overshoots the same way.
const PROBE_ACCEL = Number(process.env.MOCK_Z_ACCEL ?? 50)   // mm/s²

// ─── the SD card ────────────────────────────────────────────────────────────
// Full path → contents. Directories are the folders that hold something, plus
// any made empty; one sample job on the card to start with.
function sampleJob() {
  const L = ['(sample: 80 x 60 frame and a 25 mm circle, 1 mm deep)', 'G21 G90', 'G0 Z5', 'G0 X0 Y0', 'G1 Z-1 F300',
    'G1 X80 F1200', 'G1 Y60', 'G1 X0', 'G1 Y0', 'G0 Z5', 'G0 X65 Y30', 'G1 Z-1 F300', 'G1 F1200']
  for (let i = 1; i <= 72; i++) {
    const a = (i / 72) * 2 * Math.PI
    L.push(`G1 X${(40 + 25 * Math.cos(a)).toFixed(3)} Y${(30 + 25 * Math.sin(a)).toFixed(3)}`)
  }
  L.push('G0 Z5', 'G0 X0 Y0', 'M30')
  return Buffer.from(L.join('\n') + '\n')
}
const sd = { files: new Map([['/sample.nc', sampleJob()], ['/jobs/readme.txt', Buffer.from('(empty)\n')]]) }

const sdParent = (p) => p.slice(0, p.lastIndexOf('/')) || '/'
const fmtBytes = (n) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(2)} KB` : `${(n / 1048576).toFixed(2)} MB`

function sdListing(dir) {
  const files = []
  const dirs = new Set()
  for (const [full, buf] of sd.files) {
    if (sdParent(full) === dir) files.push({ name: full.slice(full.lastIndexOf('/') + 1), shortname: '', size: fmtBytes(buf.length), datetime: '' })
    else if (full.startsWith(dir === '/' ? '/' : `${dir}/`)) dirs.add(full.slice(dir.length + (dir === '/' ? 0 : 1)).split('/')[0])
  }
  for (const d of dirs) files.push({ name: d, shortname: d, size: '-1', datetime: '' })
  const used = [...sd.files.values()].reduce((a, b) => a + b.length, 0)
  return JSON.stringify({ files, path: dir, total: '7.40 GB', used: fmtBytes(used), occupation: '1', mode: 'direct', status: 'Ok' })
}

// Just enough multipart/form-data: every part's name, filename and bytes.
function multipart(body, contentType) {
  const b = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType ?? '')
  if (!b) return []
  const sep = Buffer.from(`--${b[1] ?? b[2]}`)
  const parts = []
  let at = body.indexOf(sep)
  while (at >= 0) {
    const next = body.indexOf(sep, at + sep.length)
    if (next < 0) break
    const chunk = body.subarray(at + sep.length + 2, next - 2)   // skip CRLF after the boundary and before the next
    const h = chunk.indexOf('\r\n\r\n')
    const head = chunk.subarray(0, h).toString()
    parts.push({
      name: /name="([^"]*)"/.exec(head)?.[1],
      filename: /filename="([^"]*)"/.exec(head)?.[1],
      data: chunk.subarray(h + 4),
    })
    at = next
  }
  return parts
}

function sdHttp(req, res, url) {
  const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'Content-Type': type }); res.end(body) }
  if (url.pathname.startsWith('/sd/')) {
    const f = sd.files.get(decodeURIComponent(url.pathname.slice(3)))
    return f ? send(200, f, 'text/plain') : send(404, 'not found', 'text/plain')
  }
  const dir = url.searchParams.get('path') || '/'
  if (req.method === 'POST') {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const parts = multipart(Buffer.concat(chunks), req.headers['content-type'])
      for (const p of parts) {
        if (p.name !== 'myfiles' || !p.filename) continue
        const full = p.filename.startsWith('/') ? p.filename : `/${p.filename}`
        // The controller checks the upload arrived whole against the "<path>S" field.
        const size = parts.find((q) => q.name === `${full}S`)?.data.toString()
        if (size !== undefined && Number(size) !== p.data.length) return send(500, JSON.stringify({ status: `size mismatch for ${full}` }))
        sd.files.set(full, Buffer.from(p.data))
        console.log(`SD upload ${full} (${p.data.length} bytes)`)
      }
      const d = parts.find((q) => q.name === 'path')?.data.toString() || '/'
      send(200, sdListing(d))
    })
    return
  }
  const action = url.searchParams.get('action')
  if (action === 'delete') {
    const full = `${dir === '/' ? '' : dir}/${url.searchParams.get('filename')}`
    if (!sd.files.delete(full)) return send(500, JSON.stringify({ status: `no such file ${full}` }))
    console.log(`SD delete ${full}`)
  }
  send(200, sdListing(dir))
}

// Advance the machine to now. A move that ends mid-interval hands its leftover time
// to the next one (a queued jog or the next line of a job), so short moves run at
// their real speed rather than one per call.
function tick() {
  const now = Date.now()
  for (let guard = 0; guard < 100000; guard++) {
    if (m.state === 'Hold') return
    let t0 = now
    if (m.move) {
      const k = Math.min(1, (now - m.move.t0) / m.move.ms)
      m.mpos = m.move.from.map((v, i) => v + (m.move.to[i] - v) * k)
      // Nothing gets past the top of Z travel: the carriage stalls against it.
      m.mpos[2] = Math.min(m.mpos[2], m.zTop)
      if (k < 1) return
      t0 = m.move.t0 + m.move.ms
      if (m.move.probe) {
        // The probing move has ended: on the plate, or at its target without a touch. As
        // FluidNC's mc_probe_cycle does it: on a G38.2 miss the alarm goes out FIRST, then
        // the PRB line — which repeats the LAST successful probe's position, not this one.
        const touched = m.move.probe.contact
        if (touched) m.lastProbe = [...m.move.probe.trigger]
        const at = (m.lastProbe ?? [0, 0, 0]).map((v) => v.toFixed(3)).join(',')
        if (!touched && m.move.probe.alarmIfMissed) {
          m.move = null; m.feed = 0; m.state = 'Alarm'
          broadcast(['ALARM:5', `[PRB:${at}:0]`])
          console.log('probe: no contact → ALARM:5')
          return
        }
        broadcast([`[PRB:${at}:${touched ? 1 : 0}]`])
        console.log(touched ? `probe: contact at machine Z ${m.mpos[2].toFixed(3)}` : 'probe: no contact')
      }
      if (m.move.homeZ) {
        // On the switch: this height is machine Z max from now on. The work offset is
        // kept as numbers, as FluidNC keeps G54, so a Z zero set before homing moves
        // unless the max matches where the switch already was (the default).
        m.mpos[2] = Z_HOME_MPOS; m.zTop = Z_HOME_MPOS
      }
      m.move = null; m.feed = 0; m.state = m.job ? 'Run' : 'Idle'
    }
    if (m.homeQueue.length) { startMove(m.homeQueue.shift(), false, false, t0); m.state = 'Home'; continue }
    if (m.jogQueue.length) { startMove(m.jogQueue.shift(), false, true, t0); continue }
    if (!m.job) return
    if (m.job.chords.length) { startMove(m.job.chords.shift(), false, false, t0); continue }
    if (m.job.i >= m.job.lines.length) {
      console.log(`SD job ${m.job.name} finished`)
      m.job = null; m.state = 'Idle'; return
    }
    jobLine(m.job.lines[m.job.i++], t0)
  }
}

// One line of an SD job. Modal motion (G0–G3) and feed carry from line to line.
function jobLine(raw, t0) {
  const j = m.job
  // (MSG, …) is for the operator and (PRINT, …) is progress: sent when the line is read, before
  // an M0 on it holds (FluidNC's gcode_comment_msg).
  for (const [, kind, text] of raw.matchAll(/\((MSG|PRINT),\s*(.*?)\)/gi)) broadcast([`[MSG:INFO: ${kind.toUpperCase()}, ${text}]`])
  const line = raw.replace(/\(.*?\)/g, '').replace(/;.*$/, '').trim()
  if (!line) return
  const w = words(line)
  if (w.G20) j.inch = true
  if (w.G21) j.inch = false
  if (w.G90) m.absolute = true
  if (w.G91) m.absolute = false
  for (const g of [0, 1, 2, 3]) if (w[`G${g}`]) j.motion = g
  const k = j.inch ? 25.4 : 1
  if (w.F !== undefined) j.feed = w.F * k
  if (w.M === 3 || w.M === 4) m.spindleRpm = w.S ?? m.spindleRpm
  else if (w.S !== undefined && m.spindleRpm) m.spindleRpm = w.S
  if (w.M === 5 || w.M === 30 || w.M === 2) m.spindleRpm = 0
  // A program pause, as at a tool change: held until `~`.
  if (w.M === 0) { m.state = 'Hold'; m.holdAt = Date.now(); m.held = 0; console.log(`M0: holding at line ${j.i}`); return }
  if (w.G10) { execute(line); return }
  if (!AXES.some((a) => a in w)) return
  const mv = { F: j.feed }
  for (const a of AXES) if (w[a] !== undefined) mv[a] = w[a] * (a === 'A' ? 1 : k)
  if (!m.absolute) mv.G91 = true
  if ((j.motion === 2 || j.motion === 3) && (w.I !== undefined || w.J !== undefined)) {
    j.chords = arcChords(mv, (w.I ?? 0) * k, (w.J ?? 0) * k, j.motion === 2, j.feed)
    return
  }
  startMove(mv, j.motion === 0, false, t0)
}

// An I/J arc from the current position, as absolute WORK-coordinate chords of at
// most 0.5 mm. End = start means a full circle.
function arcChords(mv, I, J, cw, feed) {
  const cur = m.mpos.map((v, i) => v - m.wco[i])
  const end = ['X', 'Y', 'Z'].map((a, i) => mv[a] === undefined ? cur[i] : mv.G91 ? cur[i] + mv[a] : mv[a])
  const cx = cur[0] + I, cy = cur[1] + J
  const r = Math.hypot(I, J)
  const a0 = Math.atan2(cur[1] - cy, cur[0] - cx)
  let sweep = Math.atan2(end[1] - cy, end[0] - cx) - a0
  if (cw) { if (sweep >= -1e-9) sweep -= 2 * Math.PI } else if (sweep <= 1e-9) sweep += 2 * Math.PI
  const n = Math.max(4, Math.ceil((Math.abs(sweep) * r) / 0.5))
  const out = []
  for (let i = 1; i <= n; i++) {
    const t = i / n, a = a0 + sweep * t
    out.push(i === n
      ? { G90: true, X: end[0], Y: end[1], Z: end[2], F: feed }
      : { G90: true, X: cx + r * Math.cos(a), Y: cy + r * Math.sin(a), Z: cur[2] + (end[2] - cur[2]) * t, F: feed })
  }
  return out
}

function startMove(words, rapid, jog, t0 = Date.now()) {
  const target = [...m.mpos]
  const rel = jog || words.G90 ? !words.G90 : !m.absolute || words.G91
  AXES.forEach((a, i) => {
    if (words[a] === undefined) return
    if (words.G53) { target[i] = words[a]; return }   // machine coordinates
    target[i] = rel ? m.mpos[i] + words[a] : words[a] + m.wco[i]
  })
  const dist = Math.hypot(...target.map((v, i) => v - m.mpos[i]))
  const feed = rapid ? 3000 : (words.F ?? 1000)
  const kind = jog ? 'jog' : rapid ? 'rapid' : 'feed'
  m.move = { from: [...m.mpos], to: target, t0, ms: Math.max(1, (dist / (feed * ovFactor(kind))) * 60000), kind, homeZ: !!words.homeZ }
  m.feed = feed
  m.state = jog ? 'Jog' : 'Run'
}

// A feed hold decelerates before it stops: Hold:1 for a moment, then Hold:0. Only a
// reset at Hold:0 cancels without an alarm (the axes are no longer moving).
const HOLD_DECEL_MS = 400
const holdSub = () => (Date.now() - m.holdAt < HOLD_DECEL_MS ? 1 : 0)

function ovFactor(kind) {
  return kind === 'feed' ? m.ov[0] / 100 : kind === 'rapid' ? m.ov[1] / 100 : 1
}

// An override changed: the rest of the move in progress runs at the new speed.
function setOverride(i, pct) {
  tick()
  const before = m.move ? ovFactor(m.move.kind) : 1
  m.ov[i] = pct
  m.ovDirty = true
  if (!m.move) return
  const scale = before / ovFactor(m.move.kind)
  if (m.state === 'Hold') { m.held *= scale; return }
  const left = m.move.ms - (Date.now() - m.move.t0)
  m.move = { ...m.move, from: [...m.mpos], t0: Date.now(), ms: Math.max(1, left * scale) }
}

const clampOv = (v) => Math.max(10, Math.min(200, v))
const OV_BYTES = {
  '\x90': () => setOverride(0, 100), '\x91': () => setOverride(0, clampOv(m.ov[0] + 10)),
  '\x92': () => setOverride(0, clampOv(m.ov[0] - 10)), '\x93': () => setOverride(0, clampOv(m.ov[0] + 1)),
  '\x94': () => setOverride(0, clampOv(m.ov[0] - 1)),
  '\x95': () => setOverride(1, 100), '\x96': () => setOverride(1, 50), '\x97': () => setOverride(1, 25),
  '\x99': () => setOverride(2, 100), '\x9a': () => setOverride(2, clampOv(m.ov[2] + 10)),
  '\x9b': () => setOverride(2, clampOv(m.ov[2] - 10)), '\x9c': () => setOverride(2, clampOv(m.ov[2] + 1)),
  '\x9d': () => setOverride(2, clampOv(m.ov[2] - 1)),
}

function words(line) {
  const w = {}
  for (const [, l, n] of line.toUpperCase().matchAll(/([A-Z])\s*(-?[\d.]+)/g)) {
    if (l === 'G') w[`G${Number(n)}`] = true
    else w[l] = Number(n)
  }
  return w
}

function status() {
  tick()
  const f = (a) => a.map((v) => v.toFixed(3)).join(',')
  const feedNow = m.move && m.state !== 'Hold' ? m.feed * ovFactor(m.move.kind) : 0
  let s = `<${m.state}${m.state === 'Hold' ? `:${holdSub()}` : ''}|MPos:${f(m.mpos)}|FS:${Math.round(feedNow)},${Math.round((m.spindleRpm * m.ov[2]) / 100)}`
  if (m.ovDirty || m.reports % 10 === 5) { s += `|Ov:${m.ov.join(',')}`; m.ovDirty = false }
  if (m.wcoDirty || m.reports++ % 10 === 0) { s += `|WCO:${f(m.wco)}`; m.wcoDirty = false }
  if (probeTouching()) s += '|Pn:P'
  if (m.job) s += `|SD:${((100 * m.job.i) / Math.max(1, m.job.lines.length)).toFixed(2)},${m.job.name}`
  return s + '>'
}

// Returns the controller's output lines for one command.
function execute(cmd, session) {
  tick()
  if (cmd === '?') return [status()]
  if (OV_BYTES[cmd]) { OV_BYTES[cmd](); return [] }
  // Grbl 1.1: a feed hold during a jog is a jog cancel.
  if (cmd === '!' && m.state === 'Jog') { m.move = null; m.jogQueue = []; m.state = 'Idle'; m.feed = 0; return [] }
  if (cmd === '!') { if (m.state === 'Run' && (m.move || m.job)) { m.state = 'Hold'; m.holdAt = Date.now(); m.held = m.move ? m.move.ms - (Date.now() - m.move.t0) : 0 } return [] }
  if (cmd === '~') {
    if (m.state === 'Hold' && m.move) { m.move = { ...m.move, from: [...m.mpos], t0: Date.now(), ms: m.held }; m.state = 'Run' }
    else if (m.state === 'Hold') m.state = m.job ? 'Run' : 'Idle'
    return []
  }
  if (cmd === '\x85') { if (m.state === 'Jog') { m.move = null; m.jogQueue = []; m.state = 'Idle'; m.feed = 0 } return [] }
  if (cmd === '\x18') {
    // A reset while moving loses position on a real machine: it alarms.
    const stoppedHold = m.state === 'Hold' && holdSub() === 0
    const moving = !stoppedHold && (!!m.move || !!m.job || m.homeQueue.length > 0)
    if (m.job) console.log(`SD job ${m.job.name} ${stoppedHold ? 'cancelled at Hold:0' : 'stopped in motion → ALARM:3'}`)
    m.move = null; m.jogQueue = []; m.homeQueue = []; m.job = null; m.feed = 0; m.spindleRpm = 0; m.ov = [100, 100, 100]; m.ovDirty = true; m.state = moving ? 'Alarm' : 'Idle'
    return ['Grbl 3.9 [FluidNC mock (noradio) \'$\' for help]', ...(moving ? ['ALARM:3'] : [])]
  }
  if (cmd === '$X') { if (m.state === 'Alarm') m.state = 'Idle'; return ['ok'] }
  const run = /^\$SD\/Run=(.+)$/i.exec(cmd)
  if (run) {
    const name = run[1].trim()
    if (m.state !== 'Idle') return ['error:8']
    if (!sd.files.has(name)) return [`error:60 (no such file ${name})`]
    m.job = { name, lines: sd.files.get(name).toString().split(/\r?\n/), i: 0, motion: 0, feed: 1000, inch: false, chords: [] }
    m.state = 'Run'
    console.log(`SD job ${name} started`)
    return ['ok']
  }
  // Test hook: cut the WebSocket with no close frame, as a WiFi drop does — the
  // browser reports 1006, and FreazyKam should reconnect on its own.
  if (/^\$Mock\/Drop$/i.test(cmd)) {
    setTimeout(() => { for (const s of sessions.values()) s.sock.destroy() }, 100)
    console.log('dropping every WebSocket (1006 test)')
    return ['ok']
  }
  const rep = /^\$Report\/Interval=(\d+)$/i.exec(cmd)
  if (rep) {
    const ms = Number(rep[1])
    session.setInterval(ms)
    m.wcoDirty = true; m.ovDirty = true   // FluidNC sends a full report straight after
    return [ms ? `[MSG:INFO: websocket auto report interval set to ${Math.max(ms, 50)} ms]` : '[MSG:INFO: websocket auto reporting turned off]', 'ok']
  }
  const home = /^\$H([XYZ]*)$/i.exec(cmd)
  if (home) {
    if (!HOMING) return ['error:5']
    if (m.state !== 'Idle' && m.state !== 'Alarm') return ['error:8']
    const axes = home[1] ? home[1].toUpperCase().split('') : ['Z', 'X', 'Y']
    m.homeQueue = axes.map((a) => a === 'Z'
      ? { G53: true, Z: m.zTop, F: HOMING_SEEK_MM_MIN, homeZ: true }
      : { G53: true, [a]: 0, F: HOMING_SEEK_MM_MIN })
    m.state = 'Home'
    console.log(`homing ${axes.join(', ')}`)
    return ['ok']
  }
  // While a job runs or is held, M0 included, FluidNC takes no motion or G-code from anywhere
  // else: AnotherInterfaceBusy (ProcessSettings.cpp execute_line).
  if (m.job && (/^\$J=/i.test(cmd) || !/^[$[]/.test(cmd))) return ['error:120']
  if (cmd === '$G') return ['[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]', 'ok']
  if (cmd === '$I') return ['[VER:3.9 FluidNC mock:]', '[OPT:PH]', 'ok']
  if (/^\$J=/i.test(cmd)) {
    if (m.state !== 'Idle' && m.state !== 'Jog') return ['error:8']
    if (m.move) m.jogQueue.push(words(cmd.slice(3)))
    else startMove(words(cmd.slice(3)), false, true)
    return ['ok']
  }
  const touch = /^\$Mock\/Touch=([01])$/i.exec(cmd)
  if (touch) { m.touchByHand = touch[1] === '1'; console.log(`probe input held ${m.touchByHand ? 'ON' : 'off'} by hand`); return ['ok'] }
  const w = words(cmd)
  // Probing: G38.2 (alarm if no touch) and G38.3 (no alarm), toward the plate.
  if (w['G38.2'] || w['G38.3']) {
    if (m.state !== 'Idle') return ['error:8']
    if (w.F === undefined || !(w.F > 0)) return ['error:22']   // feed rate not set
    if (probeTouching()) { m.state = 'Alarm'; console.log('probe: already touching → ALARM:4'); return ['ALARM:4'] }
    if (w.G90) m.absolute = true
    if (w.G91) m.absolute = false
    startMove(w, false, false)
    const to = m.move.to
    // Contact is where the move first reaches the plate's top — from above it. A probe that
    // starts below the plate's top is past where the (removed) plate would be: no contact.
    const contact = to[2] <= PLATE_Z && m.move.from[2] >= PLATE_Z
    let trigger = null
    if (contact) {
      const from = m.move.from
      const k = (from[2] - PLATE_Z) / (from[2] - to[2] || 1)
      trigger = from.map((v, i) => v + (to[i] - v) * Math.max(0, Math.min(1, k)))
      const v = w.F / 60
      const overshoot = (v * v) / (2 * PROBE_ACCEL)
      m.move.to = [...trigger.slice(0, 2), trigger[2] - overshoot, ...trigger.slice(3)]
      m.move.ms = Math.max(1, (Math.hypot(...m.move.to.map((v2, i) => v2 - from[i])) / w.F) * 60000)
    }
    m.move.probe = { contact, alarmIfMissed: !!w['G38.2'], trigger }
    return ['ok']
  }
  if (w.G10 && w.L === 2) {
    // G10 L2 sets the work offset itself (machine coordinates), not the current position.
    AXES.forEach((a, i) => { if (w[a] !== undefined) m.wco[i] = w[a] })
    m.wcoDirty = true
    return ['ok']
  }
  if (w.G10 && w.L === 20) {
    AXES.forEach((a, i) => { if (w[a] !== undefined) m.wco[i] = m.mpos[i] - w[a] })
    m.wcoDirty = true
    return ['ok']
  }
  if (w.G90) m.absolute = true
  if (w.G91) m.absolute = false
  if ((w.G0 || w.G1) && AXES.some((a) => a in w)) {
    if (m.move) return ['error:mock busy']
    startMove(w, !!w.G0, false)
  }
  return ['ok']
}

// ─── WebSocket sessions ─────────────────────────────────────────────────────
const sessions = new Map()   // id → { sock, timer }
let nextId = 1

function frame(opcode, payload) {
  const len = payload.length
  const head = len < 126 ? Buffer.from([0x80 | opcode, len])
    : len < 65536 ? Buffer.from([0x80 | opcode, 126, len >> 8, len & 255])
      : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | opcode; b[1] = 127; b.writeBigUInt64BE(BigInt(len), 2); return b })()
  return Buffer.concat([head, payload])
}
const sendText = (sock, s) => sock.write(frame(1, Buffer.from(s)))
const sendLines = (sock, lines) => { if (lines.length) sock.write(frame(2, Buffer.from(lines.map((l) => l + '\r\n').join('')))) }
// Unprompted output — a probe's PRB line, an alarm — to every session, as the serial stream
// is shared.
function broadcast(lines) { for (const s of sessions.values()) sendLines(s.sock, lines) }

const wsServer = http.createServer((_, res) => { res.writeHead(426); res.end() })
wsServer.on('upgrade', (req, sock) => {
  const key = req.headers['sec-websocket-key']
  const protos = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((s) => s.trim())
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  sock.write([
    'HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    ...(protos.includes('webui-v3') ? ['Sec-WebSocket-Protocol: webui-v3'] : []),
    '', '',
  ].join('\r\n'))
  const id = String(nextId++)
  const session = {
    sock, timer: undefined,
    setInterval(ms) {
      clearInterval(this.timer)
      // As FluidNC's Channel::autoReport: at the interval only while moving; idle,
      // only when the report has changed (state, position, WCO, overrides).
      let last = ''
      this.timer = ms > 0 ? setInterval(() => {
        // Hold is not a motion state, and a hold SETTLING (Hold:1 → Hold:0) is not a
        // state change (FluidNC only sets suspend.holdComplete), so neither pushes a
        // report: a client sees Hold:0 only by asking with `?`.
        const moving = ['Run', 'Jog', 'Home'].includes(m.state)
        tick()
        const key = [m.state, m.mpos.map((v) => v.toFixed(3)), m.wco, m.ov, m.spindleRpm].join('|')
        if (moving || key !== last || m.wcoDirty || m.ovDirty) { last = key; sendLines(sock, [status()]) }
      }, Math.max(ms, 50)) : undefined
    },
  }
  sessions.set(id, session)
  sendText(sock, `CURRENTID:${id}`)
  for (const [other, s] of sessions) if (other !== id) sendText(s.sock, `ACTIVEID:${id}`)
  console.log(`ws session ${id} open (${protos.join(',') || 'no subprotocol'})`)

  let buf = Buffer.alloc(0)
  sock.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk])
    while (buf.length >= 2) {
      const op = buf[0] & 15
      let len = buf[1] & 127, off = 2
      if (len === 126) { len = buf.readUInt16BE(2); off = 4 } else if (len === 127) { len = Number(buf.readBigUInt64BE(2)); off = 10 }
      if (buf.length < off + 4 + len) return
      const mask = buf.subarray(off, off + 4)
      const data = Buffer.from(buf.subarray(off + 4, off + 4 + len)).map((b, i) => b ^ mask[i & 3])
      buf = buf.subarray(off + 4 + len)
      if (op === 8) { sock.end(frame(8, Buffer.alloc(0))); return }
      if (op === 9) { sock.write(frame(10, data)); continue }
      const text = data.toString()
      if (text.startsWith('PING:')) sendText(sock, 'PING:60000:60000')
      else sendLines(sock, execute(text.trim(), session))
    }
  })
  const close = () => { clearInterval(session.timer); sessions.delete(id); console.log(`ws session ${id} closed`) }
  sock.on('close', close)
  sock.on('error', close)
})

// ─── the flash (localfs), served the way FluidNC's WebUIServer.cpp does ──────
// `/` is the WebUI (index.html). Any other path that names a flash file is sent as
// a download — myStreamFile(path, download=true) — so a relay uploaded as
// relay.html could never run. A path that is NOT a flash file falls back to the
// custom not-found page, 404.htm, served inline (status 200): the relay is
// uploaded under that name. Read from disk per request, so relay edits show at once.
const FLASH = {
  '/index.html': () => '<html><body><h1>FluidNC WebUI (mock)</h1></body></html>',
  '/config.yaml': () => 'name: mock\n',
  ...(process.env.MOCK_RELAY === '0' ? {} : { '/404.htm': () => fs.readFileSync(RELAY) }),
}

function flashHttp(res, pathname) {
  if (pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(FLASH['/index.html']()); return
  }
  const file = FLASH[pathname]
  if (file) {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment' })
    res.end(file()); return
  }
  if (FLASH['/404.htm']) {
    res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(FLASH['/404.htm']()); return
  }
  res.writeHead(404, { 'Content-Type': 'text/html' }); res.end('<html><body>404 — mock FluidNC</body></html>')
}

// ─── HTTP ───────────────────────────────────────────────────────────────────
const httpServer = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`)
  if (url.pathname === '/upload' || url.pathname.startsWith('/sd/')) return sdHttp(req, res, url)
  if (url.pathname === '/command') {
    // `plain=` runs synchronously and answers in the HTTP body, as FluidNC does;
    // only [ESP420] (status, with the WiFi signal) is mocked.
    const plain = url.searchParams.get('plain')
    if (plain !== null) {
      if (/^\[ESP420\]/i.test(plain)) {
        const signal = 70 + Math.round(Math.random() * 8 - 4)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ cmd: '420', status: 'ok', data: [
          { id: 'Hostname', value: 'fluidnc-mock' }, { id: 'Current WiFi Mode', value: 'STA (00:00:00:00:00:00)' },
          { id: 'Connected to', value: 'mock-wifi' }, { id: 'Signal', value: `${signal}%` },
          { id: 'Channel', value: '6' }, { id: 'FW version', value: 'FluidNC mock 3.9' },
        ] }))
      } else {
        res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('')
      }
      return
    }
    const cmd = url.searchParams.get('cmd') ?? ''
    if (cmd.startsWith('[ESP800]')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        cmd: '800', status: 'ok',
        data: { FWVersion: 'FluidNC mock 3.9', FWTarget: 'FluidNC', WebCommunication: 'Synchronous', WebSocketPort: String(WS_PORT), HostName: 'fluidnc-mock', WiFiMode: 'STA' },
      }))
      return
    }
    const s = sessions.get(url.searchParams.get('PAGEID') ?? '')
    const out = execute(cmd, s ?? { setInterval() {} })
    if (cmd !== '?') console.log(`cmd ${JSON.stringify(cmd)} → ${out.join(' | ')}`)
    // Output goes to the session's socket; with no session, broadcast (what an
    // unidentified command gets on the real thing is not pinned down).
    for (const t of s ? [s] : sessions.values()) sendLines(t.sock, out)
    res.writeHead(200, { 'Content-Type': 'text/plain' })
    res.end('')
    return
  }
  flashHttp(res, url.pathname)
})

httpServer.listen(HTTP_PORT, () => console.log(`mock FluidNC: http://localhost:${HTTP_PORT}/freazykam (relay via 404.htm${FLASH['/404.htm'] ? '' : ' — NOT on flash'})  ws://localhost:${WS_PORT}/`))
wsServer.listen(WS_PORT)
