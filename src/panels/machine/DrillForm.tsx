// ─── Drill form ───────────────────────────────────────────────────────────────
import { generateReason, type FormGenerateArgs } from './batchGenerate'
import { FormShell, PathChip, PathListSection, PathRevisionHint, usePathToggle, ExcludedAfter, useExcludedPathIds, DepthField, StepDownField, ToolSection, useAutoStepDownMM, stepDownValue, GenerateBtn, useSessionOps, StartRow, useStartZ, toolsOfType, pickToolId, FormError, useBatchGenerate, generateLabel, pathIndex, OpSummary } from './shared'
import { ToolPicker } from './ToolPicker'
import type { BatchItem } from './batchGenerate'
import { reviseBatch } from './reviseBatch'
import { useState, useEffect, useRef, useMemo } from 'react'
import { ICON } from '../../theme'
import { AlertCircle, X } from 'lucide-react'
import { useToolStore } from '../../store/toolStore'
import { useToolpathStore, batchOf, type DrillOperation } from '../../store/toolpathStore'
import { useFormDefaultsStore, mergeWithDefaults } from '../../store/formDefaultsStore'
import { usePathsStore, type ImportedPath } from '../../store/pathsStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { useUIStore } from '../../store/uiStore'
import { seedStepDownMM } from '../../cam/feeds'
import { extractCircles, locationOrder, type CircleInfo } from '../../canvas/selectionUtils'
import { type StartFrom } from '../../cam/startHeight'
import { drillFormDefaults, drillPathItem, HELICAL_TOOL_TYPES } from './opDefaults'

interface DrillFormState {
  toolId: string
  drillMode: 'peck' | 'helical'
  depthMM: number
  /** The depth as a % of the stock (BaseOperation.depthPercent); `depthMM` follows it. */
  depthPercent?: number
  stepDownMM: number
  /** The step-down was typed over the auto one (see BaseOperation.stepDownManual). */
  stepDownManual: boolean
  startFrom: StartFrom
}

