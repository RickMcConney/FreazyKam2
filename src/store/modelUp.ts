// WHICH WAY UP A MODEL LIES ON A FLAT BOARD (`ImportedPath.modelUp`, cam/stlPlacement). On a bar it is
// held by `rotaryPlace` instead (store/rotarySeat).
import type { ImportedPath, StlModelBounds } from '../importers/svgImporter'
import { getBBox, rotateAroundD, translateD } from '../canvas/selectionUtils'
import { originWorldXY, type OriginPosition } from '../cam/machineFrame'
import type { ModelUp } from '../cam/rotaryModel'
import { standingBounds, stlAxes } from '../cam/stlPlacement'
import { centredRectD } from '../util/rectD'
import { usePathsStore } from './pathsStore'
import { useWorkpieceStore } from './workpieceStore'

type Model = Pick<ImportedPath, 'd' | 'modelUp' | 'scalePct'> & { stlModelBounds: StlModelBounds }

/** A model's one scale, and how tall it stands. Stretched unevenly it is the mean, as its depth is
 *  cut (cam/stlMapping). */
export function modelStands(p: Model): { scale: number; heightMM: number } {
  const b = standingBounds(p.stlModelBounds, p.modelUp), box = getBBox(p.d)
  const a = stlAxes(p.d), w = a?.w ?? box?.width ?? 0, h = a?.h ?? box?.height ?? 0
  const k = (w / (b.maxX - b.minX) + h / (b.maxY - b.minY)) / 2
  // An outline is rounded to a ten-thousandth: the size it was given is the size it is.
  const said = (p.scalePct ?? 100) / 100
  const scale = Math.abs(k - said) < 1e-3 * said ? said : k
  return { scale, heightMM: (b.maxZ - b.minZ) * scale }
}

/** The outline of a model stood with `up` upwards, at the size and turn it has. The side of it nearest
 *  the work zero stays where it is, as an import is laid against it (io/importPlacement). */
export function outlineStanding(p: Model, up: ModelUp, origin: OriginPosition): string {
  const box = getBBox(p.d), b = standingBounds(p.stlModelBounds, up)
  const w = b.maxX - b.minX, h = b.maxY - b.minY
  // Flat as a sheet seen edge on: there is nothing to stand it on.
  if (!box || w < 0.001 || h < 0.001) return p.d
  const { scale } = modelStands(p), a = stlAxes(p.d)
  const upright = centredRectD(0, 0, w * scale / 2, h * scale / 2)
  const d = a ? rotateAroundD(upright, 0, 0, Math.atan2(a.xy, a.xx) * 180 / Math.PI) : upright
  const now = getBBox(d)!
  const was = originWorldXY(origin, box.width, box.height), is = originWorldXY(origin, now.width, now.height)
  return translateD(d, box.minX + was.x - now.minX - is.x, box.minY + was.y - now.minY - is.y)
}

/** Stand a model another way up, as one undo step. Its toolpaths are made again. */
export function setModelUp(id: string, up: ModelUp): void {
  const p = usePathsStore.getState().paths.find((x) => x.id === id)
  const { origin, rotary } = useWorkpieceStore.getState()
  if (!p?.stlSrc || !p.stlModelBounds || rotary || (p.modelUp ?? 'z+') === up) return
  const d = outlineStanding({ ...p, stlModelBounds: p.stlModelBounds }, up, origin)
  usePathsStore.getState().batchUpdatePaths([{ id, d, modelUp: up }])
}
