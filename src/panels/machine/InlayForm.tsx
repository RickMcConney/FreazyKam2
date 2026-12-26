// ─── Inlay form ───────────────────────────────────────────────────────────────
import { writesReason } from '../../ops/batchGenerate'
import { FormShell, PathChip, PathListSection, StepDownField, GenerateBtn, useSessionOps, pickToolId, LengthInput, FormError, FormNotice, useGenerateError, ToggleRow, CheckRow, ToolSection, inSteps, defaultsFor, onOff, stepDownValue, noteCls, StepoverField, OpSummary } from './shared'
import { FLOOR_STRATEGIES, FLOOR_STRATEGY_LABEL, FLOOR_STRATEGY_NOTES, newOpForm } from '../../ops/opDefaults'
import InfoPopover from '../../components/InfoPopover'
import { ToolPicker } from './ToolPicker'
import { useState } from 'react'
import { ICON } from '../../theme'
import { AlertCircle } from 'lucide-react'
import { useToolStore, type Tool } from '../../store/toolStore'
import { useToolpathStore, INLAY_NO_FINISH, type InlayOperation } from '../../store/toolpathStore'
import { useFormDefaultsStore } from '../../store/formDefaultsStore'
import { usePathsStore } from '../../store/pathsStore'
import { useSelectedPaths } from '../../store/pathsStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { effectiveStepDownMM, seedStepDownMM } from '../../cam/feeds'
import { includedAngleDeg, isVCutter } from '../../cam/geom'
import { groupPathsByContainment, skipOpenPaths, skippedOpenMsg } from '../../ops/containment'
import { useRegionPicking } from './useRegionPicking'
import { DEFAULT_V_FLOOR_STEP_MM, vFloorRidgeMM } from '../../cam/inlay'
import { runInlayGenerate, inlayEditGroup, inlaySettingFields, type InlaySettings } from '../../tools/inlayRun'
import { inlayTools, inlayFormDefaults } from '../../ops/opDefaults'

type InlayFormState = InlaySettings


const CUTOUT_HELP = `Draws a path round the plug — its own outline for one shape, a band round all of them for lettering — clears everything inside it to the plug depth, and adds an outside Profile on it right through the stock to cut the piece free.

That profile is an ordinary operation: open it to add tabs or change its depth. The path is redrawn on every Generate. For a boundary of your own, draw it round the plug, select both and use Invert.`

/** The two boxes, one open at a time (ToolSection `oneOf`). */
const TOOL_BOXES = ['inlay-clearing', 'inlay-finishing'] as const

