// REVOLVE: turn a line drawn beside the centreline into a model on the bar (cam/revolve).
import type { ImportedPath } from '../importers/svgImporter'
import { nextPathColor } from '../importers/svgImporter'
import { encodeRevolve, revolveBounds, revolveProfile, type RevolveProfile } from '../cam/revolve'
import { rotaryRunsAcross } from '../cam/rotary'
import { outlineOnBar } from '../store/rotarySeat'
import { usePathsStore } from '../store/pathsStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { uid } from '../uid'

/** What revolving the selection would make, or why it cannot. */
export function planRevolve(selection: ImportedPath[]): { line: ImportedPath; profile: RevolveProfile } | { error: string } {
  const { rotary, machineXDir } = useWorkpieceStore.getState()
  if (!rotary) return { error: 'Revolve needs rotary stock: set it in Project settings' }
  if (selection.length !== 1) return { error: selection.length === 0 ? 'Select the line to revolve' : 'Select one line: a revolve is made from a single path' }
  const line = selection[0]
  if (line.stlSrc || line.imageSrc) return { error: 'Select a drawn line, not a model or a picture' }
  const profile = revolveProfile(line.d, rotaryRunsAcross(rotary.axis, machineXDir), rotary.sizeMM / 2)
  return 'error' in profile ? profile : { line, profile }
}

/** Make the model, one undo step, and select it. */
export function createRevolve(selection: ImportedPath[]): { model: ImportedPath } | { error: string } {
  const plan = planRevolve(selection)
  if ('error' in plan) return plan
  const { rotary, machineXDir } = useWorkpieceStore.getState()
  const across = rotaryRunsAcross(rotary!.axis, machineXDir)
  const bounds = revolveBounds(plan.profile)
  const rotaryPlace = { up: 'z+' as const, turnDeg: 0, scale: 1, atMM: (bounds.minZ + bounds.maxZ) / 2, across }
  const n = usePathsStore.getState().paths.filter((p) => p.definition?.kind === 'revolve').length
  const model: ImportedPath = {
    id: uid('rev'), name: n === 0 ? 'Revolve' : `Revolve ${n + 1}`, visible: true, color: nextPathColor(),
    d: outlineOnBar(bounds, rotaryPlace, rotary!), stlSrc: encodeRevolve(plan.profile), stlModelBounds: bounds, rotaryPlace,
    definition: { id: uid('def'), kind: 'revolve', sourceId: plan.line.id, axisMM: rotary!.sizeMM / 2, across },
  }
  usePathsStore.getState().addPaths([model], { source: 'revolve', label: 'Revolve' })
  usePathsStore.getState().selectPath(model.id)
  return { model }
}
