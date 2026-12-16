import { describe, it, expect } from 'vitest'
import { parseGcode, segTool, lineAt, lineStartsOf, formatSimTime, messagesReached, stepTime } from './gcodeParser'

const last = <T,>(a: T[]) => a[a.length - 1]

describe('parseGcode — probing', () => {
  it('does not take a probe\'s Z as a move: the tool never plunges to the limit', () => {
    const { segments } = parseGcode('G21 G90\nG0 X50 Y50 Z5\nG38.2 Z-110 F200 P0.5\nG1 Z20 F900')
    expect(segments.length).toBe(2)
    expect(Math.min(...segments.map((s) => s.z))).toBe(5)
    expect(last(segments).prevZ).toBe(5)
    expect(last(segments).z).toBe(20)
  })

  it('treats every G38 form the same', () => {
    for (const code of ['G38.2', 'G38.3', 'G38.4', 'G38.5']) {
      expect(parseGcode(`G0 X1\n${code} Z-5 F100`).segments.length, code).toBe(1)
    }
  })

  it('keeps the feed a probe line sets, which stays in force on the controller', () => {
    const { segments } = parseGcode('G38.2 Z-5 F200\nG1 X10')
    expect(last(segments).feedRateMmMin).toBe(200)
  })
})

describe('parseGcode — words whose axis values are not a destination', () => {
  const below = (segs: { z: number }[]) => segs.filter((s) => s.z < -1e-9)

  it('does not move on G53 — a machine-coordinate retract in an end block is not a plunge', () => {
    const { segments } = parseGcode('G21 G90\nG0 X10 Y10 Z5\nG53 G0 Z-5\nG0 X20')
    expect(below(segments)).toEqual([])
    expect(segments[segments.length - 1]).toMatchObject({ x: 20, y: 10, z: 5 })
  })

  it('does not move on G10, G92, G28 or G30, whatever axis words they carry', () => {
    const { segments } = parseGcode('G21 G90\nG0 X10 Y10 Z5\nG10 L20 P0 X0 Y0 Z0\nG92 X0 Y0\nG28 G91 Z0\nG90\nG30 X0 Y0 Z0\nG92.1')
    expect(segments).toHaveLength(1)
    expect(segments[0]).toMatchObject({ x: 10, y: 10, z: 5 })
  })

  it('does not run a canned cycle as the G0 it replaced, and says it is not simulated', () => {
    const { segments, warnings } = parseGcode('G21 G90\nG0 X10 Y10 Z5\nG81 X10 Y10 Z-5 R2 F100\nX20\nX30 Y5\nG80\nG0 X40 Y40 Z5')
    expect(below(segments)).toEqual([])
    expect(segments.map((s) => [s.x, s.y, s.z])).toEqual([[10, 10, 5], [40, 40, 5]])
    expect(warnings.some((w) => /canned/i.test(w))).toBe(true)
  })

  it('still moves on a plain line in the same program', () => {
    const { segments } = parseGcode('G21 G90\nG53 G0 Z-5\nG0 X10 Y10 Z5\nG1 Z-1 F300')
    expect(segments.map((s) => s.z)).toEqual([5, -1])
  })
})

describe('parseGcode — linear motion', () => {
  it('parses G0 rapids and G1 feeds with correct endpoints and duration', () => {
    const { segments, totalTimeS } = parseGcode('G21 G90\nG0 X10 Y0 Z5\nG1 X10 Y10 F100')
    expect(segments.length).toBe(2)
    expect(segments[0].rapid).toBe(true)
    const cut = segments[1]
    expect(cut.rapid).toBe(false)
    expect(cut.prevX).toBeCloseTo(10)
    expect(cut.prevY).toBeCloseTo(0)
    expect(cut.x).toBeCloseTo(10)
    expect(cut.y).toBeCloseTo(10)
    expect(cut.feedRateMmMin).toBe(100)
    // 10 mm at 100 mm/min = 6 s
    expect(cut.durationS).toBeCloseTo(6)
    expect(totalTimeS).toBeCloseTo(segments[0].durationS + 6)
  })

  it('G91 incremental mode accumulates deltas', () => {
    const { segments } = parseGcode('G90\nG0 X10\nG91\nG0 X10\nG0 Y-5')
    expect(last(segments).x).toBeCloseTo(20)
    expect(last(segments).y).toBeCloseTo(-5)
  })

  it('G20 converts inches to mm (coords and feed)', () => {
    const { segments } = parseGcode('G20\nG1 X1 Y0 F10')
    expect(last(segments).x).toBeCloseTo(25.4)
    expect(last(segments).feedRateMmMin).toBeCloseTo(254)
  })

  it('modal motion mode persists across lines without a G word', () => {
    const { segments } = parseGcode('G1 X10 F100\nX20\nY5')
    expect(segments.length).toBe(3)
    expect(segments.every((s) => !s.rapid)).toBe(true)
    expect(last(segments).x).toBeCloseTo(20)
    expect(last(segments).y).toBeCloseTo(5)
  })
})

