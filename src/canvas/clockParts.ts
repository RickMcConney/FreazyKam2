import { generateGearParts } from '../shapes/gearGenerator'
import { generateEscapementParts, anchorOffset } from '../shapes/escapementGenerator'
import { generatePendulumParts } from '../shapes/pendulumGenerator'
import type { clockAssemblyFromPaths, clockMotionFromPaths, clockPendulumFromPaths } from '../shapes/clockTrain'

type Assembly = NonNullable<ReturnType<typeof clockAssemblyFromPaths>>
type Motion = ReturnType<typeof clockMotionFromPaths>
type Pendulum = ReturnType<typeof clockPendulumFromPaths>

/** One hue per arbor, so five overlapping wheels can be told apart, and a wheel keeps its colour
 *  between arranging the clock and running it. The escapement keeps the blue other previews use. */
export const ARBOR_COLORS = ['#f472b6', '#fbbf24', '#a3e635', '#34d399', '#38bdf8']

/** The motion work sits ON the great arbor and beside it, so it needs hues of its own or the hour
 *  wheel is lost inside the great wheel it is concentric with. */
export const MOTION_COLORS = { minute: '#fb923c', hour: '#c084fc' }

const outline = (parts: { key: string; d: string }[], keys?: string[]) =>
  parts.filter((p) => !keys || keys.includes(p.key)).map((p) => p.d).join(' ')

/** A wheel alone: the pinion a gear emits belongs on the NEXT arbor, so its drawn-clear copy is left out. */
const wheelOf = (p: Parameters<typeof generateGearParts>[0]) =>
  outline(generateGearParts({ ...p, cx: 0, cy: 0, emitPinion: false }))

/**
 * The outlines of an assembled clock, each with its ARBOR AT THE ORIGIN, so placing one is a plain
 * rotate-then-translate. What the arranging view and the running one both draw. No link angles come in
 * here: they change on every frame of a drag, and no outline depends on them.
 */
export function buildClockParts(assembly: Assembly, pendulum: Pendulum, motion: Motion) {
  // One generate per escapement spec: the wheel's parts and the anchor's come from the same
  // call, which was made twice per rebuild (~20 ms each).
  const escCache = new Map<object, ReturnType<typeof generateEscapementParts>>()
  const escParts = (p: Parameters<typeof generateEscapementParts>[0]) => {
    let r = escCache.get(p)
    if (!r) { r = generateEscapementParts({ ...p, cx: 0, cy: 0 }); escCache.set(p, r) }
    return r
  }
  const esc = assembly[assembly.length - 1].params
  return {
    wheels: assembly.map((a) => (a.params.type === 'gear' ? wheelOf(a.params) : outline(escParts(a.params), ['wheel', 'spokes', 'bore']))),
    // Drawn clear at `anchorOffset` above the wheel, though its arbor really goes at the centre
    // distance. Shifting by the offset puts the arbor at the group origin, and the group places it.
    anchor: esc.type === 'escapement' ? { d: outline(escParts(esc), ['anchor', 'anchorbore']), drawnAt: anchorOffset(esc) } : null,
    // Suspension point at the origin: that IS a pendulum's cx, cy.
    pend: pendulum ? outline(generatePendulumParts({ ...pendulum, cx: 0, cy: 0 })) : null,
    motionWheels: motion ? { minute: wheelOf(motion.minute), hour: wheelOf(motion.hour) } : null,
  }
}
