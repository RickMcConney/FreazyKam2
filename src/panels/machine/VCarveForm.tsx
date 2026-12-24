// ─── V-Carve form ────────────────────────────────────────────────────────────
import { generateReason, type FormGenerateArgs } from './batchGenerate'
import { FormShell, GenerateBtn, useSessionOps, StartRow, useStartZ, toolsOfType, pickToolId, LengthInput, StockDepthInput, FormError, FormNotice, useBatchGenerate, generateLabel, NoPathBanner, BatchPathList, StepDownField, CheckRow, ToggleRow, ToolSection, inSteps, defaultsFor, onOff, stepDownValue, noteCls, StepoverField, OpSummary } from './shared'
import { DEFAULT_V_FLOOR_STEP_MM, type FloorStrategy } from '../../cam/inlay'
import { ToolPicker } from './ToolPicker'
import { effectiveStepDownMM } from '../../cam/feeds'
import { seedStepDownMM } from '../../cam/feeds'
import { type StartFrom } from '../../cam/startHeight'
import { useState } from 'react'
import { ICON } from '../../theme'
import { AlertCircle } from 'lucide-react'
import { useToolStore } from '../../store/toolStore'
import { useToolpathStore, batchOf, clearsWithVbit, vcarvePartner, type VCarveOperation } from '../../store/toolpathStore'
import { useFormDefaultsStore, mergeWithDefaults } from '../../store/formDefaultsStore'
import { usePathsStore } from '../../store/pathsStore'
import { useSelectedPathsInOrder } from '../../store/pathsStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { includedAngleDeg, isVCutter, tipBallRadiusMM, toolProfileHeightMM, toolRadiusAtHeight, zPasses } from '../../cam/geom'
import { groupPathsByContainment, skipOpenPaths, skippedOpenMsg } from './containment'
import { reviseGroupBatch } from './reviseBatch'
import { clearingFirst } from '../operationsOrder'
import { useRegionPicking } from './useRegionPicking'
import { DEFAULT_CARVE_FINISH_MM, VCARVE_TOOL_TYPES, vcarveFormDefaults, FLOOR_STRATEGIES, FLOOR_STRATEGY_LABEL, FLOOR_STRATEGY_NOTES } from './opDefaults'

interface VCarveFormState {
  toolId: string
  maxDepthMM: number
  /** The depth as a % of the stock (BaseOperation.depthPercent); `maxDepthMM` follows it. */
  depthPercent?: number
  startFrom: StartFrom
  /** The end mill that clears the flat floor; '' = none, an ordinary V-carve; 'self' = the
   *  V-bit clears it, so there is no tool change. */
  clearToolId: string
  stepDownMM: number
  stepDownManual: boolean
  stepoverPercent: number
  /** The V-bit clears the floor the end mill cannot reach (narrow parts, inside corners).
   *  Off: it laps the walls only, and that floor keeps a ridge between them. */
  vFloorClear: boolean
  /** The spacing of those V-bit loops, mm. */
  vFloorStepMM: number
  /** How the end mill clears the floor; Auto picks the quicker per boundary. */
  floorStrategy: FloorStrategy
  /** The end mill ramps into each pass instead of plunging. */
  rampIn: boolean
  /** The V-bit steps down instead of taking the whole depth at once. Stored on the op as
   *  `carveStepMM` (0 = off) and `carveStepAuto`. */
  carveSteps: boolean
  carveStepMM: number
  carveStepManual: boolean
  /** FINISHING PASS — stored on the op as `carveFinishMM` (0 = off). */
  carveFinish: boolean
  carveFinishMM: number
}


/** The select value for "no clearing tool". */
const NO_CLEAR = ''
/** The select value for "the V-bit clears the floor itself" (kept by mergeWithDefaults). */
const CLEAR_SELF = 'self'
/** The V-bit floor step's range, mm. The top is not fixed: it is the bit's width at the
 *  carve's depth (see vFloorStepMaxMM), never less than this. It was a flat 1 mm, which
 *  ruled out the one-bit job that fills the carve with epoxy and does not care about the
 *  floor's ridges. */
const V_FLOOR_STEP_MIN_MM = 0.05
const V_FLOOR_STEP_MAX_FLOOR_MM = 1

/** The two boxes, one open at a time (ToolSection `oneOf`). */
const TOOL_BOXES = ['vcarve-vbit', 'vcarve-clearing'] as const