describe('parseGcode — arcs', () => {
  it('I/J semicircle stays on the arc radius and lands on the endpoint', () => {
    // CCW semicircle from (10,0) to (-10,0) centered at origin
    const { segments } = parseGcode('G0 X10 Y0 Z0\nG3 X-10 Y0 I-10 J0 F100')
    const arc = segments.filter((s) => !s.rapid)
    expect(arc.length).toBeGreaterThan(4)
    expect(last(arc).x).toBeCloseTo(-10, 3)
    expect(last(arc).y).toBeCloseTo(0, 3)
    for (const s of arc) {
      expect(Math.hypot(s.x, s.y)).toBeCloseTo(10, 2)
    }
    // CCW: the arc passes through the top (+Y), not the bottom
    expect(Math.max(...arc.map((s) => s.y))).toBeCloseTo(10, 2)
  })

  it('R-format arc derives the center from the radius', () => {
    const { segments, warnings } = parseGcode('G0 X0 Y0 Z0\nG2 X10 Y0 R5 F100')
    const arc = segments.filter((s) => !s.rapid)
    expect(warnings).toEqual([])
    expect(last(arc).x).toBeCloseTo(10, 3)
    // every arc point is 5 mm from the implied center (5, 0)
    for (const s of arc) {
      expect(Math.hypot(s.x - 5, s.y)).toBeCloseTo(5, 2)
    }
  })

  it('interpolates Z linearly along helical arcs', () => {
    const { segments } = parseGcode('G0 X10 Y0 Z0\nG3 X-10 Y0 Z-2 I-10 J0 F100')
    const arc = segments.filter((s) => !s.rapid)
    expect(last(arc).z).toBeCloseTo(-2, 3)
    const mid = arc[Math.floor(arc.length / 2)]
    expect(mid.z).toBeLessThan(0)
    expect(mid.z).toBeGreaterThan(-2)
  })
})

describe('parseGcode — warnings instead of mis-simulation', () => {
  it('flags unsupported planes, arc modes, and cutter comp', () => {
    const { warnings } = parseGcode('G18\nG90.1\nG41\nG1 X5 F100')
    expect(warnings.some((w) => w.includes('G18/G19'))).toBe(true)
    expect(warnings.some((w) => w.includes('G90.1'))).toBe(true)
    expect(warnings.some((w) => w.includes('G41/G42'))).toBe(true)
  })

  it('flags an arc with neither I/J nor R and produces no motion for it', () => {
    const { segments, warnings } = parseGcode('G2 X10 Y0 F100')
    expect(segments.length).toBe(0)
    expect(warnings.some((w) => w.includes('without I/J or R'))).toBe(true)
  })

  it('skips an R-format full circle with a warning', () => {
    const { segments, warnings } = parseGcode('G0 X10 Y0\nG2 X10 Y0 R5 F100')
    expect(segments.filter((s) => !s.rapid).length).toBe(0)
    expect(warnings.some((w) => w.includes('coincident'))).toBe(true)
  })

  it('a CRLF program parses exactly like its LF copy — semicolon comments never become motion', () => {
    const src = ['G21 G90', 'G0 X0 Y0 Z5', 'G1 X10 F100 ; retract to Z 20', '; Y 7', '(dia 3.175mm) G1 Y2']
    const lf = parseGcode(src.join('\n') + '\n')
    const crlf = parseGcode(src.join('\r\n') + '\r\n')
    expect(crlf.segments).toEqual(lf.segments)
    expect(crlf.lines).toEqual(lf.lines)
    expect(crlf.lines.some((l) => l.includes('\r'))).toBe(false)
    expect(crlf.segments.map((s) => [s.x, s.y, s.z])).toEqual([[10, 0, 5], [10, 2, 5]])
  })

  it('never throws on junk input', () => {
    expect(() => parseGcode('hello world\nG1 X\n%%%\n(comment')).not.toThrow()
  })
})

