// Saved states of the 3D simulation's stock, so a jump does not carve again from bare stock.
//
// A carve only ever lowers the surface, so going BACK cannot be undone: it took a reset and
// the whole program up to the new point — 8 s of arithmetic on a three-tool relief, every
// time. A copy of the grid is 16 MB at its largest and takes a millisecond either way.
//
// A state is worth having where the user jumps to — each tool change (the player's marks and
// step buttons) and the finished part — and every so often in between, or a long finishing
// pass is as slow to scrub through as it ever was. Those in between are spaced by the TIME
// spent carving, since a jump's cost is time and not moves, and only fill the room the
// others leave: when that runs out, every second one goes and the spacing doubles, so they stay
// spread over the whole run instead of crowding its start.

export interface CarveState {
  /** Segments 0 … at − 1 are cut, whole; nothing of `at` is. */
  at: number
  topZ: Float32Array
  damage: Uint8Array | null
  /** The chip load each sample was cut at (HeatMark), when the view keeps one. */
  heat?: Uint8Array | null
  /** Where a roughing pass left the surface (RoughMark), when the program roughs. */
  rough?: Uint8Array | null
  /** One of the states in between, which make way for each other. */
  between?: boolean
}

/** The most all the states of one program may take. */
const MAX_BYTES = 160_000_000
/** Carving between two states that are only there to shorten a scrub, to begin with. */
const SPACING_MS = 500

export class CarveCheckpoints {
  private readonly states: CarveState[] = []   // ascending `at`
  private readonly wanted: Set<number>
  private readonly max: number
  private sinceMs = 0

  /** `stops`: the segment indices always worth saving; `bytes`: what one state takes. */
  constructor(stops: number[], bytes: number, private spacingMs = SPACING_MS, maxBytes = MAX_BYTES) {
    this.max = Math.max(1, Math.floor(maxBytes / Math.max(1, bytes)))
    // With more tool changes than room, the LAST stops go unsaved bar the final one: the
    // finished part is what every program opens on.
    const sorted = [...new Set(stops)].filter((s) => s > 0).sort((a, b) => a - b)
    this.wanted = new Set(sorted.length <= this.max ? sorted : [...sorted.slice(0, this.max - 1), sorted[sorted.length - 1]])
  }

  /** Carving done since the last call, in ms — what spaces the states in between. */
  spent(ms: number): void { this.sinceMs += ms }

  /** Whether the state with everything before `at` cut should be saved now. */
  due(at: number): boolean {
    if (this.wanted.has(at)) return true
    if (this.sinceMs < this.spacingMs) return false
    // Already carved past here once.
    if ((this.states[this.states.length - 1]?.at ?? 0) >= at) return false
    if (this.states.length + this.wanted.size < this.max) return true
    // No room beside the stops still to come: thin the ones in between.
    this.spacingMs *= 2
    let drop = true
    for (let i = this.states.length - 1; i >= 0; i--) {
      if (!this.states[i].between) continue
      if (drop) this.states.splice(i, 1)
      drop = !drop
    }
    return false
  }

  save(at: number, topZ: Float32Array, damage: Uint8Array | null, heat: Uint8Array | null = null, rough: Uint8Array | null = null): void {
    this.sinceMs = 0
    const between = !this.wanted.delete(at)
    let i = this.states.length
    while (i > 0 && this.states[i - 1].at > at) i--
    if (this.states[i - 1]?.at === at) return
    this.states.splice(i, 0, { at, topZ: topZ.slice(), damage: damage ? damage.slice() : null, heat: heat ? heat.slice() : null, rough: rough ? rough.slice() : null, between })
  }

  /** The furthest state with nothing at or past segment `segIdx` cut, or null. */
  before(segIdx: number): CarveState | null {
    for (let i = this.states.length - 1; i >= 0; i--) if (this.states[i].at <= segIdx) return this.states[i]
    return null
  }

  get count(): number { return this.states.length }
}
