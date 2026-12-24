// ─── Pocket form ──────────────────────────────────────────────────────────────
import { generateReason, type FormGenerateArgs } from './batchGenerate'
import { CornerReliefField, type ReliefChoice } from './CornerReliefField'
import { DEFAULT_RELIEF_SHORT_PCT } from '../../cam/cornerRelief'
import { FormShell, ToggleRow, PASS_DIRECTIONS, PASS_DIRECTION_LABEL, DepthField, StepDownField, ToolSection, inSteps, useAutoStepDownMM, defaultsFor, stepDownValue, directionValue, capital, noteCls, onOff, GenerateBtn, useSessionOps, StartRow, useStartZ, toolsOfType, pickToolId, LengthInput, FormError, FormNotice, useBatchGenerate, useForceKeyHeld, generateLabel, NoPathBanner, CheckRow, BatchPathList, StepoverField, OpSummary } from './shared'
import { type StartFrom, pocketCutMarginMM } from '../../cam/startHeight'
import { useMemo, useState } from 'react'
import { useToolStore, type CuttingDirection, type PassDirection, type Tool } from '../../store/toolStore'
import { useToolpathStore, batchOf, pocketPartner, type PocketOperation } from '../../store/toolpathStore'
import { useFormDefaultsStore, mergeWithDefaults } from '../../store/formDefaultsStore'
import { useUIStore } from '../../store/uiStore'
import { usePathsStore } from '../../store/pathsStore'
import { useSelectedPathsInOrder } from '../../store/pathsStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { generateOperation } from '../../cam/opJob'
import type { PocketNote, PocketStrategy } from '../../cam/pocket'

// The strategy toggle's wording, shared with the fallback notice below it: a message naming
// a strategy by an id that is not the word on the button is no help.
const STRATEGY_LABELS: Partial<Record<PocketStrategy, string>> = { hybrid: 'auto' }
import { ToolPicker } from './ToolPicker'
import { seedStepDownMM } from '../../cam/feeds'
import { DEFAULT_FINISH_PASS_MM, DEFAULT_FLOOR_STOCK_MM, DEFAULT_POCKET_FINISH_STEPOVER, POCKET_TOOL_TYPES, pocketFormDefaults } from './opDefaults'
import { currentPocketStrategy, pocketEngagementFraction } from '../../cam/pocket/strategyIds'
import { groupPathsByContainment, skipOpenPaths, skippedOpenMsg } from './containment'
import { reviseGroupBatch } from './reviseBatch'
import { clearingFirst } from '../operationsOrder'
import { useRegionPicking } from './useRegionPicking'

/** The select values for "no finishing tool" and "the clearing tool again" (the second is kept
 *  by mergeWithDefaults). */