describe('parseGcode — stay-down links run at feed', () => {
  // Cut at Z-2, then: rise to Z-1.5, move fast, drop back to Z-2 — a link, by its shape.
  const prog = (rise: string, run: string, drop: string) =>
    parseGcode(`G21 G90\nG1 X0 Y0 Z-2 F300\nG1 X10 F1000\n${rise}\n${run}\n${drop}\nG1 X40 F1000`)
  const link = (p: ReturnType<typeof parseGcode>) => p.segments.filter((s) => s.travel)

  it('recognises a small vertical rise, faster moves at that height and a drop back to the same depth', () => {
    const p = prog('G1 Z-1.5 F300', 'G1 X20 F2500\nG1 X30 Y5 F2500', 'G1 Z-2 F300')
    expect(link(p).length).toBe(4)                  // rise, two moves, drop
    expect(p.segments.find((s) => s.x === 40)!.travel).toBeUndefined()
  })

  it('leaves a tab alone — same shape, but at cutting feed, because it does cut', () => {
    expect(link(prog('G1 Z-1.5 F300', 'G1 X20 F1000', 'G1 Z-2 F300')).length).toBe(0)
  })

  it('leaves a lift of more than a millimetre alone', () => {
    expect(link(prog('G1 Z-0.5 F300', 'G1 X20 F2500', 'G1 Z-2 F300')).length).toBe(0)
  })

  it('leaves a rise that comes down somewhere else alone', () => {
    expect(link(prog('G1 Z-1.5 F300', 'G1 X20 F2500', 'G1 Z-3 F300')).length).toBe(0)
  })
})

describe('parseGcode — tool state', () => {
  it('reads tool diameter, flutes, and spindle speed into the flyweight table', () => {
    const g = parseGcode('; Tool: 1/4in end mill dia 6.35mm flutes:2\nS18000 M3\nG1 X10 F1000')
    const tool = segTool(g.segments[0], g.toolStates)
    expect(tool.toolDiameterMM).toBeCloseTo(6.35)
    expect(tool.fluteCount).toBe(2)
    expect(tool.spindleRpm).toBe(18000)
  })

  it('reads which way the flutes twist from the tool name on the dia line, upcut when it says nothing', () => {
    const helixOf = (comment: string) => {
      const g = parseGcode(`${comment}\nG1 X10 F1000`)
      return segTool(g.segments[0], g.toolStates).toolHelix ?? 'up'
    }
    expect(helixOf('; Tool: 1/4 Downcut Spiral  dia 6.35mm  flutes:2')).toBe('down')
    expect(helixOf('; Tool: 1/4 Compression  dia 6.35mm  flutes:2')).toBe('compression')
    expect(helixOf('; Tool: 1/4in end mill dia 6.35mm flutes:2')).toBe('up')
  })

  it('a later tool without a twist in its name goes back to upcut', () => {
    const g = parseGcode('; Tool: 1/8 Down Cut dia 3.175mm\nG1 X10 F1000\n; Tool: 1/4 End Mill dia 6.35mm\nG1 X20')
    expect(segTool(g.segments[0], g.toolStates).toolHelix).toBe('down')
    expect(segTool(g.segments[1], g.toolStates).toolHelix ?? 'up').toBe('up')
  })

  it('parenthesized comments do not generate motion', () => {
    const { segments } = parseGcode('(G1 X100 F500)\n; G0 X50')
    expect(segments.length).toBe(0)
  })
})

describe('parseGcode — operator messages, by FluidNC\'s own rules', () => {
  it('reads MSG anywhere in a parenthesised comment, and PRINT/DEBUG only at its start', () => {
    const { messages } = parseGcode([
      'M0 (MSG, Change to tool T2: 1/8 Downcut)',
      '(PRINT, Op 1 of 2: Pocket)',
      '(DEBUG, x is #<_x>)',
      '(a note that mentions PRINT, but is not one)',
    ].join('\n'))
    expect(messages.map((m) => [m.kind, m.text])).toEqual([
      ['msg', 'Change to tool T2: 1/8 Downcut'],
      ['print', 'Op 1 of 2: Pocket'],
      ['debug', 'x is #<_x>'],
    ])
  })

  it('ignores a semicolon comment, which the controller drops unread', () => {
    expect(parseGcode('; (MSG, not sent)\nG1 X1 F100 ; MSG, nor this').messages).toEqual([])
  })

  it('ties each message to the move it precedes, a message on a move line coming before that move', () => {
    const { messages, segments } = parseGcode([
      'G0 X1', '(PRINT, second)', 'G1 X2 F100 (MSG, on the third move)', 'G1 X3', '(PRINT, after the last)',
    ].join('\n'))
    // The MSG sits on the line of move 1 and is sent as that line starts, so it ties to
    // move 1 too — not to the move after it.
    expect(messages.map((m) => m.segIdx)).toEqual([1, 1, segments.length])
    expect(messages.map((m) => m.lineIdx)).toEqual([1, 2, 4])
  })

  it('counts a message reached from the start of its move, and one after the last move once the run is over', () => {
    const p = parseGcode('(PRINT, start)\nG1 X10 F600\n(PRINT, middle)\nG1 X20\n(PRINT, end)')
    const at = (t: number) => messagesReached(p.messages, p.segments, t, p.totalTimeS)
    expect(at(0)).toBe(1)
    expect(at(p.segments[1].startTimeS - 1e-6)).toBe(1)
    expect(at(p.segments[1].startTimeS)).toBe(2)
    expect(at(p.totalTimeS - 1e-6)).toBe(2)
    expect(at(p.totalTimeS)).toBe(3)
  })
})