export function VCarveForm({ onClose, editOp: openedOp }: { onClose: () => void; editOp?: VCarveOperation }) {
  // Individual selectors, not whole-store destructuring — see DrillForm.
  const tools = useToolStore((s) => s.tools)
  const paths = usePathsStore((s) => s.paths)
  // PICK ORDER, not z-order: operations are cut in the order they were created
  // (see cam/startOptimizer), so the order the paths were clicked in IS the order the
  // machine will run them. Selecting three circles 1, 2, 3 cuts them 1, 2, 3.
  // Open paths are left out rather than failing the carve they land in — see skipOpenPaths.
  const { closed: selPaths, skipped: skippedOpen } = skipOpenPaths(useSelectedPathsInOrder())
  // Region picking, as in the Pocket form: a click inside an area that separate lines
  // enclose (a DXF's loose segments, a slot closed off by a line across its mouth) makes a
  // closed path of it to carve — see useRegionPicking.
  useRegionPicking('vcarve')
  const operations = useToolpathStore((s) => s.operations)
  // A flat-bottomed V-carve is two ops per boundary. The form is about the V-bit's half —
  // its settings are the batch's, and the boundaries are matched against it — so opening
  // the clearing half's row edits its V-bit half.
  const editOp = openedOp?.clearPass ? (vcarvePartner(openedOp, operations) ?? openedOp) : openedOp
  const autoFeedEnabled = useWorkpieceStore((s) => s.autoFeedEnabled)
  const load = useFormDefaultsStore((s) => s.load)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const units = useWorkpieceStore((s) => s.units)

  // Only a tapered wall carves a V: the cone angle IS the op, and Generate below is already
  // gated on it. The list used to fall back to every tool when the library had no V-bit,
  // which offered drills for a cut they can't make. A taper qualifies — it is the same cone
  // with a ball on the tip, so a stroke narrower than the tip comes out round-bottomed
  // instead of pointed rather than being cut wrong.
  const vbits = toolsOfType(tools, VCARVE_TOOL_TYPES)
  const endmills = toolsOfType(tools, ['endmill'])
  const defaultTool = vbits[0]
  const [form, setForm] = useState<VCarveFormState>(() => {
    const base = editOp
      ? {
          toolId: clearsWithVbit(editOp) ? editOp.toolId : editOp.clearing?.vbitToolId ?? editOp.toolId, maxDepthMM: editOp.maxDepthMM, depthPercent: editOp.depthPercent, startFrom: editOp.startFrom ?? { mode: 'stock' as const },
          clearToolId: clearsWithVbit(editOp) ? CLEAR_SELF : editOp.clearing?.toolId ?? NO_CLEAR,
          stepDownMM: editOp.clearing?.stepDownMM ?? seedStepDownMM(endmills[0]), stepDownManual: editOp.stepDownManual ?? false,
          stepoverPercent: editOp.clearing?.stepoverPercent ?? 40,
          vFloorClear: !editOp.clearing?.skipVFloor,
          vFloorStepMM: editOp.clearing?.vFloorStepMM ?? DEFAULT_V_FLOOR_STEP_MM,
          // Absent on a carve an end mill already clears means raster, what it was cut with.
          // With no end mill there is no strategy to keep, and adding one starts on Auto.
          floorStrategy: editOp.clearing?.floorStrategy ?? (editOp.clearing && !clearsWithVbit(editOp) ? 'raster' : 'auto'),
          rampIn: editOp.clearing?.rampIn ?? true,
          carveSteps: (editOp.carveStepMM ?? 0) > 0,
          carveStepMM: (editOp.carveStepMM ?? 0) > 0 ? editOp.carveStepMM! : seedStepDownMM(tools.find((t) => t.id === editOp.toolId)),
          carveStepManual: (editOp.carveStepMM ?? 0) > 0 && !editOp.carveStepAuto,
          carveFinish: (editOp.carveFinishMM ?? 0) > 0,
          carveFinishMM: (editOp.carveFinishMM ?? 0) > 0 ? editOp.carveFinishMM! : DEFAULT_CARVE_FINISH_MM,
        }
      // A new op starts on the auto step-down, as every form's does (src/panels/CLAUDE.md).
      : { ...mergeWithDefaults(load('vcarve'), vcarveFormDefaults(defaultTool, thicknessMM, endmills[0]), tools), startFrom: { mode: 'auto' as const }, stepDownManual: false, carveStepManual: false }
    const clearToolId = base.clearToolId === CLEAR_SELF ? CLEAR_SELF : base.clearToolId && endmills.some((t) => t.id === base.clearToolId) ? base.clearToolId : NO_CLEAR
    return { ...base, toolId: pickToolId(base.toolId, vbits), clearToolId }
  })
  const { generating, errorMsg, generate } = useBatchGenerate('vcarve', 'vcarve')
  const session = useSessionOps()

  // Editing covers every operation created by the same Generate click — see PocketForm.
  // The V-bit halves only: the clearing halves ride along with them (below).
  const editBatch = editOp ? (batchOf(editOp, operations) as VCarveOperation[]).filter((op) => !op.clearPass) : []
  const editGroups = editBatch.flatMap((op) => {
    const boundary = paths.find((p) => p.id === op.pathId)
    return boundary
      ? [{ op, boundary, islands: paths.filter((p) => op.islandIds.includes(p.id)) }]
      : []
  })
  // While a batch is open for editing the canvas selection is the set of paths it carves,
  // re-read for boundaries and islands by the same containment rule the first Generate
  // used — see PocketForm and reviseGroupBatch.
  const rev = reviseGroupBatch(editGroups, editOp ? selPaths : [], (sel) => groupPathsByContainment(sel))
  const editRevised = [
    ...rev.keep.map((k) => ({ op: k.member.op as VCarveOperation | undefined, boundary: k.group.boundary, islands: k.group.islands })),
    ...rev.add.map((g) => ({ op: undefined as VCarveOperation | undefined, boundary: g.boundary, islands: g.islands })),
  ]
  const groups = editOp
    ? editRevised
    : groupPathsByContainment(selPaths).map((g) => ({ ...g, op: undefined }))
  const selectedTool = tools.find((t) => t.id === form.toolId)
  const clearSelf = form.clearToolId === CLEAR_SELF
  // The END MILL, and so the second op: undefined when the V-bit clears for itself.
  const clearTool = form.clearToolId && !clearSelf ? tools.find((t) => t.id === form.clearToolId) : undefined
  // Angle always comes from the selected bit — it's a property of the grind, not the op.
  // includedAngleDeg normalises the two conventions the library stores (a V-bit's included
  // angle, a taper's per-side), so everything downstream sees one meaning.
  const angleDeg = selectedTool ? includedAngleDeg(selectedTool) : 60
  const tipDiaMM = selectedTool ? 2 * tipBallRadiusMM(selectedTool) : 0
  // Margin 0: a v-carve is bounded by the outline it carves — the widest part of the cone
  // lands ON the outline, never outside it.
  // See PocketForm: ops this session already generated are not cuts preceding themselves.
  const selfOpId = editOp?.id ?? session.firstLiveOpId()
  const startZ = useStartZ(form.startFrom, groups[0]?.boundary.d ?? '', 0, selfOpId)
  const updating = !editOp && groups.length > 0 && groups.every(({ boundary }) => session.liveOpId(boundary.id))
  // The width the V-bit cuts at the flat depth: anything wider gets a floor from the end mill.
  const flatWidthMM = selectedTool ? 2 * toolRadiusAtHeight(selectedTool, form.maxDepthMM) : 0

  // Where the bit's cone reaches its full diameter. Deeper, the toolpath counts on a slope the
  // bit does not have (a taper's reach is its Max Z, which has its own warning).
  const coneDepthMM = selectedTool?.type === 'vbit' ? selectedTool.diameterMM / 2 / Math.tan((angleDeg / 2) * (Math.PI / 180)) : Infinity

  const tooDeepForCone = !!selectedTool && form.maxDepthMM > coneDepthMM + 1e-3
  // What a new form starts with, which a closed section marks its values against.
  const fresh = vcarveFormDefaults(selectedTool, thicknessMM, clearTool)
  const autoClearStepMM = autoFeedEnabled && clearTool ? effectiveStepDownMM(clearTool, form.stepDownMM, form.maxDepthMM) : null

  const autoCarveStepMM = autoFeedEnabled && selectedTool ? effectiveStepDownMM(selectedTool, form.carveStepMM, form.maxDepthMM) : null
  const carvePassCount = zPasses(form.maxDepthMM - (form.carveFinish ? form.carveFinishMM : 0),
    form.carveStepManual ? form.carveStepMM : autoCarveStepMM ?? form.carveStepMM).length + (form.carveFinish ? 1 : 0)

  function handleToolChange(toolId: string) {
    const t = tools.find((x) => x.id === toolId)
    // A step-down chosen for one cutter is not one for another (src/panels/CLAUDE.md).
    if (t) setForm((f) => ({ ...f, toolId, carveStepMM: seedStepDownMM(t), carveStepManual: false }))
  }

  function up<K extends keyof VCarveFormState>(k: K, v: VCarveFormState[K]) {
    setForm((f) => ({ ...f, [k]: v }))
  }

  const toDefault = defaultsFor<VCarveFormState>(form, fresh, up)
  const carveStepText = form.carveSteps ? fmtLen(form.carveStepManual ? form.carveStepMM : autoCarveStepMM ?? form.carveStepMM, units, 2) : 'Off'
  const clearOp = editOp && vcarvePartner(editOp, operations)
  // The V-bit's floor stepover in the Clearing box's summary, whether the V-bit clears the
  // floor by itself or only cleans up after an end mill.
  const vFloorStepValue = () =>
    ({ label: 'V-bit Stepover', value: fmtLen(form.vFloorStepMM, units, 2), ...(clearSelf ? { short: `${fmtLen(form.vFloorStepMM, units, 2)} V-bit stepover` } : {}), changed: toDefault('vFloorStepMM', (v) => fmtLen(v, units, 2)) })

  // How far apart the V-bit's floor passes run, and the ridge that leaves between them —
  // read off the bit's own profile, so a taper's ball tip counts.
  // Past the bit's own width at the floor, neighbouring passes no longer meet at the top:
  // the ridge between them stands the full depth and wood is left uncut. So that is the top.
  const vFloorStepMaxMM = Math.max(V_FLOOR_STEP_MAX_FLOOR_MM, flatWidthMM)
  const vFloorRidgeMM = selectedTool ? toolProfileHeightMM(selectedTool, form.vFloorStepMM / 2) : 0
  const vFloorStepField = () => (
    <div>
      <label htmlFor="vcarve-vfloor-step" className="block text-section uppercase text-tertiary mb-1">V-bit Stepover</label>
      <LengthInput id="vcarve-vfloor-step" valueMM={form.vFloorStepMM} minMM={V_FLOOR_STEP_MIN_MM} maxMM={vFloorStepMaxMM} stepMM={0.05}
        onChangeMM={(v) => up('vFloorStepMM', v)} />
      <p className="text-label text-secondary mt-0.5">
        Leaves ridges {fmtLen(vFloorRidgeMM, units, 2)} high. Wider is faster but rougher — fine under epoxy.
      </p>
    </div>
  )

  const clearKey = (id: string) => `${id}#clear`

  async function handleGenerate() {
    const args = generateArgs()
    if (!args) return
    const clearing = clearTool
    const store = useToolpathStore.getState
    // New mode, clearing switched off after a Generate: this session's clearing ops go.
    if (!editOp && !clearing) {
      const stale = groups.flatMap(({ boundary }) => {
        const id = session.liveOpId(clearKey(boundary.id))
        return id && store().operations.some((o) => o.id === id) ? [id] : []
      })
      if (stale.length) { store().deleteOperations(stale); session.forget(groups.map(({ boundary }) => clearKey(boundary.id))) }
    }
    await generate(args, form)
    if (clearing) clearHalvesFirst()
  }

  // What Generate would write — also asked on every render, for whether it would change anything.
  function generateArgs(): FormGenerateArgs | null {
    if (groups.length === 0 || !selectedTool) return null
    const tool = selectedTool
    const clearing = clearTool
    const companion = (op: VCarveOperation | undefined) => op ? vcarvePartner(op, useToolpathStore.getState().operations) : undefined
    // islandIds rides on every write, not only a revision: a kept boundary whose island
    // set changed keeps its operation, and this is the only thing about it that moves.
    const fieldsOf = (boundary: { id: string }, islands: { id: string }[]) => ({ pathId: boundary.id, islandIds: islands.map((p) => p.id) })
    // The clearing halves come FIRST: the V-bit finishes the floor's corners with its tip
    // on the floor, which assumes the end mill has already taken the floor down.
    const clearItems = clearing ? groups.map(({ boundary, islands, op }) => ({
      key: clearKey(boundary.id), op: companion(op), name: `V-Carve Clear: ${boundary.name} (${clearing.name})`,
      fields: { ...fieldsOf(boundary, islands), clearPass: true, toolId: clearing.id },
    })) : []
    const vbitItems = groups.map(({ boundary, islands, op }) => ({
      key: boundary.id, op, name: `V-Carve: ${boundary.name} (${tool.name})`,
      fields: { ...fieldsOf(boundary, islands), clearPass: undefined },
    }))
    // Edit mode: a boundary taken out of the batch takes its clearing half with it, and
    // switching clearing off drops every clearing half.
    const dropped = rev.drop.map((m) => m.op as VCarveOperation)
    const dropIds = [
      ...dropped.map((op) => op.id),
      ...dropped.flatMap((op) => companion(op)?.id ?? []),
      ...(clearing ? [] : editRevised.flatMap(({ op }) => companion(op)?.id ?? [])),
    ]
    return {
      settings: {
        toolId: form.toolId, angleDeg, maxDepthMM: form.maxDepthMM, depthPercent: form.depthPercent, startFrom: form.startFrom,
        clearing: clearing ? {
          toolId: clearing.id, vbitToolId: form.toolId, stepDownMM: form.stepDownMM, stepoverPercent: form.stepoverPercent,
          vFloorStepMM: form.vFloorStepMM, ...(form.vFloorClear ? {} : { skipVFloor: true }),
          floorStrategy: form.floorStrategy, rampIn: form.rampIn,
        } : clearSelf ? {
          toolId: form.toolId, vbitToolId: form.toolId, stepDownMM: form.stepDownMM, stepoverPercent: form.stepoverPercent,
          vFloorStepMM: form.vFloorStepMM,
        } : undefined,
        stepDownManual: form.stepDownManual,
        carveStepMM: form.carveSteps ? form.carveStepMM : 0, carveStepAuto: form.carveSteps && !form.carveStepManual,
        carveFinishMM: form.carveFinish ? form.carveFinishMM : 0,
      },
      items: [...clearItems, ...vbitItems],
      session, editOp, dropIds,
    }
  }

  return (
    <FormShell title={editOp ? `Edit V-Carve${groups.length > 1 ? ` — ${groups.length} paths` : ''}` : 'New V-Carve'} onClose={onClose}>
      {groups.length === 0 && <NoPathBanner editing={!!editOp} closed />}
      {/* Depth first, as in every form: it is what changes from job to job, and its warnings
          stand under it wherever it sits. Then the V-bit, since it is the operation (clearing is
          optional); Clearing CUTS first, which its title says. A box's dropdown is
          always in view; its settings fold down to a list of their values (ToolSection),
          explanations inside, warnings outside. */}
      <div>
        <StockDepthInput label="Max Depth" depthMM={form.maxDepthMM} percent={form.depthPercent} minMM={0.1} startZMM={startZ.zMM}
          onDepth={(mm, pct) => setForm((f) => ({ ...f, maxDepthMM: mm, depthPercent: pct }))} />
        {/* Reach from stock top: starting on a pocket floor adds that much to the total. */}
        {selectedTool && form.maxDepthMM - startZ.zMM > selectedTool.maxDepthMM && (
          <p className="text-label text-warn flex items-center gap-1 mt-0.5">
            <AlertCircle size={10} className="shrink-0" />
            Exceeds tool Max Z ({fmtLen(selectedTool.maxDepthMM, units)})
          </p>
        )}
        {tooDeepForCone && (
          <p className="text-label text-warn flex items-center gap-1 mt-0.5">
            <AlertCircle size={10} className="shrink-0" />
            Too deep for this bit. Use {fmtLen(coneDepthMM, units, 2)} or less.
          </p>
        )}
      </div>
      <StartRow brief value={form.startFrom} onChange={(v) => up('startFrom', v)} resolved={startZ} opId={selfOpId} />
      <ToolSection id="vcarve-vbit" oneOf={TOOL_BOXES} feedsOf={editOp && selectedTool && { op: editOp, tool: selectedTool }} title="Carving" pickerId="vcarve-tool"
        picker={<>
          <ToolPicker id="vcarve-tool" tools={vbits} value={form.toolId} onChange={handleToolChange} />
          {(!selectedTool || !isVCutter(selectedTool)) && (
            <p className="text-label text-warn flex items-center gap-1 mt-0.5">
              <AlertCircle size={ICON.xs} /> V-Carve requires a V-bit or taper tool.
            </p>
          )}
        </>}
        values={!selectedTool || !isVCutter(selectedTool) ? [] : [
          { label: 'Step Down', value: carveStepText, short: form.carveSteps ? `${carveStepText} steps` : 'One pass', changed: toDefault('carveSteps', onOff) },
          { label: 'Finishing', value: form.carveFinish ? fmtLen(form.carveFinishMM, units, 2) : 'Off', changed: toDefault('carveFinish', onOff) },
          ...(form.carveSteps ? [{ label: 'Passes', value: carvePassCount > 1 ? `Up to ${carvePassCount}` : '1' }] : []),
        ]}>
        {selectedTool && <>
          <p className={noteCls}>
            {selectedTool.type === 'taper'
              ? `Taper: ${selectedTool.vbitAngleDeg ?? 5}° per side, Ø${fmtLen(tipDiaMM, units)} tip (set on tool).`
              : `V-bit angle: ${angleDeg}° (set on tool).`}
            {' '}Cuts at most {fmtLen(flatWidthMM, units)} wide at full depth.
            {tooDeepForCone && <>
              {' '}It is at its full {fmtLen(selectedTool.diameterMM, units)} width {fmtLen(coneDepthMM, units, 2)} down:
              anywhere the carve goes deeper, the walls won't come out as shown.
            </>}
            {clearSelf && ' Clears the whole floor itself, which is slow on large areas.'}
            {!clearTool && !clearSelf && ` Without a clearing tool, anything wider than ${fmtLen(flatWidthMM, units)} is carved only along its centre line.`}
          </p>
          <div>
            <CheckRow id="vcarve-steps" checked={form.carveSteps} onChange={(v) => up('carveSteps', v)}
              label="Step Down" hint="carve in several passes" />
            {form.carveSteps && (
              <>
                <StepDownField label="V-bit Step Down" stepDownMM={form.carveStepMM} onStep={(v) => up('carveStepMM', v)} minMM={0.1}
                  autoMM={autoCarveStepMM} manual={form.carveStepManual} onManual={(v) => up('carveStepManual', v)} />
                <p className={`${noteCls} mt-0.5`}>
                  {carvePassCount > 1
                    ? `Up to ${carvePassCount} passes, for deep carves in hard wood or on a light machine. Each cuts only what the last one left, so shallow parts are cut once.`
                    : 'One pass reaches Max Depth at this step down.'}
                </p>
              </>
            )}
          </div>
          <div>
            <CheckRow id="vcarve-finish-pass" checked={form.carveFinish} onChange={(v) => up('carveFinish', v)}
              label="Finishing Pass" hint="one last light pass" />
            {form.carveFinish && (
              <>
                <LengthInput id="vcarve-finish-pass-mm" valueMM={form.carveFinishMM} minMM={0.05} maxMM={3} stepMM={0.05}
                  onChangeMM={(v) => up('carveFinishMM', v)} />
                <p className={`${noteCls} mt-0.5`}>
                  The carve first stops {fmtLen(form.carveFinishMM, units, 2)} short of its depth, leaving
                  {' '}{fmtLen(form.carveFinishMM * Math.sin((angleDeg / 2) * (Math.PI / 180)), units, 2)} on the walls. One
                  pass over the whole shape then takes that off.
                </p>
              </>
            )}
          </div>
        </>}
      </ToolSection>
      <ToolSection id="vcarve-clearing" oneOf={TOOL_BOXES} feedsOf={clearOp && clearTool && { op: clearOp, tool: clearTool }} title={clearTool ? 'Clearing — cuts first' : 'Clearing'} pickerId="vcarve-clear-tool"
        picker={<><ToolPicker id="vcarve-clear-tool" tools={endmills} value={form.clearToolId}
          onChange={(id) => {
            const t = tools.find((x) => x.id === id)
            // A step-down chosen for one cutter is not one for another (src/panels/CLAUDE.md).
            setForm((f) => ({ ...f, clearToolId: id, ...(t ? { stepDownMM: seedStepDownMM(t), stepDownManual: false } : {}) }))
          }}
          none={[
            { value: NO_CLEAR, label: 'None — centre line only' },
            { value: CLEAR_SELF, label: 'Same V-bit — no tool change' },
          ]} />
          {/* A stepover kept from a deeper carve can stand above this one's top. Here, so that the
              closed box shows it too. */}
          {(clearSelf || (clearTool && form.vFloorClear)) && vFloorRidgeMM > form.maxDepthMM + 1e-3 && form.maxDepthMM > 0 && (
            <p className="text-label text-warn mt-0.5">
              The V-bit's stepover is wider than the bit at this depth ({fmtLen(flatWidthMM, units, 2)}): wood is left standing between the passes.
            </p>
          )}
        </>}
        values={clearSelf ? [vFloorStepValue()] : !clearTool ? [] : [
          { label: 'Strategy', value: FLOOR_STRATEGY_LABEL[form.floorStrategy], short: FLOOR_STRATEGY_LABEL[form.floorStrategy], changed: toDefault('floorStrategy', (v) => FLOOR_STRATEGY_LABEL[v]) },
          { label: 'Stepover', value: `${form.stepoverPercent}%`, short: `${form.stepoverPercent}% stepover`, changed: toDefault('stepoverPercent', (v) => `${v}%`) },
          inSteps(stepDownValue({ valueMM: form.stepDownMM, manual: form.stepDownManual, autoMM: autoClearStepMM, freshMM: fresh.stepDownMM, units, onManual: (v) => up('stepDownManual', v), onStep: (v) => up('stepDownMM', v) })),
          { label: 'Ramp In', value: form.rampIn ? 'On' : 'Off', changed: toDefault('rampIn', onOff) },
          { label: 'Clear Floor', value: form.vFloorClear ? 'On' : 'Off', changed: toDefault('vFloorClear', onOff) },
          ...(form.vFloorClear ? [vFloorStepValue()] : []),
        ]}>
        {clearSelf && vFloorStepField()}
        {clearTool && <>
          <p className={noteCls}>
            End mill clears areas wider than {fmtLen(flatWidthMM + clearTool.diameterMM, units)}. The V-bit {form.vFloorClear ? 'does the rest' : 'cuts the walls only'}.
          </p>
          <div>
            <ToggleRow label="Clearing Strategy" options={FLOOR_STRATEGIES} value={form.floorStrategy}
              onChange={(v) => up('floorStrategy', v)} />
            <p className={`${noteCls} mt-0.5`}>{FLOOR_STRATEGY_NOTES[form.floorStrategy]}</p>
          </div>
          <StepoverField id="vcarve-stepover" percent={form.stepoverPercent} onPercent={(v) => up('stepoverPercent', v)}
            minPct={10} maxPct={90} toolDiaMM={clearTool.diameterMM} />
          <StepDownField stepDownMM={form.stepDownMM} onStep={(v) => up('stepDownMM', v)} minMM={0.1}
            autoMM={autoClearStepMM}
            manual={form.stepDownManual} onManual={(v) => up('stepDownManual', v)} />
          <CheckRow id="vcarve-ramp-in" checked={form.rampIn} onChange={(v) => up('rampIn', v)}
            label="Ramp In" hint="2× dia, 50% feed" />
          {/* The V-bit's part of the clearing: what the end mill is too big to reach. */}
          <CheckRow id="vcarve-vfloor-clear" checked={form.vFloorClear} onChange={(v) => up('vFloorClear', v)}
            label="Clear Floor with V-bit" />
          {form.vFloorClear ? vFloorStepField() : (
            <p className={noteCls}>
              Leaves ridges in narrow areas and inside corners.
            </p>
          )}
        </>}
      </ToolSection>
      <FormNotice msg={skippedOpenMsg(skippedOpen, 'a v-carve')} />
      <FormError msg={errorMsg} />
      <OpSummary />
      <BatchPathList groups={groups} addedIds={rev.addedIds} removed={rev.removed} editing={!!editOp} />
      <GenerateBtn
        disabled={groups.length === 0 || !selectedTool || generating || form.maxDepthMM <= 0 || !isVCutter(selectedTool)}
        generating={generating}
        onClick={handleGenerate}
        label={generateLabel(!!editOp, updating)}
        reason={generateReason(generateArgs())}
      />
    </FormShell>
  )
}

/** Put a V-carve batch's clearing halves ahead of its V-bit halves — see `clearingFirst`.
 *  One reorder, and only when something is out of place. */
function clearHalvesFirst() {
  const s = useToolpathStore.getState()
  const out = clearingFirst(s.operations)
  if (out !== s.operations) s.reorderOperations(out)
}
