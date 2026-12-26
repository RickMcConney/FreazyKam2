// ONE READING OF THE PROGRAM FOR EVERYTHING THAT ASKS. The run times beside each operation, the
// estimate, the preflight line, Simulate's checks and the export review all need the job written
// out and read back, which on a big 3D job is seconds. Each used to do its own, on the page,
// after every edit. Now the program is written in slices (cam/gcode `writeProgram`), read in a
// worker (cam/programFacts), and the answer kept for as long as it would come out the same.
//
// Each reading comes two ways: `…Later` for what is live on screen, and `…Now` for a caller that
// has to have it before it returns. They share what is kept.
import type { AnyOperation, MotionSegment } from '../store/toolpathStore'
import { useToolpathStore } from '../store/toolpathStore'
import { useToolStore } from '../store/toolStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useMaterialStore, materialInfo } from '../store/materialStore'
import { useSpindleStore } from '../store/spindleStore'
import { machineMotionLimits, useWorkpieceStore, stockZOffsetMM } from '../store/workpieceStore'
import { rotaryFrame, workOriginXY } from './rotary'
import { runInBackground } from '../workers/workerClient'
import { runInSlices } from '../util/slices'
import { generateGcodeWithOps, writeProgram, type WrittenProgram } from './gcode'
import { parseFor, programFacts, programRapids, type FactsJob, type ProgramFacts, type RapidHit, type RapidsJob } from './programFacts'
import { programKey, sameKey } from './programKey'
import { reachesProgram } from './programOps'

/** One program of the job: the operations as they are WRITTEN — moved to their sheet's corner,
 *  or clipped to a tile — and the stored ones they come from, whose toolpaths are what stay the
 *  same from one asking to the next. `frame` says which of the job's programs it is. */
export interface Program { ops: AnyOperation[]; sourceIds: string[]; frame: string }

export function programOf(ops: AnyOperation[], frame = ''): Program {
  return { ops, sourceIds: [...new Set(ops.filter(reachesProgram).map((o) => o.id))], frame }
}

function stored(p: Program): AnyOperation[] {
  const byId = new Map(useToolpathStore.getState().operations.map((o) => [o.id, o]))
  return p.sourceIds.flatMap((id) => byId.get(id) ?? [])
}

const factsKey = (p: Program): unknown[] => [
  ...programKey(stored(p)), p.frame, useWorkpieceStore.getState().tiling, JSON.stringify(machineMotionLimits()),
]

/** The rapid check depends on the moves, the bits and the stock but on no feed or speed, so a
 *  change of those takes the answer as it was. By operation, not by line: a speed adds lines. */
function rapidsKey(p: Program): unknown[] {
  const { tiling, widthMM, heightMM, thicknessMM, origin, zOrigin, machineXDir, rotary } = useWorkpieceStore.getState()
  return [useToolStore.getState().tools, usePostProcessorStore.getState().getActiveProfile(), p.frame, tiling,
    widthMM, heightMM, thicknessMM, origin, zOrigin, machineXDir, rotary, ...stored(p).flatMap((o) => [o.id, o.segments])]
}

/** Answers by what they were worked out from. Only while the toolpaths they are of are in the
 *  document: a key holds those, and a big job's are a hundred megabytes. */
class Kept<T> {
  private list: { key: unknown[]; segments: MotionSegment[][]; value: T }[] = []
  get(key: unknown[]): T | undefined { return this.list.find((e) => sameKey(e.key, key))?.value }
  put(p: Program, key: unknown[], value: T): T {
    const live = new Set(useToolpathStore.getState().operations.map((o) => o.segments))
    this.list = this.list.filter((e) => !sameKey(e.key, key) && e.segments.every((s) => live.has(s))).slice(-MAX_KEPT + 1)
    this.list.push({ key, segments: stored(p).map((o) => o.segments), value })
    return value
  }
  clear() { this.list = [] }
}
/** More than any real job has sheets or tiles. */
const MAX_KEPT = 64
const keptFacts = new Kept<ProgramFacts>()
const keptRapids = new Kept<RapidHit[]>()
/** The last program written, for the rapid check that follows its timing. */
let written: { key: unknown[]; program: WrittenProgram } | null = null

/** Tests: forget every answer. */
export function __resetProgramAnalysis(): void { keptFacts.clear(); keptRapids.clear(); flying.clear(); written = null }

const inputs = () => ({
  toolsById: Object.fromEntries(useToolStore.getState().tools.map((t) => [t.id, t])),
  profile: usePostProcessorStore.getState().getActiveProfile(),
})

function factsJob({ gcode, opStarts }: WrittenProgram): FactsJob {
  const { rotary, material, machineRigidity } = useWorkpieceStore.getState()
  return { gcode, opStarts, limits: machineMotionLimits(),
    chip: { zOffMM: stockZOffsetMM(useWorkpieceStore.getState()), rotary: !!rotary, material: materialInfo(material), rigidity: machineRigidity } }
}

