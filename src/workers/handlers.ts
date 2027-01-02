// The CAM job table the worker dispatches on.
//
// Split out of worker.ts so it can be imported under node: worker.ts wires itself to
// `self.onmessage` at module scope, which does not exist there, and the audit harness
// (sim/projectAudit.ts) needs to run these same jobs in-process. It kept its own copy of
// this table for that reason, and the copy immediately went stale — generatePocket grew a
// return value the duplicate did not have, so every audited pocket failed with
// "pocket.notes is not iterable". One table, two consumers.
import { generateProfile } from '../cam/profile'
import { generateSharedLineProfile } from '../cam/sharedLineProfile'
import { generatePocket } from '../cam/pocket'
import { generatePocketFinish } from '../cam/pocket/finish'
import { takeNotes, type GenNote } from '../cam/notes'
import { generateVCarve } from '../cam/vcarve'
import { generatePhotoVCarve } from '../cam/photoVcarve'
import { generateProfile3d } from '../cam/profile3d'
import { generateRotaryCarve } from '../cam/rotaryCarve'
import { depthMapMesh } from '../cam/depthMapMesh'
import type { PhotoImage, PhotoRect } from '../cam/photoVcarve'
import type { Tool } from '../store/toolStore'
import { generateInlayFemale, generateInlayMale, generateFlatVCarve } from '../cam/inlay'
import { generateTrochoidal } from '../cam/trochoidal'
import { generateFluting } from '../cam/fluting'
import { generateSurface, generateSurfaceInShape } from '../cam/surfacing'
import { generatePeckDrill, generateHelicalDrills } from '../cam/drill'
import { nest, nestSheets } from '../tools/nestOp'
import { traceImage } from '../tools/imageTrace'
import { programFacts, programRapids, type FactsJob, type RapidsJob } from '../cam/programFacts'
import { programBarOutline, type ProgramOutlineJob } from '../sim/barCut'

// Clear, run, drain: a note left over from a job that threw must not be reported against
// the next one. Pocket, v-carve and inlay are the generators that can skip part of what
// they were asked for (see cam/notes.ts); their results carry `notes` alongside the
// motion, since the worker has no UI and the progress channel is transient by design.
async function withNotes<R extends object>(run: () => R | Promise<R>): Promise<R & { notes: GenNote[] }> {
  takeNotes()
  const result = await run()
  return { ...result, notes: takeNotes() }
}

export const handlers = {
  generateProfile,
  // A sheet of parts profiled as one network of shared lines (cam/sharedLineProfile).
  generateSharedLineProfile: (...args: Parameters<typeof generateSharedLineProfile>) =>
    withNotes(() => generateSharedLineProfile(...args)),
  generatePocket: (...args: Parameters<typeof generatePocket>) =>
    withNotes(() => ({ segments: generatePocket(...args) })),
  generatePocketFinish: (...args: Parameters<typeof generatePocketFinish>) =>
    withNotes(() => ({ segments: generatePocketFinish(...args) })),
  generateVCarve: (...args: Parameters<typeof generateVCarve>) =>
    withNotes(async () => ({ segments: await generateVCarve(...args) })),
  generatePhotoVCarve,
  generateProfile3d,
  generateRotaryCarve: (...args: Parameters<typeof generateRotaryCarve>) =>
    withNotes(() => ({ segments: generateRotaryCarve(...args) })),
  // A depth-map picture carved as a 3D Profile: built into a mesh HERE, in the worker,
  // so the main thread only decodes the pixels and clones a byte per pixel across.
  generateProfile3dImage: (image: PhotoImage, rect: PhotoRect, reliefMM: number, invert: boolean,
    tool: Tool, params: Parameters<typeof generateProfile3d>[5]) => {
    const m = depthMapMesh(image, rect, reliefMM, { invert })
    return generateProfile3d(m.positions, m.indices, m.bounds, m.bbox, tool, params)
  },
  generateFlatVCarve: (...args: Parameters<typeof generateFlatVCarve>) =>
    withNotes(async () => ({ segments: await generateFlatVCarve(...args) })),
  generateInlayFemale: (...args: Parameters<typeof generateInlayFemale>) =>
    withNotes(() => generateInlayFemale(...args)),
  generateInlayMale: (...args: Parameters<typeof generateInlayMale>) =>
    withNotes(() => generateInlayMale(...args)),
  generateTrochoidal,
  generateFluting,
  generateSurface,
  generateSurfaceInShape,
  // Each hole is cheap, but a Generate over many selected circles is one op per circle,
  // and on the main thread that batch never yielded: no await anywhere in it, so the
  // browser could not paint, the batch buffer could not flush and Stop could not land
  // until the last op was done — long enough for the "page unresponsive" dialog.
  generatePeckDrill,
  generateHelicalDrills,
  // Not a toolpath, but the same shape of job: one long synchronous solve over
  // plain geometry. A sheet of parts rasterizes the whole stock once per part
  // per orientation, which on nineteen tracks at 15° is seconds — long enough
  // that running it on the UI thread put up the browser's "page unresponsive"
  // dialog mid-nest.
  nest,
  nestSheets,
  // Bitmap tracing (tools/imageTrace), for the same reason: a centerline trace of a mostly
  // dark photograph is a second of thinning, and the Trace form re-runs it after every
  // slider move. Here the form stays live and a stale run is simply cancelled.
  traceImage,
  // Reading a finished program back (cam/programAnalysis): seconds on a big 3D job, run after
  // every edit for the run times and the export check on screen.
  programFacts: (job: FactsJob) => programFacts(job),
  programRapids: (job: RapidsJob) => programRapids(job),
  // The part a rotary job off the card makes, for the Machine step's map.
  programBarOutline: (job: ProgramOutlineJob) => programBarOutline(job),
} as const

export type WorkerHandlers = typeof handlers