export function InlayForm({ onClose, editOp }: { onClose: () => void; editOp?: InlayOperation }) {
  // Individual selectors, not whole-store destructuring — see DrillForm.
  const tools = useToolStore((s) => s.tools)
  const paths = usePathsStore((s) => s.paths)
  // Open paths are left out rather than failing the inlay they land in — see skipOpenPaths.
  const { closed: selPaths, skipped: skippedOpen } = skipOpenPaths(useSelectedPaths())
  // Region picking, as in the Pocket form: a click inside an area that separate lines
  // enclose makes a closed path of it to inlay — see useRegionPicking.
  useRegionPicking('inlay')
  const operations = useToolpathStore((s) => s.operations)
  const load = useFormDefaultsStore((s) => s.load)
  const save = useFormDefaultsStore((s) => s.save)
  const autoFeedEnabled = useWorkpieceStore((s) => s.autoFeedEnabled)
  const units = useWorkpieceStore((s) => s.units)

  // An inlay only fits if both halves are cut with a known wall and a flat floor, so both
  // lists are strict — no fallback to the whole library when one comes up empty. Roughing
  // clears the socket / frees the plug: end mills only, since a ball nose leaves a
  // scalloped floor for the plug to bottom on and a drill can't clear at all. The finish
  // tool cuts the WALL, and there are exactly two wall shapes the fit maths knows: sloped
  // (V-bit) and flat (end mill).
  const { vbits, endmills, finishers } = inlayTools(tools)
  const defaultVbit = vbits[0] ?? finishers[0]
  const defaultEndmill = endmills[0]

  const [form, setForm] = useState<InlayFormState>(() => {
    const base = editOp ? {
    vbitToolId: editOp.vbitToolId, pocketToolId: editOp.pocketToolId,
    pocketDepthMM: editOp.pocketDepthMM,
    stepDownMM: editOp.stepDownMM, stepDownManual: editOp.stepDownManual ?? false, stepoverPercent: editOp.stepoverPercent,
    glueLineMM: editOp.glueLineMM, clearanceMM: editOp.clearanceMM,
    vFloorStepMM: editOp.vFloorStepMM ?? DEFAULT_V_FLOOR_STEP_MM,
    floorStrategy: editOp.floorStrategy ?? 'raster',
    role: editOp.role, rampIn: editOp.rampIn ?? false, mirrorX: editOp.mirrorX ?? false,
    invert: false,
    cutout: !!editOp.bandId,
  } : { ...newOpForm(load('inlay'), inlayFormDefaults(defaultVbit, defaultEndmill), tools), invert: false }
    // "None" is an explicit choice, not a stale id — never coerce it to a real tool.
    return { ...base,
      pocketToolId: pickToolId(base.pocketToolId, endmills),
      vbitToolId: base.vbitToolId === INLAY_NO_FINISH
        ? INLAY_NO_FINISH
        : (pickToolId(base.vbitToolId, finishers) || INLAY_NO_FINISH) }
  })
  const [generating, setGenerating] = useState(false)
  const [errorMsg, reportError, clearError] = useGenerateError()

  // Finish = "None": roughing tool only, no separate wall-finish pass. Female → flat-walled
  // pocket; male → flat-walled plug freed by the roughing bit. One operation, no pairing.
  const finishIsNone = form.vbitToolId === INLAY_NO_FINISH
  const vbitTool = finishIsNone ? null : tools.find((t) => t.id === form.vbitToolId)
  const pocketTool = tools.find((t) => t.id === form.pocketToolId)
  const editBoundary = editOp ? paths.find((p) => p.id === editOp.pathId) : null
  const editGroup = editOp && editBoundary ? inlayEditGroup(editOp, paths) : null
  const groups = editGroup ? [editGroup] : groupPathsByContainment(selPaths, { invert: form.invert })
  // Nested outlines alternate solid/hole, so a selection that nests has two valid readings
  // and only the user knows which wood is meant to end up as the plug. Once inverted the
  // row has to stay up whatever the grouping looks like, or there is no way back.
  const nested = form.invert || groups.some((g) => g.islands.length > 0)
  const session = useSessionOps()

  // Session key includes role and pair/solo structure: a female and male op for the same
  // shape is a legit paired workflow, so each role keeps its own. Toggling "None — roughing
  // only" changes the op count, so it makes fresh ops — in place of the other kind's.
  const prefixOf = (solo: boolean) => `${form.role}:${solo ? 'solo' : 'pair'}:`
  const keyPrefix = prefixOf(finishIsNone), otherPrefix = prefixOf(!finishIsNone)
  const groupKey = (boundaryId: string) => `${keyPrefix}${boundaryId}`
  // Ops this form session made, for the SAME role and pairing, from paths still selected.
  // The role has to match: generating a female and then a male for one shape is the normal
  // paired workflow, and those must not read as each other's leftovers.
  const selectedIds = new Set(selPaths.map((p) => p.id))
  const sessionOps = editOp ? [] : session.liveEntries()
    .filter((e) => e.key.startsWith(keyPrefix) && selectedIds.has(e.key.slice(keyPrefix.length)))
  // Boundaries this session already covers that the current grouping no longer has —
  // inverting turns every boundary into an island and vice versa, so the whole set is
  // replaced rather than left behind as a second, contradictory pair of operations.
  // So is the same inlay made with the finishing tool and now without it, or the other way
  // round: left behind, the shape was cut twice.
  const staleOps = [
    ...sessionOps.filter((e) => !groups.some((g) => g.boundary.id === e.key.slice(keyPrefix.length))),
    ...(editOp ? [] : session.liveEntries().filter((e) => e.key.startsWith(otherPrefix) && selectedIds.has(e.key.slice(otherPrefix.length)))),
  ]
  // Both phases of a stale pair go: they are one operation to the user.
  const staleDeleteIds = staleOps.flatMap((e) => {
    const op = operations.find((o) => o.id === e.opId) as InlayOperation | undefined
    return op?.linkedOpId ? [e.opId, op.linkedOpId] : [e.opId]
  })
  const updating = !editOp && groups.length > 0 && groups.every(({ boundary }) => {
    const firstId = session.liveOpId(groupKey(boundary.id))
    if (!firstId) return false
    if (finishIsNone) return true
    const first = operations.find((o) => o.id === firstId) as InlayOperation | undefined
    return !!first?.linkedOpId && operations.some((o) => o.id === first.linkedOpId)
  })

  function up<K extends keyof InlayFormState>(k: K, v: InlayFormState[K]) {
    setForm((f) => ({ ...f, [k]: v }))
  }

  function handleGenerate() {
    clearError()
    if (groups.length === 0 || !pocketTool || (!vbitTool && !finishIsNone)) return
    setGenerating(true)

    void runInlayGenerate({
      form, groups, selPaths, editOp, editBoundary, vbitTool, pocketTool, finishIsNone,
      session, groupKey, staleOps, staleDeleteIds, reportError,
      onDone: () => { setGenerating(false); save('inlay', form) },
    })
  }

  // Whether a Regenerate would change either half. A male with a cut-out also makes and cuts the
  // outline's own Profile, which these two do not say, and a new inlay is always worth making:
  // left undefined, the button stays on.
  const reason = !editOp || form.cutout ? undefined
    : editOp.bandId ? 'settings' as const
    : writesReason([editOp.id, ...(editOp.linkedOpId ? [editOp.linkedOpId] : [])].map((opId) => ({ opId, fields: inlaySettingFields(form, vbitTool) })))

  const canGenerate = groups.length > 0 && (!!vbitTool || finishIsNone) && !!pocketTool && !generating && form.pocketDepthMM > 0
  const isMale = editOp ? editOp.role === 'male' : form.role === 'male'

  const fresh = inlayFormDefaults(vbitTool ?? defaultVbit, pocketTool) as InlayFormState
  const toDefault = defaultsFor<InlayFormState>(form, fresh, up)
  const vWalls = !!vbitTool && isVCutter(vbitTool)
  const autoStepMM = autoFeedEnabled && pocketTool ? effectiveStepDownMM(pocketTool, form.stepDownMM, form.pocketDepthMM) : null
  // How far apart the V-bit's loops run in the socket corners the end mill cannot reach, and
  // the ridge that leaves — against the glue gap, since a ridge under it cannot touch the plug.
  const vFloor = vWalls && !isMale
  const ridgeMM = vFloor ? vFloorRidgeMM(form.vFloorStepMM, Math.tan((includedAngleDeg(vbitTool) / 2) * Math.PI / 180)) : 0

  // Either half's row opens this form, and it shows both halves' feeds.
  const feedsOf = (phase: InlayOperation['phase'], tool: Tool | null | undefined) => {
    const madeId = session.liveOpId(groupKey(groups[0]?.boundary.id ?? ''))
    const main = editOp ?? operations.find((o): o is InlayOperation => o.id === madeId && o.type === 'inlay')
    const op = main?.phase === phase ? main : operations.find((o) => o.id === main?.linkedOpId)
    return op?.type === 'inlay' && op.phase === phase && tool ? { op, tool } : undefined
  }

  const clearing = (
    <ToolSection id="inlay-clearing" oneOf={TOOL_BOXES} feedsOf={feedsOf('endmill', pocketTool)} title="Clearing" pickerId="inlay-clearing-tool"
      picker={<ToolPicker id="inlay-clearing-tool"
        tools={endmills}
        value={form.pocketToolId}
        onChange={(id) => {
          const t = tools.find((x) => x.id === id)
          if (t) { up('stepDownMM', seedStepDownMM(t)); up('stepDownManual', false) }
          up('pocketToolId', id)
        }}
        emptyText="No end mill — add one in the Tool Library" />}
      values={!pocketTool ? [] : [
        { label: 'Strategy', value: FLOOR_STRATEGY_LABEL[form.floorStrategy], short: FLOOR_STRATEGY_LABEL[form.floorStrategy], changed: toDefault('floorStrategy', (v) => FLOOR_STRATEGY_LABEL[v]) },
        { label: 'Stepover', value: `${form.stepoverPercent}%`, short: `${form.stepoverPercent}% stepover`, changed: toDefault('stepoverPercent', (v) => `${v}%`) },
        inSteps(stepDownValue({ valueMM: form.stepDownMM, manual: form.stepDownManual, autoMM: autoStepMM, freshMM: fresh.stepDownMM, units, onManual: (v) => up('stepDownManual', v), onStep: (v) => up('stepDownMM', v) })),
        { label: 'Ramp In', value: onOff(form.rampIn), changed: toDefault('rampIn', onOff) },
      ]}>
      {/* How the end mill clears: the socket floor (female) or the background, counters and
          holes round the plug (male) — every inlay pocket goes through cam/inlay pocketFloor,
          as the flat-bottomed V-carve's floor does. */}
      <div>
        <ToggleRow label="Clearing Strategy" options={FLOOR_STRATEGIES} value={form.floorStrategy}
          onChange={(v) => up('floorStrategy', v)} />
        <p className={`${noteCls} mt-0.5`}>{FLOOR_STRATEGY_NOTES[form.floorStrategy]}</p>
      </div>
      <StepoverField id="inlay-stepover" percent={form.stepoverPercent} onPercent={(v) => up('stepoverPercent', v)}
        minPct={10} maxPct={90} toolDiaMM={pocketTool?.diameterMM} />
      <StepDownField stepDownMM={form.stepDownMM} onStep={(v) => up('stepDownMM', v)} minMM={0.1}
        autoMM={autoStepMM} manual={form.stepDownManual} onManual={(v) => up('stepDownManual', v)} />
      {/* Angled/helical entry on clearing pockets and end-mill wall passes */}
      <CheckRow id="inlay-ramp-in" checked={form.rampIn} onChange={(v) => up('rampIn', v)}
        label="Ramp In" hint="2× dia, 50% feed" />
    </ToolSection>
  )

  const finishing = (
    <ToolSection id="inlay-finishing" oneOf={TOOL_BOXES} feedsOf={feedsOf('vbit', vbitTool)} title="Finishing" pickerId="inlay-finishing-tool"
      picker={<>
        {/* None skips the wall pass — the clearing bit alone forms the socket / plug walls. */}
        <ToolPicker id="inlay-finishing-tool"
          tools={finishers}
          value={form.vbitToolId}
          onChange={(id) => up('vbitToolId', id)}
          none={{ value: INLAY_NO_FINISH, label: 'None — clearing tool only' }} />
        {vbitTool?.type === 'taper' && (
          /* Measured with scripts/inlay-fit.mts: the plug always seats (no interference),
             but the tip ball rounds the foot of the PLUG wall while the socket's own
             rounding sits at its deep end — so the two do not meet at the finished face.
             A V-bit's cone is its own mirror image and closes completely. */
          <p className="text-label text-warn mt-0.5">
            Leaves a hairline gap at the finished face. A V-bit closes fully.
          </p>
        )}
      </>}
      values={[
        ...(vFloor ? [{ label: 'Stepover', value: fmtLen(form.vFloorStepMM, units, 2), changed: toDefault('vFloorStepMM', (v) => fmtLen(v, units, 2)) }] : []),
        vWalls ? { label: 'Slope', value: `${includedAngleDeg(vbitTool)}°`, short: `${includedAngleDeg(vbitTool)}° walls` } : { label: 'Shape', value: 'Flat', short: 'Flat walls' },
      ]}>
      <p className={noteCls}>
        {!vbitTool ? 'No wall pass: flat walls left by the clearing tool, corners at its radius.'
          : vbitTool.type === 'taper' ? `Taper: ${vbitTool.vbitAngleDeg ?? 5}° per side, Ø${fmtLen(vbitTool.diameterMM, units)} tip (set on tool). Sloped walls, rounded at the foot; the gap at the face is up to the tip's radius.`
          : vWalls ? `V-bit angle: ${includedAngleDeg(vbitTool)}° (set on tool). Sloped walls.`
          : `End mill: flat walls, corners rounded to Ø${fmtLen(vbitTool.diameterMM, units)}.`}
        {' '}Use the same tool for both halves.
      </p>
      {vFloor && (
        <div>
          <label htmlFor="inlay-vfloor-step" className="block text-section uppercase text-tertiary mb-1">V-bit Stepover</label>
          <LengthInput id="inlay-vfloor-step" valueMM={form.vFloorStepMM} minMM={0.01} maxMM={5} stepMM={0.05}
            onChangeMM={(v) => up('vFloorStepMM', v)} />
          <p className={`${noteCls} mt-0.5`}>Leaves ridges {fmtLen(ridgeMM, units, 2)} high in tight corners.</p>
        </div>
      )}
    </ToolSection>
  )

  return (
    <FormShell title={editOp ? `Edit Inlay (${editOp.role})` : 'New Inlay'} onClose={onClose}>
      {groups.length === 0 && (
        <p className="text-body text-warn flex items-center gap-1"><AlertCircle size={ICON.sm} /> Select a closed path first</p>
      )}
      {/* WHAT TO CUT comes first: which half decides the fields below it. */}
      {!editOp && (
        <ToggleRow label="Half" options={['female', 'male'] as const} value={form.role} onChange={(v) => up('role', v)}
          labels={{ female: 'Female (socket)', male: 'Male (plug)' }} />
      )}
      {/* Which half of a nested selection is the plug. Same grouping flip as Invert Pocket:
          nested outlines alternate solid/hole, so a field with a design inside it can be
          read either way and only the user knows which wood is meant to show. */}
      {!editOp && nested && (
        <CheckRow id="inlay-invert" checked={form.invert} onChange={(v) => up('invert', v)}
          label="Invert" hint={form.invert ? 'plug: the inner shapes' : 'plug: the field around them'} />
      )}
      {isMale && (
        <CheckRow id="inlay-mirror" checked={form.mirrorX} onChange={(v) => up('mirrorX', v)}
          label="Mirror" hint="flip for asymmetric shapes" />
      )}
      {isMale && (
        <div className="flex items-center gap-1.5">
          <CheckRow id="inlay-cutout" checked={form.cutout} onChange={(v) => up('cutout', v)}
            label="Cut-out Outline" hint="frees the plug" />
          <InfoPopover text={CUTOUT_HELP} />
        </div>
      )}
      <div>
        <label htmlFor="inlay-inlay-depth" className="block text-section uppercase text-tertiary mb-1">Inlay Depth</label>
        <LengthInput id="inlay-inlay-depth" valueMM={form.pocketDepthMM} minMM={0.5} stepMM={0.5}
          onChangeMM={(v) => up('pocketDepthMM', v)} />
      </div>
      {/* The fit, which belongs to both tools */}
      <div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="inlay-glue-gap" className="block text-section uppercase text-tertiary mb-1">Glue Gap</label>
            <LengthInput id="inlay-glue-gap" valueMM={form.glueLineMM} minMM={0} stepMM={0.05}
              onChangeMM={(v) => up('glueLineMM', v)} />
          </div>
          <div>
            <label htmlFor="inlay-clearance" className="block text-section uppercase text-tertiary mb-1">Clearance</label>
            <LengthInput id="inlay-clearance" valueMM={form.clearanceMM} minMM={-1} maxMM={1} stepMM={0.05}
              onChangeMM={(v) => up('clearanceMM', v)} />
          </div>
        </div>
        {vFloor && ridgeMM > form.glueLineMM + 1e-9 && (
          <p className="text-label text-warn mt-0.5">
            The V-bit leaves ridges {fmtLen(ridgeMM, units, 2)} high. Increase Glue Gap above this
            {/* With no gap at all, no step is small enough. */}
            {form.glueLineMM > 0 ? ', or reduce its Stepover' : ''}.
          </p>
        )}
      </div>
      {/* In cutting order (tools/inlayRun). */}
      {clearing}
      {finishing}
      {!editOp && <FormNotice msg={skippedOpenMsg(skippedOpen, 'an inlay')} />}
      <FormError msg={errorMsg} />
      <OpSummary />
      {/* Above the button — see PathListSection. Islands keep their label because that
          is a real distinction; nothing else needs one. */}
      <PathListSection count={groups.reduce((n, g) => n + 1 + g.islands.length + (isMale && g.field ? 1 : 0), 0)}
        toggle={!editOp}>
        {groups.map(({ boundary, islands, field }) => (
          <div key={boundary.id} className="space-y-0.5">
            <PathChip path={boundary} />
            {islands.map((p) => <PathChip key={p.id} path={p} label="island" />)}
            {/* The male clears the wood between the plug and this path; the female never
                machines outside its socket, so it plays no part there. */}
            {isMale && field && <PathChip path={field} label="field" />}
          </div>
        ))}
      </PathListSection>
      <GenerateBtn disabled={!canGenerate} generating={generating} onClick={handleGenerate} reason={reason}
        title={groups.length > 1 ? `Creates ${groups.length * (finishIsNone ? 1 : 2)} operations` : undefined}
        label={editOp
          ? `Regenerate ${editOp.role === 'female' ? 'Female' : 'Male'} Toolpath`
          : `${updating ? 'Update' : 'Generate'} ${form.role === 'female' ? 'Female' : 'Male'} Toolpath`} />
    </FormShell>
  )
}
