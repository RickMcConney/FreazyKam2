// KEEPS THE MODELS ON THE BAR. On rotary stock an STL's outline is the model seen from the side: as
// long as the model is along the bar, and centred on the line it turns about, whatever dragged,
// scaled or duplicated it. On a flat board it is the model seen from above, as an import makes it.
//
// One pass over the paths, run after every change to them or to the stock, that changes nothing
// when all is as it should be. What it writes is DERIVED: it records no step of its own and lands
// in the snapshot of the edit that called for it (timelineStore refreshes the one at the cursor),
// so one undo takes back both.
import type { ImportedPath } from '../importers/svgImporter'
import { extractRectInfo, getBBox, type TransformStep } from '../canvas/selectionUtils'
import { encodeRevolve, revolveBounds, revolveProfile } from '../cam/revolve'
import { transformPathBy } from './pathUpdate'
import { useUIStore } from './uiStore'
import { modelOnBar, type RotaryPlace } from '../cam/rotaryModel'
import { rotaryRunsAcross, type RotaryStock } from '../cam/rotary'
import { standingBounds } from '../cam/stlPlacement'
import type { MachineXDir } from '../cam/machineFrame'
import { centredRectD } from '../util/rectD'
import { usePathsStore } from './pathsStore'
import { useWorkpieceStore } from './workpieceStore'

const EPS = 1e-3
/** Room left before a new piece: for its stem and a 1/4" bit to pass on either side. */
export const PIECE_GAP_MM = 14

/** `paths` with every model seated for this stock: the same array when nothing had to change. */
export function seatModels(paths: ImportedPath[], rotary: RotaryStock | null, dir: MachineXDir, flatSize: { widthMM: number; heightMM: number }): ImportedPath[] {
  if (!paths.some((p) => p.stlSrc && p.stlModelBounds && (rotary || p.rotaryPlace))) return paths
  let changed = false
  // Where the next new piece goes: after everything already on the bar.
  let next = 0
  if (rotary) {
    next = rotary.chuckMM + PIECE_GAP_MM
    for (const p of paths) if (p.rotaryPlace && p.stlModelBounds) {
      const half = modelOnBar(p.stlModelBounds, p.rotaryPlace.up).lengthMM * p.rotaryPlace.scale / 2
      next = Math.max(next, p.rotaryPlace.atMM + half + PIECE_GAP_MM)
    }
  }
  const out = paths.map((p): ImportedPath => {
    const b = p.stlModelBounds
    if (!p.stlSrc || !b) return p
    const box = getBBox(p.d)
    if (!box) return p
    if (!rotary) {
      if (!p.rotaryPlace) return p
      const { rotaryPlace, ...rest } = p
      changed = true
      const k = rotaryPlace.scale, s = standingBounds(b, p.modelUp)
      return { ...rest, placement: undefined, d: centredRectD(flatSize.widthMM / 2, flatSize.heightMM / 2, (s.maxX - s.minX) * k / 2, (s.maxY - s.minY) * k / 2) }
    }
    const across = rotaryRunsAcross(rotary.axis, dir)
    let place: RotaryPlace
    if (!p.rotaryPlace) {
      // An outline is rounded to a ten-thousandth: full size is full size.
      const s = standingBounds(b, p.modelUp)
      const k = box.width / (s.maxX - s.minX), scale = Math.abs(k - 1) < 1e-4 ? 1 : k
      const half = modelOnBar(b, 'z+').lengthMM * scale / 2
      // A revolved line goes where it is drawn; an import, after what is there.
      const drawn = p.definition?.kind === 'revolve'
      place = { up: 'z+', turnDeg: 0, scale, atMM: drawn ? (b.minZ + b.maxZ) / 2 : next + half, across }
      if (!drawn) next += 2 * half + PIECE_GAP_MM
    } else {
      place = p.rotaryPlace
      const m = modelOnBar(b, place.up)
      const L = m.lengthMM * place.scale, C = m.widthMM * place.scale
      const along = place.across ? box.width : box.height, cross = place.across ? box.height : box.width
      const at = place.across ? box.cx : box.cy
      const info = extractRectInfo(p.d)
      const turned = !info || Math.abs(Math.sin(2 * info.rotationDeg * Math.PI / 180)) > 1e-6 || (Math.abs(along - C) < EPS && Math.abs(cross - L) < EPS)
      // A resize by either side is a resize of the model, which has one scale. A turn of the outline
      // is not a turn about the bar: it is put back.
      const scale = turned ? place.scale
        : Math.abs(along - L) > EPS ? along / m.lengthMM : Math.abs(cross - C) > EPS ? cross / m.widthMM : place.scale
      if (scale !== place.scale || Math.abs(at - place.atMM) > EPS || place.across !== across) {
        place = { ...place, scale, atMM: Math.abs(at - place.atMM) > EPS ? at : place.atMM, across }
      }
    }
    const d = outlineOnBar(b, place, rotary)
    const same = getBBox(d)!
    const now = Math.abs(same.minX - box.minX) < EPS && Math.abs(same.maxX - box.maxX) < EPS && Math.abs(same.minY - box.minY) < EPS && Math.abs(same.maxY - box.maxY) < EPS
    if (place === p.rotaryPlace && now) return p
    changed = true
    return { ...p, d: now ? p.d : d, rotaryPlace: place, placement: undefined }
  })
  return changed ? out : paths
}