export function DrillForm({ onClose, editOp }: { onClose: () => void; editOp?: DrillOperation }) {
  // Individual selectors, not whole-store destructuring: an open form re-rendered on every
  // write to each of these stores — selection clicks, UI state, form-default saves.
  const tools = useToolStore((s) => s.tools)
  const paths = usePathsStore((s) => s.paths)
  const selectedIds = usePathsStore((s) => s.selectedIds)
  const locationSelection = usePathsStore((s) => s.locationSelection)
  const operations = useToolpathStore((s) => s.operations)
  const activeTool = useUIStore((s) => s.activeTool)
  const setActiveTool = useUIStore((s) => s.setActiveTool)
  const pendingDrillPoints = useUIStore((s) => s.pendingDrillPoints)
  const clearDrillPoints = useUIStore((s) => s.clearDrillPoints)
  const load = useFormDefaultsStore((s) => s.load)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const units = useWorkpieceStore((s) => s.units)

  const defaultTool = tools[0]
  const [form, setForm] = useState<DrillFormState>(() => editOp ? {
    toolId: editOp.toolId, drillMode: editOp.drillMode,
    depthMM: editOp.depthMM, depthPercent: editOp.depthPercent, stepDownMM: editOp.stepDownMM, stepDownManual: editOp.stepDownManual ?? false,
    // Legacy ops stay on stock top — see PocketForm.
    startFrom: editOp.startFrom ?? { mode: 'stock' as const },
  } : { ...mergeWithDefaults(load('drill'), drillFormDefaults(defaultTool, thicknessMM), tools), startFrom: { mode: 'auto' as const }, stepDownManual: false })
  const { generating, errorMsg, generate } = useBatchGenerate('drill', 'drill')
  const session = useSessionOps()

  // Auto-enter/exit drill-placing mode based on selected mode
  useEffect(() => {
    if (editOp) return
    if (form.drillMode === 'peck') {
      setActiveTool('drill')
    } else {
      setActiveTool('select')
      clearDrillPoints()
    }
  }, [form.drillMode]) // eslint-disable-line react-hooks/exhaustive-deps

  // Helical bores with the side of the tool — see HELICAL_TOOL_TYPES.
  const helicalTools = toolsOfType(tools, HELICAL_TOOL_TYPES)
  const drillTools = form.drillMode === 'helical' ? helicalTools : tools

  // The two modes keep SEPARATE tool selections. Switching to helical with a drill bit
  // selected would otherwise leave the dropdown pointing at a tool it no longer lists, so
  // it re-points to an end mill — but the drill bit is the right answer for peck, and
  // having to re-pick it on the way back is the same annoyance in reverse. So the peck
  // choice is parked on the way out and restored on the way back. Step-down rides on the
  // tool, so it is re-seeded with it. Runs on mount too, which covers an op loaded with a
  // tool its mode doesn't accept.
  const peckToolIdRef = useRef(form.toolId)
  useEffect(() => {
    const id = form.drillMode === 'helical'
      ? pickToolId(form.toolId, helicalTools)
      : (pickToolId(peckToolIdRef.current, tools) || form.toolId)
    if (form.drillMode === 'helical') peckToolIdRef.current = form.toolId
    if (id === form.toolId) return
    const t = tools.find((x) => x.id === id)
    setForm((f) => ({ ...f, toolId: id, ...(t ? { stepDownMM: seedStepDownMM(t), stepDownManual: false } : {}) }))
  }, [form.drillMode]) // eslint-disable-line react-hooks/exhaustive-deps

  const selectedTool = tools.find((t) => t.id === form.toolId)

  // Every circle in every selected path, kept grouped BY path: one operation per
  // path, boring all of that path's holes. A path is not one hole — a pinion's pin
  // ring is eight circles under one id — and the op stays tied to its path so a hole
  // that moves takes its drilling with it.
  //
  // Walked in PICK ORDER, not z-order: operations are cut in the order they were created
  // (see cam/startOptimizer), so clicking circle 1, then 2, then 3 drills them 1, 2, 3.
  // Within ONE path the holes keep the order the outline gives them and the travel
  // optimizer is free to re-order them — a pin ring was selected as a ring, not as eight
  // separate picks, so there is no order of the user's to honour there.
  //
  // A DRAG BOX's selection is re-ordered by where each HOLE lies, one path at a time
  // (`locationOrder`'s `singly`). The box's order placed whole objects, and a part's holes
  // are in the part's DXF block — so each part's holes came out in file order, zigzagging
  // across the part, and the program wandered. A pick-order selection keeps the picks.
  const selectionHoles = useMemo(() => {
    const byId = new Map(paths.map((p) => [p.id, p]))
    const found = selectedIds
      .flatMap((id) => { const p = byId.get(id); return p ? [p] : [] })
      .flatMap((p) => {
        const holes = extractCircles(p)
        return holes.length > 0 ? [{ path: p, holes }] : []
      })
    if (selectedIds !== locationSelection || found.length < 2) return found
    const at = new Map(found.map((h) => [h.path.id, h]))
    return locationOrder(found.map((h) => h.path.id), paths, useWorkpieceStore.getState(), true)
      .flatMap((id) => { const h = at.get(id); return h ? [h] : [] })
  }, [paths, selectedIds, locationSelection])
  const selectedHoles = editOp ? [] : selectionHoles
  const holeCount = selectedHoles.reduce((n, g) => n + g.holes.length, 0)

  // Editing covers every operation created by the same Generate click — drilling the
  // holes of five selected paths at once is one decision, so changing the depth or the
  // tool afterwards is one edit. See ProfileForm; `batchOf` is the shared rule.
  const editBatch = editOp ? (batchOf(editOp, operations) as DrillOperation[]) : []

  // Which paths this batch drills, and which the selection would have it drill instead:
  // shift-click a circle in, shift-click one out, Regenerate to apply. Only paths with
  // circles take part — a selection with nothing round in it has no hole to bore.
  //
  // A PECK OPERATION WHOSE POINTS WERE PLACED BY HAND HAS NO SOURCE PATH, so the
  // selection has nothing to say about it: the whole batch has to be path-read before any
  // of this is live, or clicking a path would silently convert hand-placed points into
  // circle-drilling. Adding a point to those is the drill tool's job, not the selection's.
  const editPairs = editBatch.flatMap((op) => {
    const path = op.pathId ? pathIndex(paths).get(op.pathId) : undefined
    return path ? [{ op, path }] : []
  })
  const pathBatch = editBatch.length > 0 && editBatch.every((op) => !!op.pathId)
  const rev = reviseBatch(editPairs, (e) => e.path, pathBatch ? selectionHoles.map((h) => h.path) : [])
  const holesByPath = new Map(selectionHoles.map((h) => [h.path.id, h.holes]))
  const holesFor = (pathId: string) => holesByPath.get(pathId) ?? []
  const revisedCount = rev.keep.length + rev.add.length
  // Members clicked out in the path list stay in their own row there (ExcludedAfter); only
  // the ones taken out on the canvas join the removed rows at the end.
  const excludedIds = useExcludedPathIds()
  const dropRows = rev.drop.filter(({ path }) => !excludedIds.has(path.id))

  // The holes one op stored. `helicalHoles` is the list; the singular fields are what
  // an op saved before that list carries.
  function holesOf(op: DrillOperation): { cx: number; cy: number; radiusMM: number }[] | null {
    if (op.drillMode !== 'helical') return null
    if (op.helicalHoles?.length) return op.helicalHoles
    if (op.helicalCenterX === undefined) return null
    return [{
      cx: op.helicalCenterX, cy: op.helicalCenterY ?? 0,
      radiusMM: (op.helicalRadius ?? 0) + (tools.find((t) => t.id === op.toolId)?.diameterMM ?? 0) / 2,
    }]
  }
  // An edited batch may change mode only when every member is drilled from a path: the
  // holes are re-read from it in the new mode. Hand-placed peck points have no circle to
  // bore helically.
  const canSwitchMode = !editOp || pathBatch
  const switched = !!editOp && form.drillMode !== editOp.drillMode
  // Switched, the holes the new mode will read: the path's circles, not what the op stored.
  const editPath = editPairs.find((e) => e.op.id === editOp?.id)?.path
  const editCircles = switched && editPath ? extractCircles(editPath) : []
  const editHoles = !editOp ? null : switched ? (editCircles.length > 0 ? editCircles : null) : holesOf(editOp)
  const editHoleCount = editBatch.reduce((n, op) => n + (holesOf(op)?.length ?? op.points.length), 0)

  // See PocketForm: ops this session already generated are not cuts preceding themselves.
  const selfOpId = editOp?.id ?? session.firstLiveOpId()
  const startZ = useStartZ(form.startFrom, selectedHoles[0]?.path.d ?? '', 0, selfOpId)


  function handleToolChange(toolId: string) {
    const t = tools.find((x) => x.id === toolId)
    if (t) setForm((f) => ({ ...f, toolId, stepDownMM: seedStepDownMM(t), stepDownManual: false }))
  }

  function up<K extends keyof DrillFormState>(k: K, v: DrillFormState[K]) {
    setForm((f) => ({ ...f, [k]: v }))
  }

  function handleClose() {
    if (activeTool === 'drill') { setActiveTool('select'); clearDrillPoints() }
    onClose()
  }

  // Points are cleared after generating, so with no new points pending a re-Generate
  // updates the peck op this form created, reusing its stored points. Placing new
  // points switches back to creating a fresh operation.
  const sessionPeckOp = !editOp && form.drillMode === 'peck' && pendingDrillPoints.length === 0
    ? (operations.find((o) => o.id === session.liveOpId('peck')) as DrillOperation | undefined)
    : undefined

  // What Generate would write — also asked on every render, for whether it would change anything.
  function generateArgs(): FormGenerateArgs | null {
    if (!selectedTool) return null
    const tool = selectedTool
    const { toolId, depthMM, depthPercent, stepDownMM, stepDownManual, startFrom } = form
    // The holes of one path, read the way the form's mode reads them — one op per path.
    const pathItem = (path: ImportedPath, holes: CircleInfo[]): BatchItem => drillPathItem(path, holes, tool, form.drillMode)
    // A batch switched to the other mode re-reads each member's holes from its path in the
    // new mode — the same fields a new op of that mode gets, name included, on the same op.
    const kept = (op: DrillOperation): BatchItem => {
      const path = switched && op.pathId ? paths.find((p) => p.id === op.pathId) : undefined
      const holes = path ? extractCircles(path) : []
      if (path && holes.length > 0) {
        const it = pathItem(path, holes)
        return { ...it, op, fields: { ...it.fields, name: it.name } }
      }
      return { key: op.pathId ?? op.id, op, name: op.name, fields: {} }
    }

    let items: BatchItem[]
    let batchSession = session
    if (editOp) {
      // A batch the selection does not revise keeps every member — including hand-placed
      // peck points, which have no path to revise it by.
      items = rev.drop.length > 0 || rev.add.length > 0
        ? [...rev.keep.map((e) => kept(e.op)), ...rev.add.map((p) => pathItem(p, holesFor(p.id)))]
        : editBatch.map(kept)
    } else if (form.drillMode === 'helical' || (pendingDrillPoints.length === 0 && !sessionPeckOp)) {
      // Helical, or peck at the centre of every circle in the selection: one operation per
      // path, tied to it by `pathId`, so holes that move take their drilling with them.
      if (selectedHoles.length === 0) return null
      items = selectedHoles.map(({ path, holes }) => pathItem(path, holes))
    } else if (sessionPeckOp) {
      // No new points: Update regenerates the peck op this form made, on its own points.
      items = [{ key: 'peck', name: `Peck Drill (${tool.name}) ×${sessionPeckOp.points.length}`, fields: {} }]
    } else {
      // Points placed by hand are always a NEW operation — placing points after a Generate
      // starts a fresh set rather than rewriting the last one.
      items = [{
        key: 'peck', name: `Peck Drill (${tool.name}) ×${pendingDrillPoints.length}`,
        fields: { drillMode: 'peck', points: [...pendingDrillPoints] },
      }]
      batchSession = { ...session, liveOpId: () => undefined }
    }
    return {
      settings: { toolId, depthMM, depthPercent, stepDownMM, stepDownManual, startFrom },
      items, session: batchSession, editOp, dropIds: rev.drop.map((e) => e.op.id),
    }
  }

  async function handleGenerate() {
    const args = generateArgs()
    if (!args) return
    await generate(args, form)
    if (!editOp) clearDrillPoints()
  }

  // Peck accepts anything that can plunge, but only a drill bit leaves a proper hole — so
  // the warning names what the SELECTED tool will actually do rather than calling every
  // non-drill an end mill.
  const peckToolWarning = !selectedTool || selectedTool.type === 'drill' ? null
    : selectedTool.type === 'endmill' ? 'Peck drilling with an end mill — it must be centre-cutting to plunge.'
    : selectedTool.type === 'ballnose' ? 'Peck drilling with a ball nose — leaves a round-bottomed hole.'
    : selectedTool.type === 'taper' ? 'Peck drilling with a taper — cuts a round-bottomed cone, not a straight-walled hole.'
    : 'Peck drilling with a V-bit — cuts a cone, not a straight-walled hole.'
  const isDrillTool = selectedTool?.type === 'drill'
  const peckReady = editOp ? (switched ? pathBatch : editBatch.some((op) => op.points.length > 0))
    : pendingDrillPoints.length > 0 || !!sessionPeckOp || selectedHoles.length > 0
  const helicalReady = editOp ? (switched ? pathBatch : editBatch.some((op) => !!holesOf(op))) : selectedHoles.length > 0
  const canGenerate = !!selectedTool && !generating && form.depthMM > 0 &&
    ((form.drillMode === 'peck' && peckReady) || (form.drillMode === 'helical' && helicalReady && !isDrillTool))
  const peckFromCircles = form.drillMode === 'peck' && !editOp
    && pendingDrillPoints.length === 0 && !sessionPeckOp && selectedHoles.length > 0
  const updating = !editOp && (form.drillMode === 'peck'
    ? !!sessionPeckOp || (peckFromCircles && selectedHoles.every(({ path }) => session.liveOpId(path.id)))
    : selectedHoles.length > 0 && selectedHoles.every(({ path }) => session.liveOpId(path.id)))

  const autoStepMM = useAutoStepDownMM(selectedTool, form.stepDownMM, form.depthMM)

  return (
    <FormShell title={editOp ? `Edit Drill${editBatch.length > 1 ? ` — ${editBatch.length} paths` : ''}` : 'New Drill'} onClose={handleClose}>
      {/* Mode toggle — read-only when editing hand-placed points */}
      <div>
        <div className="block text-section uppercase text-tertiary mb-1">Mode</div>
        <div className="flex gap-1">
          {(['peck', 'helical'] as const).map((m) => (
            <button key={m} aria-pressed={form.drillMode === m} onClick={() => { if (canSwitchMode && m !== form.drillMode) up('drillMode', m) }}
              title={canSwitchMode ? undefined : 'Hand-placed points have no circle to bore helically'}
              className={[
                'flex-1 py-1 text-body rounded border transition-colors capitalize',
                form.drillMode === m
                  ? 'bg-inverse border-tint-select-fg text-on-inverse'
                  : 'bg-raised border-strong text-tertiary hover:text-primary',
                canSwitchMode ? '' : 'opacity-60 cursor-default',
              ].join(' ')}>
              {m === 'peck' ? 'Peck at Points' : 'Helical (Circle)'}
            </button>
          ))}
        </div>
      </div>

      {/* Peck: auto-placing — just show count + clear */}
      {form.drillMode === 'peck' && (
        <div>
          <div className="block text-section uppercase text-tertiary mb-1">Drill Points</div>
          {editOp ? (
            <p className="text-body text-secondary bg-raised rounded px-2 py-1">
              {editHoleCount} stored point{editHoleCount !== 1 ? 's' : ''}
              {editBatch.length > 1 ? ` on ${editBatch.length} paths` : ''}
            </p>
          ) : pendingDrillPoints.length > 0 ? (
            <div className="flex items-center gap-2">
              <span className="text-body text-secondary">
                {pendingDrillPoints.length} point{pendingDrillPoints.length !== 1 ? 's' : ''}
              </span>
              <button onClick={clearDrillPoints} className="p-0.5 rounded hover:bg-hover text-secondary hover:text-secondary">
                <X size={ICON.xs} />
              </button>
            </div>
          ) : sessionPeckOp ? (
            <p className="text-label text-secondary">
              {sessionPeckOp.points.length} point{sessionPeckOp.points.length !== 1 ? 's' : ''} in the generated operation — Update regenerates them, or click the canvas to start a new set.
            </p>
          ) : peckFromCircles ? (
            <p className="text-label text-secondary">
              {holeCount} hole centre{holeCount !== 1 ? 's' : ''} from {selectedHoles.length === 1 ? selectedHoles[0].path.name : `${selectedHoles.length} selected paths`} — or click the canvas to place points instead.
            </p>
          ) : (
            <p className="text-label text-secondary">Click on the canvas to place drill points — a click near a circle uses its centre.</p>
          )}
          {peckToolWarning && (
            <p className="text-label text-warn mt-1 flex items-center gap-1">
              <AlertCircle size={ICON.xs} /> {peckToolWarning}
            </p>
          )}
        </div>
      )}

      {/* Helical: list all selected circles */}
      {form.drillMode === 'helical' && (
        <div>
          <div className="block text-section uppercase text-tertiary mb-1">
            Source Circles {!editOp && holeCount > 0 && <span className="normal-case text-tertiary">
              ({holeCount} hole{holeCount !== 1 ? 's' : ''}{selectedHoles.length > 1 ? ` on ${selectedHoles.length} paths — one operation each` : ''})
            </span>}
          </div>
          {editOp && editHoles ? (
            <div className="text-body text-primary bg-raised rounded px-2 py-1 space-y-0.5">
              <div>
                {editHoleCount} hole{editHoleCount !== 1 ? 's' : ''}
                {editBatch.length > 1 ? ` on ${editBatch.length} paths` : `, Ø${fmtLen(editHoles[0].radiusMM * 2, units)}`}
              </div>
              {editBatch.length === 1 && editHoles.length === 1
                ? <div>Center: ({fmtLen(editHoles[0].cx, units, 1)}, {fmtLen(editHoles[0].cy, units, 1)})</div>
                : <div className="text-tertiary text-label">Re-read from the source path{editBatch.length > 1 ? 's' : ''} on every regenerate.</div>}
            </div>
          ) : selectedHoles.length > 0 ? (
            // The circles themselves are listed just above the Generate button, where every
            // form keeps its path list; the button stays at the foot however long it is.
            null
          ) : (
            <p className="text-body text-warn flex items-center gap-1">
              <AlertCircle size={ICON.sm} /> Select one or more circular paths first
            </p>
          )}
          {helicalTools.length === 0 && (
            <p className="text-label text-warn mt-1 flex items-center gap-1">
              <AlertCircle size={ICON.xs} /> Helical drilling needs an end mill — add one in the Tool Library.
            </p>
          )}
        </div>
      )}

      <DepthField depthMM={form.depthMM} percent={form.depthPercent} onDepth={(mm, pct) => setForm((f) => ({ ...f, depthMM: mm, depthPercent: pct }))}
        maxDepthMM={selectedTool?.maxDepthMM} startZMM={startZ.zMM} />
      <StartRow brief value={form.startFrom} onChange={(v) => up('startFrom', v)} resolved={startZ} opId={selfOpId} />
      <ToolSection id="drill-tool" feedsOf={editOp && selectedTool && { op: editOp, tool: selectedTool }} title="Tool" pickerId="drill-tool-pick"
        picker={<ToolPicker id="drill-tool-pick" tools={drillTools} value={form.toolId} onChange={handleToolChange} />}
        values={!selectedTool ? [] : [
          stepDownValue({ valueMM: form.stepDownMM, manual: form.stepDownManual, autoMM: autoStepMM, freshMM: seedStepDownMM(selectedTool), units, onManual: (v) => up('stepDownManual', v), onStep: (v) => up('stepDownMM', v) }),
        ]}>
        <StepDownField stepDownMM={form.stepDownMM} onStep={(v) => up('stepDownMM', v)}
          autoMM={autoStepMM} manual={form.stepDownManual} onManual={(v) => up('stepDownManual', v)} />
      </ToolSection>
      <FormError msg={errorMsg} />
      <OpSummary />
      {/* Helical, new: the selected circles, in cut order. */}
      {!editOp && form.drillMode === 'helical' && (
        <PathListSection count={selectedHoles.length} toggle>
          {selectedHoles.map(({ path, holes }, hi) => {
            // Every subpath of one path is one operation, so the sizes it spans
            // matter: a set that mixes diameters bores each at its own radius.
            const dias = [...new Set(holes.map((h) => +(h.radiusMM * 2).toFixed(2)))]
            const r0 = Math.max(0, holes[0].radiusMM - (selectedTool?.diameterMM ?? 0) / 2)
            return (
              <HoleRow key={path.id} pathId={path.id}>
                <div className="flex items-center gap-1.5">
                  {/* Cut order — the order the paths were picked in. */}
                  {selectedHoles.length > 1 && (
                    <span className="flex-shrink-0 tabular-nums text-tertiary">{hi + 1}.</span>
                  )}
                  <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: path.color }} />
                  {path.name}
                  {holes.length > 1 && <span className="text-tertiary text-label">×{holes.length}</span>}
                </div>
                <div className="text-tertiary text-label mt-0.5">
                  Hole Ø {dias.length === 1 ? fmtLen(holes[0].radiusMM * 2, units) : dias.map((v) => fmtLen(v, units)).join(', ')}
                  {r0 > 0 ? ` · Toolpath Ø ${fmtLen(r0 * 2, units)}` : ' · center-drill (tool wider than hole)'}
                </div>
              </HoleRow>
            )
          })}
        </PathListSection>
      )}
      {/* Which paths this batch bores, and what the selection would change about that.
          Above the button, where every other form puts its path list. */}
      {editOp && rev.keep.length + rev.add.length + rev.drop.length > 0 && (
        <PathListSection count={revisedCount} toggle listed={dropRows.map(({ path }) => path.id)}>
          {rev.keep.map(({ op, path }, i) => (
            <PathChip key={path.id} path={path} index={revisedCount > 1 ? i + 1 : undefined}
              label={`×${holesOf(op)?.length ?? op.points.length}`} />
          ))}
          {/* After the kept members, which is where reviseBatchPaths splices them in. */}
          {rev.add.map((p, i) => (
            <PathChip key={p.id} path={p} state="added" index={revisedCount > 1 ? rev.keep.length + i + 1 : undefined}
              label={`×${holesFor(p.id).length}`} />
          ))}
          {dropRows.map(({ op, path }) => (
            <PathChip key={path.id} path={path} state="removed" label={`×${holesOf(op)?.length ?? op.points.length}`} />
          ))}
          {pathBatch && <PathRevisionHint added={rev.add.length} removed={rev.drop.length} />}
        </PathListSection>
      )}
      <GenerateBtn
        disabled={!canGenerate}
        generating={generating}
        onClick={handleGenerate}
        label={generateLabel(!!editOp, updating)}
        reason={generateReason(generateArgs())}
      />
    </FormShell>
  )
}

// One helical hole in the new-batch list: the PathChip look with its sizes underneath, and
// the same click to take it out of the selection (see PathListSection).
function HoleRow({ pathId, children }: { pathId: string; children: React.ReactNode }) {
  const toggle = usePathToggle(pathId)
  return (<>
    <div className={`text-body text-primary bg-raised rounded px-2 py-1 ${toggle.className}`}
      {...toggle.props}>
      {children}
    </div>
    <ExcludedAfter id={pathId} />
  </>)
}