function rapidsJob({ gcode, opStarts }: WrittenProgram): RapidsJob {
  const { widthMM, heightMM, thicknessMM, origin, rotary, machineXDir } = useWorkpieceStore.getState()
  const org = workOriginXY(origin, widthMM, heightMM, rotary)
  return { gcode, opStarts, zOffMM: stockZOffsetMM(useWorkpieceStore.getState()), xDir: machineXDir ?? 'right',
    stock: { widthMM, heightMM, thicknessMM, orgX: org.x, orgY: org.y },
    ...(rotary ? { rotary: rotaryFrame(rotary, machineXDir ?? 'right') } : {}) }
}

// ── At once ──

export interface Reading { facts: ProgramFacts; rapids: RapidHit[] }

/** Both readings before returning, from what is kept or on this thread. */
export function readNow(p: Program): Reading {
  const fk = factsKey(p), rk = rapidsKey(p)
  const facts = keptFacts.get(fk), rapids = keptRapids.get(rk)
  if (facts && rapids) return { facts, rapids }
  const { toolsById, profile } = inputs()
  const program = written && sameKey(written.key, fk) ? written.program : generateGcodeWithOps(p.ops, toolsById, 'estimate', profile)
  const job = factsJob(program), parsed = parseFor(job)
  return {
    facts: facts ?? keptFacts.put(p, fk, programFacts(job, parsed)),
    rapids: rapids ?? keptRapids.put(p, rk, programRapids(rapidsJob(program), parsed)),
  }
}

/** Whether `readNow` would answer from what is kept. */
export const isRead = (p: Program): boolean => !!keptFacts.get(factsKey(p)) && !!keptRapids.get(rapidsKey(p))

// ── Later ──

/** The same question asked twice at once is worked out once. */
const flying = new Map<string, { key: unknown[]; answer: Promise<unknown> }[]>()
function once<T>(kind: string, key: unknown[], work: () => Promise<T>): Promise<T> {
  const list = flying.get(kind) ?? []
  flying.set(kind, list)
  const had = list.find((f) => sameKey(f.key, key))
  if (had) return had.answer as Promise<T>
  const entry = { key, answer: work().finally(() => { const i = list.indexOf(entry); if (i >= 0) list.splice(i, 1) }) }
  list.push(entry)
  return entry.answer
}

/** Has what `key` was made from changed? Asked between slices, so the stores are looked at
 *  first: nothing is compared while none of them has been replaced. */
function changedSince(key: unknown[], now: () => unknown[]): () => boolean {
  const stores = () => [useToolpathStore.getState().operations, useWorkpieceStore.getState(), useToolStore.getState(),
    usePostProcessorStore.getState(), useMaterialStore.getState(), useSpindleStore.getState()]
  let seen: unknown[] = []
  return () => {
    const s = stores()
    if (sameKey(s, seen)) return false
    if (!sameKey(key, now())) return true
    seen = s
    return false
  }
}

function writeLater(p: Program, key: unknown[], stale: () => boolean): Promise<WrittenProgram | null> {
  if (written && sameKey(written.key, key)) return Promise.resolve(written.program)
  return once('write', key, async () => {
    const { toolsById, profile } = inputs()
    const program = await runInSlices(writeProgram(p.ops, toolsById, 'estimate', profile), stale)
    if (program) written = { key, program }
    return program
  })
}

/** The run times and slowed cuts; null when the job changed before they were ready. */
export async function factsLater(p: Program): Promise<ProgramFacts | null> {
  const key = factsKey(p)
  const had = keptFacts.get(key)
  if (had) return had
  return once('facts', key, async () => {
    const stale = changedSince(key, () => factsKey(p))
    const program = await writeLater(p, key, stale)
    if (!program || stale()) return null
    const facts = await runInBackground('programFacts', factsJob(program))
    return stale() ? null : keptFacts.put(p, key, facts)
  })
}

/** Both readings; null when the job changed before they were ready. */
export async function readLater(p: Program): Promise<Reading | null> {
  const facts = await factsLater(p)
  if (!facts) return null
  const key = rapidsKey(p)
  const had = keptRapids.get(key)
  if (had) return { facts, rapids: had }
  const rapids = await once('rapids', key, async () => {
    const fk = factsKey(p)
    const stale = changedSince(key, () => rapidsKey(p))
    const program = await writeLater(p, fk, changedSince(fk, () => factsKey(p)))
    if (!program || stale()) return null
    const hits = await runInBackground('programRapids', rapidsJob(program))
    // Read: the text is not wanted again.
    if (written?.program === program) written = null
    return stale() ? null : keptRapids.put(p, key, hits)
  })
  return rapids && { facts, rapids }
}
