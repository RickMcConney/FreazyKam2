// THE SPINDLE LIBRARY: the user's own spindles and routers, beside the built-in ones
// (SPINDLE_INFO in spindle.ts).
//
// A spindle is what turns the bit, and what Auto Feeds may ask of it: the range of
// speeds it runs, and — for a router set by hand on a numbered dial — the speed at each
// detent, so every speed FreazyKam asks for can be read as the dial setting to turn to.
// Kept in this browser, like the tool library. The machine is not part of a project, so
// opening a project never changes which spindle is in use; a project does carry the one
// it was made with (`spindleDef`), which comes into the library if it is not there yet.
//
// This store holds data only. spindle.ts reads it; nothing here reads the workpiece.

import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { uid } from '../uid'

/** How the speed is set: by the controller (VFD), by hand on a numbered dial, or by hand
 *  with no numbers to go by (a fixed-speed or unmarked router). */
export type SpindleKind = 'vfd' | 'dial' | 'fixed'

export interface SpindleDef {
  id: string
  name: string
  kind: SpindleKind
  /** The speeds it can run. For a dial router, its slowest and fastest detents. */
  minRpm: number
  maxRpm: number
  /** A dial router's speed at each detent, from dial 1 up. */
  dialRpm?: number[]
}

/** Detents a dial can have: a router has 5 or 6, a few have a dozen. */
export const MIN_DETENTS = 2
export const MAX_DETENTS = 12
const KINDS: SpindleKind[] = ['vfd', 'dial', 'fixed']
const finitePos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

/** A spindle as read from storage or a file: every field usable, or null when it is not
 *  a spindle at all. */
export function normalizeSpindleDef(v: unknown, id?: string): SpindleDef | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const sid = id ?? (typeof o.id === 'string' && o.id ? o.id : '')
  if (!sid) return null
  const kind = KINDS.includes(o.kind as SpindleKind) ? o.kind as SpindleKind : 'vfd'
  const dial = Array.isArray(o.dialRpm) ? o.dialRpm.filter(finitePos).slice(0, MAX_DETENTS) : []
  const def: SpindleDef = {
    id: sid,
    name: typeof o.name === 'string' && o.name.trim() ? o.name : 'Spindle',
    kind,
    minRpm: finitePos(o.minRpm) ? o.minRpm : 8000,
    maxRpm: finitePos(o.maxRpm) ? o.maxRpm : 24000,
  }
  if (kind === 'dial') def.dialRpm = dial.length >= MIN_DETENTS ? dial : [10000, 14000, 18000, 22000, 26000, 30000]
  if (def.maxRpm < def.minRpm) def.maxRpm = def.minRpm
  return def
}

/** Whether two spindles are the same machine (the id aside). */
export function sameSpindle(a: Omit<SpindleDef, 'id'>, b: Omit<SpindleDef, 'id'>): boolean {
  return a.name === b.name && a.kind === b.kind && a.minRpm === b.minRpm && a.maxRpm === b.maxRpm
    && (a.dialRpm ?? []).join() === (b.dialRpm ?? []).join()
}

interface SpindleState {
  spindles: SpindleDef[]
  /** A new spindle — a copy of `from` if given — and its id. */
  addSpindle: (from?: Omit<SpindleDef, 'id'>) => string
  updateSpindle: (id: string, patch: Partial<Omit<SpindleDef, 'id'>>) => void
  deleteSpindle: (id: string) => void
}

export const useSpindleStore = create<SpindleState>()(
  persist(
    (set) => ({
      spindles: [],
      addSpindle: (from) => {
        const id = uid('spn')
        const def: SpindleDef = from
          ? { ...from, id, name: `${from.name} copy`, ...(from.dialRpm ? { dialRpm: [...from.dialRpm] } : {}) }
          : { id, name: 'New spindle', kind: 'vfd', minRpm: 8000, maxRpm: 24000 }
        set((s) => ({ spindles: [...s.spindles, def] }))
        return id
      },
      updateSpindle: (id, patch) => set((s) => ({
        spindles: s.spindles.map((d) => {
          if (d.id !== id) return d
          const next: SpindleDef = { ...d, ...patch, id }
          // A dial router's range is its dial: slowest to fastest detent.
          if (next.kind === 'dial') {
            const dial = next.dialRpm && next.dialRpm.length >= MIN_DETENTS ? next.dialRpm : [next.minRpm, next.maxRpm]
            next.dialRpm = dial
            next.minRpm = Math.min(...dial)
            next.maxRpm = Math.max(...dial)
          } else {
            delete next.dialRpm
          }
          return next
        }),
      })),
      deleteSpindle: (id) => set((s) => ({ spindles: s.spindles.filter((d) => d.id !== id) })),
    }),
    {
      name: 'freazykam-spindles',
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<SpindleState>
        const spindles = Array.isArray(p.spindles)
          ? p.spindles.map((v) => normalizeSpindleDef(v)).filter((d): d is SpindleDef => !!d)
          : []
        return { ...current, spindles }
      },
    },
  ),
)

/** A library spindle by id, or undefined. */
export function librarySpindle(id: string): SpindleDef | undefined {
  return useSpindleStore.getState().spindles.find((d) => d.id === id)
}

/**
 * The spindle an opened project was made with, brought into the library when it is not
 * there yet — under its own id when that is free, so a project saved here and opened
 * again finds it. Never selected: the machine is not part of the document.
 */
export function adoptProjectSpindle(def: unknown): void {
  const d = normalizeSpindleDef(def)
  if (!d) return
  const st = useSpindleStore.getState()
  if (st.spindles.some((x) => sameSpindle(x, d))) return
  const id = st.spindles.some((x) => x.id === d.id) ? uid('spn') : d.id
  useSpindleStore.setState({ spindles: [...st.spindles, { ...d, id }] })
}

export interface SpindleMergePlan { spindles: SpindleDef[]; added: string[]; copied: string[]; same: number }

/** The library with a settings file's spindles joined to it; never overwrites one. */
export function planSpindleMerge(section: unknown, mine: SpindleDef[] = useSpindleStore.getState().spindles): SpindleMergePlan {
  const spindles = [...mine]
  const plan: SpindleMergePlan = { spindles, added: [], copied: [], same: 0 }
  for (const raw of Array.isArray(section) ? section : []) {
    const d = normalizeSpindleDef(raw)
    if (!d) continue
    if (spindles.some((x) => sameSpindle(x, d))) { plan.same++; continue }
    if (spindles.some((x) => x.id === d.id)) { spindles.push({ ...d, id: uid('spn') }); plan.copied.push(d.name); continue }
    spindles.push(d)
    plan.added.push(d.name)
  }
  return plan
}