/** The model's outline from the side, on the drawing. */
export function outlineOnBar(b: NonNullable<ImportedPath['stlModelBounds']>, place: RotaryPlace, rotary: RotaryStock): string {
  const m = modelOnBar(b, place.up)
  const L = m.lengthMM * place.scale / 2, C = m.widthMM * place.scale / 2, mid = rotary.sizeMM / 2
  return place.across ? centredRectD(place.atMM, mid, L, C) : centredRectD(mid, place.atMM, C, L)
}

/** Change how a model is held, as one undo step. */
export function setRotaryPlace(id: string, changes: Partial<Pick<RotaryPlace, 'up' | 'turnDeg' | 'scale' | 'atMM'>>): void {
  const p = usePathsStore.getState().paths.find((x) => x.id === id)
  const rotary = useWorkpieceStore.getState().rotary
  if (!p?.rotaryPlace || !p.stlModelBounds || !rotary) return
  const rotaryPlace = { ...p.rotaryPlace, ...changes }
  const d = outlineOnBar(p.stlModelBounds, rotaryPlace, rotary)
  usePathsStore.getState().batchUpdatePaths([{ id, d, rotaryPlace }])
  // A turn about the bar leaves the outline as it is, and an outline is all the store goes by.
  if (d === p.d) void import('../cam/regenerate').then((m) => m.regenerateAffected(id))
}

// Lines already reported as making no shape, so an unfinished edit says it once.
const told = new Map<string, string>()

/**
 * REVOLVED MODELS FOLLOW THEIR LINES. Each is made again when its line has changed, staying where the
 * user has put it on the bar. A bar of another size or lying the other way has its centreline
 * elsewhere on the drawing, and the line is moved with it, or every radius would change.
 */
export function followRevolves(paths: ImportedPath[], rotary: RotaryStock | null, dir: MachineXDir): { paths: ImportedPath[]; remade: string[]; problems: [string, string][] } {
  const models = rotary ? paths.filter((p) => p.definition?.kind === 'revolve') : []
  if (!rotary || models.length === 0) return { paths, remade: [], problems: [] }
  const across = rotaryRunsAcross(rotary.axis, dir), axisMM = rotary.sizeMM / 2
  const next = new Map<string, ImportedPath>()
  const remade: string[] = [], problems: [string, string][] = []
  const byId = new Map(paths.map((p) => [p.id, p]))
  for (const m of models) {
    let def = m.definition as Extract<NonNullable<ImportedPath['definition']>, { kind: 'revolve' }>
    let line = next.get(def.sourceId) ?? byId.get(def.sourceId)
    if (!line || !m.stlModelBounds) continue
    let model = m
    if (def.across !== across || Math.abs(def.axisMM - axisMM) > 1e-6) {
      // Moved once, however many models were made from it.
      if (!next.has(line.id)) {
        const steps: TransformStep[] = def.across === across
          ? [across ? { kind: 'translate', dx: 0, dy: axisMM - def.axisMM } : { kind: 'translate', dx: axisMM - def.axisMM, dy: 0 }]
          : across
            ? [{ kind: 'rotate', angle: -90, cx: 0, cy: 0 }, { kind: 'translate', dx: 0, dy: axisMM + def.axisMM }]
            : [{ kind: 'rotate', angle: 90, cx: 0, cy: 0 }, { kind: 'translate', dx: axisMM + def.axisMM, dy: 0 }]
        line = transformPathBy(line, steps)
        next.set(line.id, line)
      }
      def = { ...def, across, axisMM }
      model = { ...m, definition: def }
      next.set(m.id, model)
    }
    const profile = revolveProfile(line.d, across, axisMM)
    if ('error' in profile) { problems.push([m.id, `${m.name} was not updated. ${profile.error}`]); continue }
    const stlSrc = encodeRevolve(profile)
    if (stlSrc === m.stlSrc) continue
    const was = m.stlModelBounds, now = revolveBounds(profile)
    const place = model.rotaryPlace && { ...model.rotaryPlace,
      atMM: model.rotaryPlace.atMM + ((now.minZ + now.maxZ) - (was.minZ + was.maxZ)) / 2 * model.rotaryPlace.scale }
    next.set(m.id, { ...model, stlSrc, stlModelBounds: now, ...(place ? { rotaryPlace: place, d: outlineOnBar(now, place, rotary) } : {}) })
    remade.push(m.id)
  }
  return { paths: next.size > 0 ? paths.map((p) => next.get(p.id) ?? p) : paths, remade, problems }
}

export function installRotarySeat(): () => void {
  const run = () => {
    const { rotary, machineXDir, widthMM, heightMM } = useWorkpieceStore.getState()
    const { paths } = usePathsStore.getState()
    const followed = followRevolves(paths, rotary, machineXDir)
    for (const [id, text] of followed.problems) if (told.get(id) !== text) { told.set(id, text); useUIStore.getState().showStatus(text, 'warn') }
    for (const id of told.keys()) if (!followed.problems.some(([q]) => q === id)) told.delete(id)
    const seated = seatModels(followed.paths, rotary, machineXDir, { widthMM, heightMM })
    if (seated === paths) return
    usePathsStore.setState({ paths: seated })
    if (followed.remade.length > 0) void import('../cam/regenerate').then((m) => m.regenerateAffectedMany(followed.remade))
  }
  const offPaths = usePathsStore.subscribe((s, p) => { if (s.paths !== p.paths) run() })
  const offStock = useWorkpieceStore.subscribe((s, p) => { if (s.rotary !== p.rotary || s.machineXDir !== p.machineXDir) run() })
  run()
  return () => { offPaths(); offStock() }
}