describe('lineAt — the viewer reads a line without the program being split', () => {
  it('returns exactly the lines parseGcode splits a program into, LF and CRLF alike', () => {
    for (const text of ['', 'G1 X1', 'G1 X1\n', 'a\r\nb\nc\r\n', '\r\n\r\n', 'x\r', ';c\r\nG0 Z5\r']) {
      const starts = lineStartsOf(text)
      expect(Array.from(starts, (_, i) => lineAt(text, starts, i))).toEqual(parseGcode(text).lines)
    }
  })
})

describe('formatSimTime', () => {
  it('reads hh:mm:ss, hours always shown so the clock keeps one width', () => {
    expect(formatSimTime(0)).toBe('00:00:00')
    expect(formatSimTime(192.7)).toBe('00:03:12')
    expect(formatSimTime(4512)).toBe('01:15:12')
    expect(formatSimTime(36000)).toBe('10:00:00')
  })
})

describe('parseGcode — where each tool comes into use', () => {
  const T = (name: string, dia = 6) => `(Tool: ${name}  dia ${dia.toFixed(3)}mm  flutes:2)`
  const starts = (...l: string[]) => parseGcode(l.join('\n'), 5).toolStarts.map((t) => [t.name, t.segIdx])

  it('marks the first move of each tool, not of each operation', () => {
    expect(starts(T('Ball'), 'G0 X1', 'G1 X2 F100', T('Ball'), 'G1 X3', T('End Mill'), 'G0 X4', T('Ball'), 'G0 X5'))
      .toEqual([['Ball', 0], ['End Mill', 3], ['Ball', 4]])
  })

  it('tells two bits of one shape apart by name, and two of one name by diameter', () => {
    expect(starts(T('Upcut'), 'G0 X1', T('Compression'), 'G0 X2', T('Compression', 3), 'G0 X3').map(([n]) => n))
      .toEqual(['Upcut', 'Compression', 'Compression'])
  })

  it('names a taper without the tip size its comment carries', () => {
    expect(starts('(Tool: 5° Taper 1/16  tip Ø1.580mm  dia 5.822mm  flutes:2)', 'G0 X1')).toEqual([['5° Taper 1/16', 0]])
  })

  it('names a 3D profile\'s two tools, whose comments carry no Tool: label', () => {
    expect(starts('(Roughing: 6mm End Mill  dia 6.000mm  flutes:1)', 'G0 X1', '(1/4 Ball  dia 6.350mm  flutes:2)', 'G0 X2',
      T('6mm End Mill'), 'G0 X3')).toEqual([['6mm End Mill', 0], ['1/4 Ball', 1], ['6mm End Mill', 2]])
  })

  it('is not moved by a spindle speed change', () => {
    expect(starts(T('Ball'), 'S1000', 'G0 X1', 'S2000', 'G0 X2')).toEqual([['Ball', 0]])
  })

  it('leaves out a tool that never moves', () => {
    expect(starts(T('Ball'), 'G0 X1', T('Unused'), T('Ball'), 'G0 X2', T('Last'))).toEqual([['Ball', 0]])
  })

  it('reads T and M6 in a program with no tool comments, on one line or two', () => {
    expect(starts('T1 M6', 'G0 X1', 'T2', 'G0 X2', 'M6', 'G0 X3')).toEqual([['T1', 0], ['T2', 2]])
  })
})

describe('stepTime — the player\'s step buttons', () => {
  const P = [10, 20]
  it('goes on to the next tool change, then to the end', () => {
    expect([0, 10, 15, 20, 30].map((t) => stepTime(P, t, 1, 30))).toEqual([10, 20, 20, 30, 30])
  })
  it('goes back to the tool change before, then to the start', () => {
    expect([30, 20, 15, 10, 0].map((t) => stepTime(P, t, -1, 30))).toEqual([20, 10, 10, 0, 0])
  })
  it('while playing, a click just after a tool change goes to the one before it', () => {
    expect(stepTime(P, 20.5, -1, 30, 1)).toBe(10)
    expect(stepTime(P, 22, -1, 30, 1)).toBe(20)
  })
  it('with one tool, goes to the two ends', () => {
    expect([stepTime([], 15, -1, 30), stepTime([], 15, 1, 30)]).toEqual([0, 30])
  })
})