const NO_FINISH = ''
const FINISH_SELF = 'self'
/** A finishing half's session key, beside its boundary's own. */
const finishKey = (boundaryId: string) => `${boundaryId}#finish`
const boundaryOfKey = (key: string) => key.replace(/#finish$/, '')

/** The two boxes, one open at a time (ToolSection `oneOf`). */
const TOOL_BOXES = ['pocket-tool', 'pocket-finishing'] as const

interface PocketFormState {
  toolId: string
  strategy: PocketStrategy
  depthMM: number
  /** The depth as a % of the stock (BaseOperation.depthPercent); `depthMM` follows it. */
  depthPercent?: number
  stepDownMM: number
  /** The step-down was typed over the auto one (see BaseOperation.stepDownManual). */
  stepDownManual: boolean
  stepoverPercent: number
  passAngleDeg: number
  autoAngle: boolean
  direction: CuttingDirection
  /** The hand of a raster's rows; `direction` is the walls' and the rings'. */
  fillDirection: PassDirection
  rampIn: boolean
  allowanceMM: number
  /** CORNER RELIEF — stored on the op as `cornerRelief` (absent = none) and `reliefShortPct`. */
  cornerRelief: ReliefChoice
  reliefShortPct: number
  /** FINISHING, stored on the op as `finishing`. The tool: '' = none, 'self' = the clearing one. */
  finishToolId: string
  finishStepDownMM: number
  finishStepDownManual: boolean
  finishStepoverPercent: number
  /** The pattern on the floor, when it is finished too; corners are always cut in rings. */
  finishStrategy: PocketStrategy
  /** The hand of that pattern's straight rows. */
  finishFillDirection: PassDirection
  finishFloor: boolean
  /** Off: the floor only — the clearing tool cuts the walls to size. */
  finishWalls: boolean
  /** What the clearing tool leaves for it. */
  wallStockMM: number
  floorStockMM: number
  springPass: boolean
  startFrom: StartFrom
  // Which half of a nested selection to clear. Grouping only — it decides how many
  // operations Generate creates, and is not carried on the operations themselves.
  // Unchecked (the default) clears from the outermost outline inward; checked starts one
  // level in and clears what the other reading calls holes.
  invert: boolean
}

export function PocketForm({ onClose, editOp: openedOp }: { onClose: () => void; editOp?: PocketOperation }) {
  // Individual selectors, not whole-store destructuring — see DrillForm.
  const tools = useToolStore((s) => s.tools)
  const paths = usePathsStore((s) => s.paths)
  // PICK ORDER, not z-order: operations are cut in the order they were created
  // (see cam/startOptimizer), so the order the paths were clicked in IS the order the
  // machine will run them. Selecting three circles 1, 2, 3 cuts them 1, 2, 3.
  // Open paths in the selection (a label inside each part) are left out rather than failing
  // the pocket they land in — see skipOpenPaths.
  const { closed: selPaths, skipped: skippedOpen } = skipOpenPaths(useSelectedPathsInOrder())
  // Region picking is on for as long as the form is open — see useRegionPicking.
  useRegionPicking('pocket')
  const operations = useToolpathStore((s) => s.operations)
  // A pocket with a finishing tool is two ops per boundary. The form is about the clearing half
  // — the boundaries are matched against it — so opening the finishing half's row edits that one.
  const editOp = openedOp?.finishHalf ? (pocketPartner(openedOp, operations) ?? openedOp) : openedOp
  const load = useFormDefaultsStore((s) => s.load)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)

  // Clearing a pocket needs a side-cutting edge, so the same filter as the dropdown
  // picks the default and vets a saved one.
  const cutters = toolsOfType(tools, POCKET_TOOL_TYPES)
  const defaultTool = cutters[0]
  const [form, setForm] = useState<PocketFormState>(() => {
    const base = editOp ? {
    toolId: editOp.toolId, strategy: (currentPocketStrategy(editOp.strategy ?? 'raster') as PocketStrategy),
    depthMM: editOp.depthMM, depthPercent: editOp.depthPercent, stepDownMM: editOp.stepDownMM, stepDownManual: editOp.stepDownManual ?? false,
    stepoverPercent: editOp.stepoverPercent, passAngleDeg: editOp.passAngleDeg,
    autoAngle: editOp.autoAngle ?? true,
    direction: editOp.direction, fillDirection: editOp.fillDirection ?? 'mixed', rampIn: editOp.rampIn ?? false,
    allowanceMM: editOp.allowanceMM ?? 0,
    cornerRelief: (editOp.cornerRelief ?? 'none') as ReliefChoice,
    reliefShortPct: editOp.reliefShortPct ?? DEFAULT_RELIEF_SHORT_PCT,
    finishToolId: !editOp.finishing ? NO_FINISH : editOp.finishing.toolId === editOp.toolId ? FINISH_SELF : editOp.finishing.toolId,
    finishStepDownMM: editOp.finishing?.stepDownMM ?? seedStepDownMM(tools.find((t) => t.id === editOp.toolId)),
    finishStepDownManual: editOp.finishing?.stepDownManual ?? false,
    finishStepoverPercent: editOp.finishing?.stepoverPercent ?? DEFAULT_POCKET_FINISH_STEPOVER,
    finishStrategy: (currentPocketStrategy(editOp.finishing?.strategy ?? 'hybrid') as PocketStrategy),
    finishFillDirection: editOp.finishing?.fillDirection ?? 'mixed',
    finishFloor: (editOp.finishing?.floor || editOp.finishing?.walls === false) ?? false,
    finishWalls: editOp.finishing?.walls ?? true,
    wallStockMM: editOp.finishing?.wallStockMM ?? DEFAULT_FINISH_PASS_MM,
    floorStockMM: editOp.finishing?.floorStockMM ?? DEFAULT_FLOOR_STOCK_MM,
    springPass: editOp.finishing?.springPass ?? false,
    // Legacy ops (saved before start heights existed) stay on stock top rather than
    // silently deepening when re-generated; new ops default to auto.
    startFrom: editOp.startFrom ?? { mode: 'stock' },
    // The operation records which half of a nested selection it came from, so the
    // checkbox reopens saying what this pocket actually did. Un-inverted for anything
    // saved before the field existed, which is what those pockets were.
    invert: editOp.invert ?? false,
  } : { ...mergeWithDefaults(load('pocket'), pocketFormDefaults(defaultTool, thicknessMM), tools), startFrom: { mode: 'auto' } as StartFrom, invert: false, stepDownManual: false, finishStepDownManual: false }
    // Remembered defaults never pass through a project migration, so a retired strategy id
    // can still come back from them.
    return { ...base, strategy: currentPocketStrategy(base.strategy) as PocketStrategy, toolId: pickToolId(base.toolId, cutters),
      finishToolId: base.finishToolId === FINISH_SELF || cutters.some((t) => t.id === base.finishToolId) ? base.finishToolId : NO_FINISH }
  })
  const { generating, errorMsg, generate } = useBatchGenerate('pocket', 'pocket')
  const forceKeyHeld = useForceKeyHeld()
  // A Generate that SUCCEEDED but not as asked — today, a strategy that declined the shape.
  // Separate from errorMsg: nothing failed, so nothing is discarded and the operation keeps
  // its toolpath; the user just needs to know a different strategy cut it.
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null)
  const session = useSessionOps()

  // Editing covers every operation created by the same Generate click, not just the one
  // that was clicked: applying one pocket to five selected paths is one decision, so
  // changing its depth afterwards should be one edit rather than five identical ones.
  const editBatch = editOp ? (batchOf(editOp, operations) as PocketOperation[]).filter((op) => !op.finishHalf) : []
  const editGroups = editBatch.flatMap((op) => {
    const boundary = paths.find((p) => p.id === op.pathId)
    return boundary
      ? [{ op, boundary, islands: paths.filter((p) => op.islandIds.includes(p.id)) }]
      : []
  })
  // While a batch is open for editing the canvas selection is the set of paths it clears —
  // shift-click one in, shift-click one out, Regenerate to apply. Which of them is the
  // boundary and which are islands is not the user's to say: the selection is re-read by
  // the SAME containment rule the first Generate used, so a path shift-clicked inside an
  // existing pocket becomes an island of it. See reviseGroupBatch.
  // Flipping Invert Pocket while editing changes nothing about the SELECTION but
  // everything about how it reads, so it has to force the regroup that an unchanged
  // selection otherwise skips. Without this the checkbox moved and the pocket did not.
  const invertChanged = !!editOp && form.invert !== (editOp.invert ?? false)
  const rev = reviseGroupBatch(
    editGroups, editOp ? selPaths : [],
    (sel) => groupPathsByContainment(sel, { invert: form.invert }),
    { force: invertChanged },
  )
  const editRevised = [
    ...rev.keep.map((k) => ({ op: k.member.op as PocketOperation | undefined, boundary: k.group.boundary, islands: k.group.islands })),
    ...rev.add.map((g) => ({ op: undefined as PocketOperation | undefined, boundary: g.boundary, islands: g.islands })),
  ]
  const groups = editOp
    ? editRevised
    : groupPathsByContainment(selPaths, { invert: form.invert })
        .map((g) => ({ ...g, op: undefined }))
  // Only worth asking about when the selection actually nests. Once inverted the checkbox
  // has to stay up regardless — that grouping can legitimately have no islands at all
  // (four nested rectangles give a bare middle one), and hiding the row would strand the
  // user with no way to uncheck it.
  const nested = form.invert || groups.some((g) => g.islands.length > 0)
  const selectedTool = tools.find((t) => t.id === form.toolId)
  const finishTool = form.finishToolId === FINISH_SELF ? selectedTool : tools.find((t) => t.id === form.finishToolId)
  // One resolve per form render, shared by the Start row and every group generated below.
  // Multi-group selections all share the first group's footprint here; each group re-resolves
  // for real at generation time.
  // The ops this form already made are about to be REPLACED by the next Generate, so
  // they must not count as cuts preceding themselves — otherwise a lone 5 mm pocket
  // reads its own floor and the Start row shows Z −5 instead of stock top.
  const selfOpId = editOp?.id ?? session.firstLiveOpId()
  // How far the cut reaches past the path (a bone, a negative allowance): the same definition
  // generation uses, so the height shown is the one cut from.
  const footprintD = groups[0]?.boundary.d ?? ''
  const cutMarginMM = useMemo(() => pocketCutMarginMM(form, finishTool ?? selectedTool, footprintD),
    [form, finishTool, selectedTool, footprintD])
  const startZ = useStartZ(form.startFrom, footprintD, cutMarginMM, selfOpId)
  // Ops this session made from paths that are STILL selected. Scoped to the selection on
  // purpose: re-reading the same paths a different way (Invert Pocket) should replace what
  // it made, but selecting different paths and generating again is a new operation, not a
  // revision of the last one, so ops for deselected paths are left alone.
  const selectedIds = new Set(selPaths.map((p) => p.id))
  const sessionOps = editOp ? [] : session.liveEntries().filter((e) => selectedIds.has(boundaryOfKey(e.key)))
  // Boundaries this session already covers but that the current grouping no longer has —
  // inverting turns every boundary into an island and vice versa. Replaced on
  // the next Generate rather than left behind as a second set of pockets.
  const staleOps = sessionOps.filter((e) => !groups.some((g) => g.boundary.id === boundaryOfKey(e.key)))
  // "Update" as soon as this session owns anything in the selection, not only when every
  // current boundary has an op: after a toggle, none of them do yet.
  const updating = !editOp && groups.length > 0 && sessionOps.length > 0
  // Only the adaptive engines call this number an engagement — there it is the arc of the
  // cutter kept in the material, held constant by construction, and asking for more than
  // 60% of it is asking the marcher for something it will not hold. Auto (hybrid) spends
  // most of its path rastering and contouring, where the number simply IS the stepover: it
  // takes the same name and the same 10–90% range as those two.
  const adaptiveStrategy = form.strategy === 'adaptive'
  const autoPassAngle = form.strategy === 'hybrid' && form.autoAngle

  function handleToolChange(toolId: string) {
    const t = tools.find((x) => x.id === toolId)
    // The finishing half's too when it is cut with the same tool: a step-down chosen for one
    // cutter is not one for another.
    if (t) setForm((f) => ({ ...f, toolId, stepDownMM: seedStepDownMM(t), stepDownManual: false,
      ...(f.finishToolId === FINISH_SELF ? { finishStepDownMM: seedStepDownMM(t), finishStepDownManual: false } : {}) }))
  }

  function handleStrategyChange(strategy: PocketStrategy) {
    const adaptive = strategy === 'adaptive'
    setForm((f) => ({
      ...f,
      strategy,
      stepoverPercent: adaptive
        ? Math.min(Math.max(f.stepoverPercent, 5), 60)
        : Math.min(Math.max(f.stepoverPercent, 10), 90),
    }))
  }

  function up<K extends keyof PocketFormState>(k: K, v: PocketFormState[K]) {
    setForm((f) => ({ ...f, [k]: v }))
  }

  // What Generate would write — also asked on every render, for whether it would change anything.
  function generateArgs(): FormGenerateArgs | null {
    if (groups.length === 0 || !selectedTool) return null
    const tool = selectedTool
    const { toolId, strategy, depthMM, depthPercent, stepDownMM, stepDownManual, stepoverPercent, passAngleDeg, autoAngle, direction, fillDirection, rampIn, allowanceMM, invert, startFrom } = form
    const finisher = finishTool
    const companion = (op: PocketOperation | undefined) => op ? pocketPartner(op, useToolpathStore.getState().operations) : undefined
    const fieldsOf = (boundary: { id: string }, islands: { id: string }[]) => ({ pathId: boundary.id, islandIds: islands.map((p) => p.id) })
    return {
      settings: { toolId, strategy, depthMM, depthPercent, stepDownMM, stepDownManual, stepoverPercent, passAngleDeg, autoAngle, direction, fillDirection, rampIn, allowanceMM, invert, startFrom,
        cornerRelief: form.cornerRelief, reliefShortPct: form.reliefShortPct,
        finishing: finisher ? {
          toolId: finisher.id, clearToolId: toolId, wallStockMM: form.wallStockMM,
          floor: form.finishFloor || !form.finishWalls, floorStockMM: form.floorStockMM, strategy: form.finishStrategy,
          fillDirection: form.finishFillDirection,
          ...(form.finishWalls ? {} : { walls: false }),
          stepDownMM: form.finishStepDownMM, stepDownManual: form.finishStepDownManual,
          stepoverPercent: form.finishStepoverPercent, springPass: form.springPass,
        } : undefined },
      // islandIds rides on every write, not only a revision: a kept boundary whose island
      // set changed keeps its operation, and this is the only thing about it that moves.
      // Every clearing half before every finishing half: one tool change for the batch. With
      // the same tool there is no change to save, so each pocket is finished before the next.
      items: (() => {
        const clearItem = ({ boundary, islands, op }: typeof groups[number]) => ({
          key: boundary.id, op, name: `Pocket: ${boundary.name} (${tool.name})`,
          fields: { ...fieldsOf(boundary, islands), finishHalf: undefined },
        })
        const finishItem = ({ boundary, islands, op }: typeof groups[number], f: Tool) => ({
          key: finishKey(boundary.id), op: companion(op), name: `Pocket Finish: ${boundary.name} (${f.name})`,
          fields: { ...fieldsOf(boundary, islands), finishHalf: true as const, toolId: f.id },
        })
        if (!finisher) return groups.map(clearItem)
        if (finisher.id === toolId) return groups.flatMap((g) => [clearItem(g), finishItem(g, finisher)])
        return [...groups.map(clearItem), ...groups.map((g) => finishItem(g, finisher))]
      })(),
      // A boundary taken out of the batch takes its finishing half with it, and switching
      // finishing off drops every one.
      session, editOp, dropIds: [
        ...rev.drop.flatMap((m) => [m.op.id, ...(companion(m.op as PocketOperation) ? [companion(m.op as PocketOperation)!.id] : [])]),
        ...(finisher ? [] : editRevised.flatMap(({ op }) => companion(op)?.id ?? [])),
      ],
      // Boundaries this session made that the current grouping no longer has — switching
      // Invert Pocket turns every boundary into an island and vice versa, so the whole set
      // is replaced, as a revision of the Generate that made them.
      replace: staleOps.map((e) => ({ opId: e.opId, key: e.key })),
    }
  }

  // Shift-click (or Alt-click) forces the chosen strategy onto a shape it would otherwise decline as a poor
  // fit (see REDUNDANCY_LIMIT in cam/pocket/fieldSpiral). Deliberately a modifier and not a
  // setting: it is an override of a measured verdict, and the path it produces is the one
  // the verdict called not worth cutting. The status warning names the gesture, so it is
  // discoverable exactly when it is relevant.
  async function handleGenerate(e?: React.MouseEvent) {
    setNoticeMsg(null)
    const forceStrategy = e?.shiftKey === true || e?.altKey === true
    // The strategies are named for the user here, not in cam/pocket.ts: the toggle shows
    // hybrid as "auto", and a message naming a word that is not on the button is no help.
    const noteFallback = (note: PocketNote) => {
      // Anything else (an area too narrow for the tool) has no banner wording of its
      // own here — the status bar's short line says it.
      if (note.kind !== 'strategy-fallback') { useUIStore.getState().showStatus(note.short, 'warn'); return }
      const name = (id: PocketStrategy) => STRATEGY_LABELS[id] ?? id
      const chosen = name(form.strategy)
      setNoticeMsg(
        `${chosen} declined this shape, so ${name('hybrid')} generated it instead. ` +
        // Not "shift-click to force" when they just did: a strategy can decline for a reason
        // the override does not cover (too few rings to nest, a region that collapses), and
        // telling someone to repeat the gesture that did not work is the worst of the two.
        (forceStrategy
          ? `It declined even with Shift held, so the shape is one ${chosen} cannot cut.`
          : `Shift-click Generate to force ${chosen}.`),
      )
      useUIStore.getState().showStatus(note.short, 'warn')
    }
    const args = generateArgs()
    if (!args) return
    const finisher = finishTool
    const store = useToolpathStore.getState
    // New mode, finishing switched off after a Generate: this session's finishing halves go.
    if (!editOp && !finisher) {
      const stale = groups.flatMap(({ boundary }) => session.liveOpId(finishKey(boundary.id)) ?? [])
      if (stale.length) { store().deleteOperations(stale); session.forget(groups.map(({ boundary }) => finishKey(boundary.id))) }
    }
    await generate({
      ...args,
      // Generated from the settings just written, like every other op — Shift-click is the
      // one input that is not a setting. A strategy that declined the shape and fell back
      // is reported: the user chose it.
      run: async (opId) => {
        const { notes } = await generateOperation(opId, { forceStrategy })
        const finishes = (store().operations.find((o) => o.id === opId) as PocketOperation | undefined)?.finishHalf
        // The banner is about the strategy picked for clearing; the finishing half's own says less.
        for (const note of notes) { if (finishes) useUIStore.getState().showStatus(note.short, 'warn'); else noteFallback(note) }
      },
    }, form)
    if (finisher) {
      const ordered = clearingFirst(store().operations)
      if (ordered !== store().operations) store().reorderOperations(ordered)
    }
  }

  const finishOp = editOp && pocketPartner(editOp, operations)
  const units = useWorkpieceStore((s) => s.units)
  const fresh = pocketFormDefaults(selectedTool, 0) as PocketFormState
  const toDefault = defaultsFor<PocketFormState>(form, fresh, up)
  const finishStepMM = useAutoStepDownMM(finishTool, form.finishStepDownMM, form.depthMM, pocketEngagementFraction(form.finishStrategy, form.finishStepoverPercent))
  const mm2 = (v: number) => fmtLen(v, units, 2)
  // A finisher that cannot get further into a corner than the clearing tool has only walls to cut.
  // A floor-only finish always goes over the floor.
  const floorOn = form.finishFloor || !form.finishWalls
  const reachesCorners = !!finishTool && !!selectedTool && finishTool.diameterMM < selectedTool.diameterMM
  const autoStepMM = useAutoStepDownMM(selectedTool, form.stepDownMM, form.depthMM, pocketEngagementFraction(form.strategy, form.stepoverPercent))
  const strategyName = (s: PocketStrategy) => capital(STRATEGY_LABELS[s] ?? s)
  const cutsRows = (s: PocketStrategy) => s === 'raster' || s === 'hybrid'
  const hasAngle = cutsRows(form.strategy)
  const finishHasRows = floorOn && cutsRows(form.finishStrategy)
  const rowsValue = (k: 'fillDirection' | 'finishFillDirection') =>
    ({ label: 'Rows', value: capital(form[k]), changed: toDefault(k, capital), wide: form[k] === 'conventional' })
  const rowsField = (k: 'fillDirection' | 'finishFillDirection') => (
    <div>
      <ToggleRow label="Rows" options={PASS_DIRECTIONS} value={form[k]} labels={PASS_DIRECTION_LABEL} onChange={(v) => up(k, v)} />
      <p className={`${noteCls} mt-0.5`}>
        {form[k] === 'mixed'
          ? 'The straight rows zigzag, so half of them cut the other way. Direction sets the walls.'
          : 'Every straight row is cut the same way: the tool goes back over each one to start the next, which takes longer.'}
      </p>
    </div>
  )

  return (
    <FormShell title={editOp ? `Edit Pocket${groups.length > 1 ? ` — ${groups.length} paths` : ''}` : 'New Pocket'} onClose={onClose}>
      {groups.length === 0 && <NoPathBanner editing={!!editOp} closed />}
      {/* Nested outlines alternate solid/hole, so there are two valid readings of the same
          selection and only the user knows which one is the part. Shown when EDITING too:
          the operation stores which reading it used (`invert`), so the box reopens saying
          what this pocket did, and flipping it re-reads the same paths the other way up.
          It was hidden here while it was inert. */}
      {nested && (
        <CheckRow id="pocket-invert" checked={form.invert} onChange={(v) => up('invert', v)} label="Invert Pocket" />
      )}
      <DepthField depthMM={form.depthMM} percent={form.depthPercent} onDepth={(mm, pct) => setForm((f) => ({ ...f, depthMM: mm, depthPercent: pct }))}
        // Both tools go to the bottom, and the finishing one is usually the shorter.
        maxDepthMM={selectedTool && Math.min(selectedTool.maxDepthMM, finishTool?.maxDepthMM ?? Infinity)} startZMM={startZ.zMM} />
      <StartRow brief value={form.startFrom} onChange={(v) => up('startFrom', v)} resolved={startZ} opId={selfOpId} />
      {/* Sized for the tool that cuts the finished wall: the finishing one, when there is one. */}
      <CornerReliefField id="pocket-relief-short" value={form.cornerRelief} shortPct={form.reliefShortPct}
        toolDiaMM={(finishTool ?? selectedTool)?.diameterMM} onChange={(v) => up('cornerRelief', v)} onShortPct={(v) => up('reliefShortPct', v)} />
      {/* A box per tool, in cutting order — see VCarveForm. */}
      <ToolSection id="pocket-tool" oneOf={TOOL_BOXES} feedsOf={editOp && selectedTool && { op: editOp, tool: selectedTool }} title="Clearing" pickerId="pocket-tool-pick"
        picker={<ToolPicker id="pocket-tool-pick" tools={cutters} value={form.toolId} onChange={handleToolChange} />}
        values={!selectedTool ? [] : [
          { label: 'Strategy', value: strategyName(form.strategy), short: strategyName(form.strategy), changed: form.strategy !== fresh.strategy && { to: strategyName(fresh.strategy), reset: () => handleStrategyChange(fresh.strategy) } },
          { label: adaptiveStrategy ? 'Engagement' : 'Stepover', value: `${form.stepoverPercent}%`, short: `${form.stepoverPercent}% ${adaptiveStrategy ? 'engagement' : 'stepover'}`, changed: toDefault('stepoverPercent', (v) => `${v}%`) },
          inSteps(stepDownValue({ valueMM: form.stepDownMM, manual: form.stepDownManual, autoMM: autoStepMM, freshMM: seedStepDownMM(selectedTool), units, onManual: (v) => up('stepDownManual', v), onStep: (v) => up('stepDownMM', v) })),
          ...(hasAngle ? [{
            label: 'Angle', value: autoPassAngle ? 'Auto' : `${form.passAngleDeg}°`,
            changed: form.strategy === 'hybrid' ? toDefault('autoAngle', () => 'Auto') : toDefault('passAngleDeg', (v) => `${v}°`),
          }] : []),
          { label: 'Allowance', value: fmtLen(form.allowanceMM, units, 2), changed: toDefault('allowanceMM', (v) => fmtLen(v, units, 2)) },
          ...(adaptiveStrategy ? [] : [{ label: 'Ramp In', value: onOff(form.rampIn), changed: toDefault('rampIn', onOff) }]),
          { ...directionValue(form.direction, toDefault('direction', capital)), short: capital(form.direction) },
          ...(hasAngle ? [rowsValue('fillDirection')] : []),
        ]}>
        {/* 'hybrid' is shown as "Auto" — it picks per area: raster the open ground, contour
            around islands, adaptive on the junctions between them. Listed first as the one to
            reach for by default.
            'adaptive' is FreeCAD's Adaptive2d algorithm (cam/adaptiveFC).
            The ids are what saved projects store, so they stay as they are. */}
        <ToggleRow wrap label="Strategy" options={['hybrid', 'raster', 'contour', 'morph', 'adaptive'] as PocketStrategy[]} value={form.strategy} onChange={handleStrategyChange} labels={STRATEGY_LABELS} />
        <StepoverField id="pocket-f1" label={adaptiveStrategy ? 'Engagement' : 'Stepover'} percent={form.stepoverPercent}
          onPercent={(v) => up('stepoverPercent', v)} minPct={adaptiveStrategy ? 5 : 10} maxPct={adaptiveStrategy ? 60 : 90}
          toolDiaMM={selectedTool?.diameterMM} />
        <StepDownField stepDownMM={form.stepDownMM} onStep={(v) => up('stepDownMM', v)}
          autoMM={autoStepMM} manual={form.stepDownManual} onManual={(v) => up('stepDownManual', v)} />
        {/* Pass angle — the raster strategy, and Auto where it drives the raster sub-areas.
            Auto picks the angle per area that makes its passes longest; pin it when the cut
            direction matters for its own sake (grain, for instance). */}
        {(form.strategy === 'raster' || form.strategy === 'hybrid') && (
          <div>
            <label htmlFor="pocket-angle" className="block text-section uppercase text-tertiary mb-1">
              Angle <span className="text-tertiary normal-case">{autoPassAngle ? 'auto' : `${form.passAngleDeg}°`}</span>
            </label>
            {form.strategy === 'hybrid' && (
              <div className="flex items-center gap-2 mb-1">
                <input type="checkbox" id="pocket-auto-angle" checked={form.autoAngle}
                  onChange={(e) => up('autoAngle', e.target.checked)} className="accent-tint-select-fg" />
                <label htmlFor="pocket-auto-angle" className="text-body text-secondary cursor-pointer">
                  Auto <span className="text-secondary">(longest passes per area)</span>
                </label>
              </div>
            )}
            <input
              id="pocket-angle"
              type="range" min={0} max={180} step={5}
              value={form.passAngleDeg}
              disabled={autoPassAngle}
              onChange={(e) => up('passAngleDeg', parseInt(e.target.value))}
              className="w-full accent-tint-select-fg disabled:opacity-40 disabled:cursor-not-allowed"
            />
          </div>
        )}
        <ToggleRow label="Direction" options={['climb', 'conventional'] as CuttingDirection[]} value={form.direction} onChange={(v) => up('direction', v)} />
        {hasAngle && rowsField('fillDirection')}
        <div>
          <label htmlFor="pocket-stock-allowance" className="block text-section uppercase text-tertiary mb-1">Stock Allowance</label>
          <LengthInput id="pocket-stock-allowance" valueMM={form.allowanceMM} minMM={-5} maxMM={5} stepMM={0.05}
            onChangeMM={(v) => up('allowanceMM', v)} />
          <p className={`${noteCls} mt-0.5`}>Stock left on walls; negative grows the pocket.</p>
        </div>
        {adaptiveStrategy ? (
          <p className={noteCls}>Adaptive always enters on a helix — its deeper step down is no place for a plunge.</p>
        ) : (
          <CheckRow id="pocket-ramp-in" checked={form.rampIn} onChange={(v) => up('rampIn', v)}
            label="Ramp In" hint="2× dia, 50% feed" />
        )}
      </ToolSection>
      <ToolSection id="pocket-finishing" oneOf={TOOL_BOXES} feedsOf={finishOp && finishTool && { op: finishOp, tool: finishTool }} title="Finishing" pickerId="pocket-finish-pick"
        picker={<ToolPicker id="pocket-finish-pick" tools={cutters} value={form.finishToolId}
          onChange={(id) => {
            const t = id === FINISH_SELF ? selectedTool : tools.find((x) => x.id === id)
            // A step-down chosen for one cutter is not one for another (src/panels/CLAUDE.md).
            setForm((f) => ({ ...f, finishToolId: id, ...(t ? { finishStepDownMM: seedStepDownMM(t), finishStepDownManual: false } : {}) }))
          }}
          none={[
            { value: NO_FINISH, label: 'None' },
            { value: FINISH_SELF, label: 'Same tool — no tool change' },
          ]} />}
        values={!finishTool ? [] : [
          { label: 'Floor', value: floorOn ? mm2(form.floorStockMM) : 'Off', short: `Floor ${floorOn ? mm2(form.floorStockMM) : 'off'}`, changed: form.finishFloor && form.finishWalls && { to: 'Off', reset: () => { up('finishFloor', false); up('floorStockMM', fresh.floorStockMM) } } },
          { label: 'Walls', value: form.finishWalls ? mm2(form.wallStockMM) : 'Off', short: `Walls ${form.finishWalls ? mm2(form.wallStockMM) : 'off'}`,
            changed: !form.finishWalls ? { to: mm2(fresh.wallStockMM), reset: () => { up('finishWalls', true); up('wallStockMM', fresh.wallStockMM) } } : toDefault('wallStockMM', mm2) },
          { label: 'Stepover', value: `${form.finishStepoverPercent}%`, short: `${form.finishStepoverPercent}% stepover`, changed: toDefault('finishStepoverPercent', (v) => `${v}%`) },
          inSteps(stepDownValue({ valueMM: form.finishStepDownMM, manual: form.finishStepDownManual, autoMM: finishStepMM, freshMM: seedStepDownMM(finishTool), units, onManual: (v) => up('finishStepDownManual', v), onStep: (v) => up('finishStepDownMM', v) })),
          ...(form.finishWalls ? [{ label: 'Spring Pass', value: onOff(form.springPass), changed: toDefault('springPass', onOff) }] : []),
          ...(floorOn ? [{ label: 'Strategy', value: strategyName(form.finishStrategy), changed: toDefault('finishStrategy', strategyName) }] : []),
          ...(finishHasRows ? [rowsValue('finishFillDirection')] : []),
        ]}>
        <p className={noteCls}>
          {!form.finishWalls
            ? 'Goes over the floor only. The clearing tool cuts the walls to size.'
            : <>{reachesCorners
              ? 'Cuts the corners the clearing tool could not reach, then the walls in one lap at full depth.'
              : 'Cuts the walls in one lap at full depth. A smaller tool would also reach further into the corners.'}
              {' '}An area too narrow to leave stock in gets no lap.</>}
        </p>
        <StepoverField id="pocket-finish-stepover" percent={form.finishStepoverPercent}
          onPercent={(v) => up('finishStepoverPercent', v)} minPct={5} maxPct={60} toolDiaMM={finishTool?.diameterMM} />
        <StepDownField stepDownMM={form.finishStepDownMM} onStep={(v) => up('finishStepDownMM', v)}
          autoMM={finishStepMM} manual={form.finishStepDownManual} onManual={(v) => up('finishStepDownManual', v)} />
        <div>
          {/* One of the two is always on: unticking the last would leave a finish that cuts nothing. */}
          <CheckRow id="pocket-finish-walls" checked={form.finishWalls}
            onChange={(v) => setForm((f) => ({ ...f, finishWalls: v, ...(v ? {} : { finishFloor: true }) }))}
            label="Finish Walls" hint="corners and one lap" />
          {form.finishWalls && (
            <div className="mt-1.5 space-y-2.5">
              <div>
                <label htmlFor="pocket-wall-stock" className="block text-section uppercase text-tertiary mb-1">Leave on Walls</label>
                <LengthInput id="pocket-wall-stock" valueMM={form.wallStockMM} minMM={0.05} maxMM={3} stepMM={0.05}
                  onChangeMM={(v) => up('wallStockMM', v)} />
              </div>
              <CheckRow id="pocket-spring-pass" checked={form.springPass} onChange={(v) => up('springPass', v)}
                label="Spring Pass" hint="go round the walls twice" />
            </div>
          )}
        </div>
        <div>
          <CheckRow id="pocket-finish-floor" checked={floorOn}
            onChange={(v) => setForm((f) => ({ ...f, finishFloor: v, ...(v ? {} : { finishWalls: true }) }))}
            label="Finish Floor" hint="go over all of it" />
          {floorOn && (
            <div className="mt-1.5 space-y-2.5">
              <div>
                <label htmlFor="pocket-floor-stock" className="block text-section uppercase text-tertiary mb-1">Leave on Floor</label>
                <LengthInput id="pocket-floor-stock" valueMM={form.floorStockMM} minMM={0.05} maxMM={3} stepMM={0.05}
                  onChangeMM={(v) => up('floorStockMM', v)} />
              </div>
              <ToggleRow wrap label="Floor Strategy" options={['hybrid', 'raster', 'contour', 'morph'] as PocketStrategy[]}
                value={form.finishStrategy} onChange={(v) => up('finishStrategy', v)} labels={STRATEGY_LABELS} />
              {finishHasRows && rowsField('finishFillDirection')}
            </div>
          )}
        </div>
      </ToolSection>
      <FormNotice msg={skippedOpenMsg(skippedOpen, 'a pocket')} />
      <FormNotice msg={noticeMsg} />
      <FormError msg={errorMsg} />
      <OpSummary />
      <BatchPathList groups={groups} addedIds={rev.addedIds} removed={rev.removed} editing={!!editOp} />
      <GenerateBtn
        disabled={groups.length === 0 || !selectedTool || generating || form.depthMM <= 0}
        generating={generating}
        onClick={handleGenerate}
        label={generateLabel(!!editOp, updating)}
        reason={forceKeyHeld ? undefined : generateReason(generateArgs())}
        title="Shift-click to force the selected strategy on shapes it would otherwise decline"
      />
    </FormShell>
  )
}
