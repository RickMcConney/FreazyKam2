// ─── Profile form ─────────────────────────────────────────────────────────────
import { useOpForm, usePathBatch, OpFormFooter } from './opForm'
import { type FormGenerateArgs } from '../../ops/batchGenerate'
import { FormShell, ToggleRow, DepthField, StepDownField, ToolSection, useAutoStepDownMM, defaultsFor, sizedFor, stepDownValue, directionValue, capital, noteCls, onOff, StartRow, useStartZ, toolsOfType, pickToolId, LengthInput, NoPathBanner, CheckRow, BatchPathList } from './shared'
import { ToolPicker } from './ToolPicker'
import InfoPopover from '../../components/InfoPopover'
import { supersededProfiles } from '../../ops/reviseBatch'
import { ProfileTabs } from './ProfileTabs'
import { useRegionPicking } from './useRegionPicking'
import { flattenCached, skipOpenPaths, skippedOpenMsg } from '../../ops/containment'
import { isOpenSubpath } from '../../cam/pathFlattener'
import { outermostPaths } from '../../ops/selectionKinds'
import { type StartFrom, profileCutMarginMM, profileReliefMarginMM } from '../../cam/startHeight'
import { useMemo } from 'react'
import { useToolStore, type CuttingDirection, type OpenDirection } from '../../store/toolStore'
import { useToolpathStore, pathIdsOf, type AnyOperation, type CutSide, type ProfileOperation } from '../../store/toolpathStore'
import { useFormDefaultsStore, mergeWithDefaults } from '../../store/formDefaultsStore'
import { usePathsStore, type ImportedPath } from '../../store/pathsStore'
import { useSelectedPathsInOrder } from '../../store/pathsStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { seedStepDownMM } from '../../cam/feeds'
import { regenerateMany } from '../../cam/regenerate'
import { CornerReliefField } from './CornerReliefField'
import { DEFAULT_RELIEF_SHORT_PCT, type ReliefSetting } from '../../cam/cornerRelief'
import { DEFAULT_BRIDGE_MAX_MM, DEFAULT_CORNER_TOLERANCE_MM, DEFAULT_FINISH_PASS_MM, PROFILE_TOOL_TYPES, profileFormDefaults, profileSaveKeys, savedProfileFor, newOpForm } from '../../ops/opDefaults'
import { maxCutRadiusMM, toolRadiusAtHeight } from '../../cam/geom'

interface ProfileFormState {
  toolId: string
  side: CutSide
  depthMM: number
  /** The depth as a % of the stock (BaseOperation.depthPercent); `depthMM` follows it. */
  depthPercent?: number
  stepDownMM: number
  /** The step-down was typed over the auto one (see BaseOperation.stepDownManual). */
  stepDownManual: boolean
  direction: CuttingDirection
  /** The passes of open lines, which `direction` says nothing about. Centerline only. */
  openDirection: OpenDirection
  rampIn: boolean
  allowanceMM: number
  roundCorners: boolean
  cornerToleranceMM: number
  /** CORNER RELIEF — stored on the op as `cornerRelief` (absent = none) and `reliefShortPct`. */
  cornerRelief: ReliefSetting
  reliefShortPct: number
  /** FINISHING PASS — stored on the op as `finishPassMM` (0 = off) and `springPass`. */
  finishPass: boolean
  finishPassMM: number
  springPass: boolean
  /** OPTIMIZE PATH — outside profiles of several paths only. Stored on the op as `sharedLines`. */
  sharedLines: boolean
  /** With it on: whether the routing may cut through waste to join toolpaths, and how far. */
  bridgeGaps: boolean
  bridgeMaxMM: number
  startFrom: StartFrom
}

const OPEN_DIRECTION_LABEL: Record<OpenDirection, string> = { mixed: 'Mixed', oneWay: 'One way' }
const openWord = (v: OpenDirection) => OPEN_DIRECTION_LABEL[v]

const OPTIMIZE_HELP = `One operation for the whole sheet. The cuts are joined into as few continuous toolpaths as possible, carrying straight on through junctions so the machine need not slow for a corner, and the tool stays down in kerf already cut instead of lifting.

Where two parts stand exactly one cutter apart (Nest with Gap: Cutter) the line between them is cut once. With a Finishing Pass they must stand further apart: nest with Gap: Toolpaths. Each part then gets a finishing lap of its own. Corner rounding is off.`

const BRIDGE_HELP = `May cut straight across a gap between two parts, up to the distance set, when that joins two toolpaths and saves time. Never closer to a part than its own cut, never through a tab, never out into free stock.

Waste a bridge cuts free is not held — use tape or clamps. Bridges show orange in the preview.`

export function ProfileForm({ onClose, editOp }: { onClose: () => void; editOp?: ProfileOperation }) {
  // Individual selectors, not whole-store destructuring — see DrillForm.
  const tools = useToolStore((s) => s.tools)
  const paths = usePathsStore((s) => s.paths)
  // PICK ORDER, not z-order: operations are cut in the order they were created
  // (see cam/startOptimizer), so the order the paths were clicked in IS the order the
  // machine will run them. Selecting three circles 1, 2, 3 cuts them 1, 2, 3.
  const allSelPaths = useSelectedPathsInOrder()
  // Region picking, as in the Pocket form: a click inside an area that separate lines
  // enclose makes a closed path of it to cut inside or outside — see useRegionPicking.
  useRegionPicking('profile')
  const load = useFormDefaultsStore((s) => s.load)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const units = useWorkpieceStore((s) => s.units)

  // A profile needs a side-cutting edge — see PROFILE_TOOL_TYPES.
  const cutters = toolsOfType(tools, PROFILE_TOOL_TYPES)
  const defaultTool = cutters[0]
  const { form, setForm, up, setTool, selectedTool } = useOpForm<ProfileFormState>(() => {
    const base = editOp ? {
      toolId: editOp.toolId, side: editOp.side, depthMM: editOp.depthMM, depthPercent: editOp.depthPercent,
      stepDownMM: editOp.stepDownMM, stepDownManual: editOp.stepDownManual ?? false, direction: editOp.direction, openDirection: editOp.openDirection ?? 'mixed', rampIn: editOp.rampIn ?? false,
      allowanceMM: editOp.allowanceMM ?? 0,
      // A profile saved before the option existed has none, and stays unrounded.
      roundCorners: (editOp.cornerToleranceMM ?? 0) > 0,
      cornerToleranceMM: (editOp.cornerToleranceMM ?? 0) > 0 ? editOp.cornerToleranceMM! : DEFAULT_CORNER_TOLERANCE_MM,
      cornerRelief: (editOp.cornerRelief ?? 'none') as ReliefSetting,
      reliefShortPct: editOp.reliefShortPct ?? DEFAULT_RELIEF_SHORT_PCT,
      finishPass: (editOp.finishPassMM ?? 0) > 0,
      finishPassMM: (editOp.finishPassMM ?? 0) > 0 ? editOp.finishPassMM! : DEFAULT_FINISH_PASS_MM,
      springPass: editOp.springPass ?? false,
      sharedLines: editOp.sharedLines ?? false,
      bridgeGaps: (editOp.bridgeMaxMM ?? 0) > 0,
      bridgeMaxMM: (editOp.bridgeMaxMM ?? 0) > 0 ? editOp.bridgeMaxMM! : DEFAULT_BRIDGE_MAX_MM,
      // Legacy ops stay on stock top — see PocketForm.
      startFrom: editOp.startFrom ?? { mode: 'stock' },
    } : newOpForm(savedProfileFor(load), profileFormDefaults(defaultTool, thicknessMM), tools)
    return { ...base, toolId: pickToolId(base.toolId, cutters) }
  })
  // A sided cut needs an interior to be on a side of, so open paths in the selection (a
  // label inside each part) are left out rather than failing their operations — see
  // skipOpenPaths. A centerline cut follows a stroke, so it keeps them.
  const { closed: sidedPaths, skipped: skippedOpen } = form.side === 'centerline'
    ? { closed: allSelPaths, skipped: 0 }
    : skipOpenPaths(allSelPaths)
  // And an OUTSIDE cut goes round the part, not round its holes and lettering: cutting
  // outside a hole widens it by a tool diameter, which is never what selecting a whole
  // part meant. The Select Only bar is how to cut the inner paths on purpose.
  const { outer: selPaths, skipped: skippedInner } = form.side === 'outside'
    ? outermostPaths(sidedPaths)
    : { outer: sidedPaths, skipped: 0 }
  const batch = usePathBatch<ProfileOperation, ProfileFormState>('profile', profileSaveKeys, editOp, selPaths)
  const { operations, session, selfOpId } = batch
  // A SHARED-LINE profile is one operation over a whole sheet (`pathId` + `pathIds`), so
  // editing it revises that list rather than a batch: the selection is the sheet, and an
  // empty selection — a click on blank canvas — leaves the sheet alone (one clicked empty in the list does not).
  const sharedEdit = !!editOp?.sharedLines && !!editOp.pathIds
  const sheetPaths = sharedEdit
    ? [editOp!.pathId, ...editOp!.pathIds!].flatMap((id) => paths.find((p) => p.id === id) ?? [])
    : []
  const selectedPaths = sharedEdit
    ? (selPaths.length > 0 || batch.emptied ? selPaths : sheetPaths)
    : batch.selectedPaths
  const sheetIds = new Set(sheetPaths.map((p) => p.id))
  const selectedIds = new Set(selectedPaths.map((p) => p.id))
  const addedIds = sharedEdit
    ? new Set(selectedPaths.filter((p) => !sheetIds.has(p.id)).map((p) => p.id))
    : batch.addedIds
  const removedPaths = sharedEdit ? sheetPaths.filter((p) => !selectedIds.has(p.id)) : batch.removed
  // Climb and conventional are ways ROUND a shape; an open line has its own choice instead. A
  // path can hold both (a drawing brought in as one).
  const { hasOpen, hasClosed } = useMemo(() => {
    const subpaths = form.side === 'centerline' ? selectedPaths.flatMap(flattenCached).filter((s) => s.length >= 2) : []
    const hasOpen = subpaths.some(isOpenSubpath)
    return { hasOpen, hasClosed: !hasOpen || subpaths.some((s) => !isOpenSubpath(s)) }
  }, [form.side, selectedPaths])
  const openLabel = hasClosed ? 'Open Lines' : 'Direction'
  // Not on a centerline cut (no wall), which hides the controls: a hidden setting must not act.
  const finishing = form.finishPass && form.side !== 'centerline'
  // How far the tool reaches past the path — the same definition the stamp and the
  // staleness check use, so the start height previewed here is the one generated.
  const footprintD = selectedPaths[0]?.d ?? ''
  const reliefMarginMM = useMemo(() => profileReliefMarginMM(form, selectedTool, footprintD), [form, selectedTool, footprintD])
  const cutMarginMM = Math.max(reliefMarginMM, profileCutMarginMM(form.side, selectedTool, form.allowanceMM, finishing ? form.finishPassMM : 0))
  const startZ = useStartZ(form.startFrom, footprintD, cutMarginMM, selfOpId)
  // A tapered/round tool that never reaches full diameter at this depth offsets by less
  // than its radius, so the wall it leaves is a taper that meets the path at the surface.
  // Say so — otherwise the toolpath just looks like it's in the wrong place.
  const cutRadiusMM = selectedTool ? toolRadiusAtHeight(selectedTool, form.depthMM) : 0
  // Compared against the tool's WIDEST cutting radius, not `diameterMM / 2` — a taper
  // stores its tip there, and at any depth it cuts wider than that, so the old test
  // could never fire for one.
  const profileNoun = selectedTool?.type === 'vbit' ? 'V'
    : selectedTool?.type === 'taper' ? 'taper' : 'ball'
  const taperHint = selectedTool && form.side !== 'centerline'
    && cutRadiusMM < maxCutRadiusMM(selectedTool) - 1e-6
    ? `Offset ${fmtLen(cutRadiusMM, units)} — the ${profileNoun} profile at ${fmtLen(form.depthMM, units)} deep, so the cut meets the path at the start surface and the wall below is tapered.`
    : null
  // What the allowance does to the number the calipers read. The wall moves by the
  // allowance, so the MEASURED size moves by twice it — that factor of two is the whole
  // reason this line is here.
  //
  // The allowance is where the FINISHED wall lands. This op's own Finishing Pass cuts TO
  // it (cam/profile: the depth passes stand `finish` further off, the finish sweeps at the
  // allowance), so it never takes the allowance off — only a separate profile at 0 does.
  // The hint said "stock left for a finishing pass", which read as the opposite.
  const a = form.allowanceMM
  const opening = form.side === 'inside'
  const thing = opening ? 'opening' : 'part'
  const finishNote = finishing ? ' The Finishing Pass below cuts to this wall too, so it leaves the stock on.' : ''
  const allowanceHint = a === 0
    ? 'Leaves stock on the wall, for a second profile at 0 to finish later; negative cuts past the line for a looser fit.'
    : a > 0
      ? `${fmtLen(a, units)} left on the wall — the ${thing} comes out ${fmtLen(2 * a, units)} ${opening ? 'under' : 'over'}size until a second profile at 0 takes it off.${finishNote}`
      : `Cuts ${fmtLen(-a, units)} past the line — the ${thing} comes out ${fmtLen(-2 * a, units)} ${opening ? 'over' : 'under'}size.`
  // Optimize Path routes the outside cuts of several parts as one network. Corner rounding
  // is off and hidden while it is on: it moves a corner of one part's cut path off the line
  // its neighbour shares. Stock allowance stays — it moves every cut path alike.
  const canShare = form.side === 'outside' && selectedPaths.length > 1
  const sharing = canShare && form.sharedLines
  // Ticking or unticking it on an existing profile changes what KIND of operation it is —
  // one per part, or one for the whole sheet — so a Regenerate then replaces the batch with
  // the other kind, in the same program slot and as one step (reviseBatchPaths).
  const converting = !!editOp && sharing !== sharedEdit
  // In a new form, what it has already made the other way — see supersededProfiles.
  const sheetKey = `shared:${selectedPaths.map((p) => p.id).sort().join(',')}`
  const superseded = editOp ? { replace: [], trim: [] } : supersededProfiles(
    session.liveEntries().flatMap(({ key, opId }) => {
      const op = operations.find((o) => o.id === opId)
      return op ? [{ key, opId, sheet: key.startsWith('shared:'), parts: pathIdsOf(op) }] : []
    }), selectedIds, sharing ? sheetKey : null)
  const updating = !editOp && selectedPaths.length > 0 && (superseded.replace.length > 0
    || (sharing ? !!session.liveOpId(sheetKey) : batch.updating))

  // A NEW profile switching side takes that side's own saved settings — its tool, depth and
  // the rest (opDefaults `savedProfileFor`); a side never generated keeps what the form has.
  // An EDITED one only changes side: that is adjusting this operation, and swapping its tool
  // and depth out from under it would be a surprise. Start From stays, and the step-down
  // goes back to auto as it does for any new operation (see StepDownField).
  function changeSide(side: CutSide) {
    const own = editOp ? null : savedProfileFor(load, side)
    if (!own) { up('side', side); return }
    setForm((f) => {
      const merged = mergeWithDefaults<ProfileFormState & Record<string, unknown>>(own, { ...f }, tools)
      // Its own percentage or none: this side's must not ride along with that side's mm.
      return { ...merged, depthPercent: own.depthPercent as number | undefined, side, startFrom: f.startFrom, stepDownManual: false, toolId: pickToolId(merged.toolId, cutters) }
    })
  }

  // What Generate would write — also asked on every render, for whether it would change anything.
  function generateArgs(): FormGenerateArgs | null {
    if (selectedPaths.length === 0 || !selectedTool) return null
    const tool = selectedTool
    const { toolId, side, depthMM, depthPercent, stepDownMM, stepDownManual, direction, rampIn, allowanceMM, startFrom } = form
    const cornerToleranceMM = form.roundCorners && side !== 'centerline' && !sharing ? form.cornerToleranceMM : 0
    const finishPassMM = finishing ? form.finishPassMM : 0
    const springPass = finishing && form.springPass
    // Not with Optimize Path, whose routed network has no loop of its own to relieve.
    const cornerRelief: ReliefSetting = side !== 'centerline' && !sharing ? form.cornerRelief : 'none'
    const { reliefShortPct } = form
    // Whatever the shape, as the MCP writes it: it does nothing on a closed one.
    const openDirection = side === 'centerline' ? form.openDirection : undefined
    if (sharing) {
      const [first, ...rest] = selectedPaths
      const bridgeMaxMM = form.bridgeGaps ? form.bridgeMaxMM : 0
      return {
        settings: { toolId, side: 'outside', depthMM, depthPercent, stepDownMM, stepDownManual, direction, rampIn, allowanceMM, cornerToleranceMM: 0, finishPassMM, springPass, sharedLines: true, bridgeMaxMM, cornerRelief: 'none', reliefShortPct, startFrom },
        items: [{
          key: sharedEdit ? editOp!.id : sheetKey,
          op: sharedEdit ? editOp : undefined,
          name: `Profile: ${selectedPaths.length} parts, optimized (${tool.name})`,
          fields: { pathId: first.id, pathIds: rest.map((p) => p.id) },
        }],
        session, editOp,
        // One op per part becoming one for the sheet: every member of the batch goes.
        dropIds: converting ? batch.batch.map((o) => o.id) : [],
        replace: superseded.replace,
      }
    }
    const item = (path: ImportedPath, op?: ProfileOperation) =>
      ({ key: path.id, op, name: `Profile: ${path.name} (${tool.name})`, fields: { pathId: path.id } })
    return {
      settings: { toolId, side, depthMM, depthPercent, stepDownMM, stepDownManual, direction, openDirection, rampIn, allowanceMM, cornerToleranceMM, finishPassMM, springPass, sharedLines: false, bridgeMaxMM: 0, cornerRelief, reliefShortPct, startFrom },
      items: converting
        // The sheet becoming one op per part: every part is a new op, and the sheet goes.
        ? selectedPaths.map((path) => item(path))
        : batch.items(item),
      session, editOp, dropIds: converting ? [editOp!.id] : batch.dropIds,
      replace: superseded.replace,
    }
  }

  async function handleGenerate() {
    const args = generateArgs()
    if (!args) return
    // A sheet made earlier that also covers parts not selected now goes on cutting those alone.
    const { trim } = superseded
    if (trim.length > 0) {
      const { updateOperations } = useToolpathStore.getState()
      updateOperations(trim.map(({ opId, left }) => {
        const [pathId, ...pathIds] = left
        const parts = left.length > 1 ? `${left.length} parts, optimized` : usePathsStore.getState().paths.find((p) => p.id === pathId)?.name ?? '1 part'
        const name = operations.find((o) => o.id === opId)?.name.replace(/\d+ parts, optimized/, () => parts)
        return { id: opId, updates: { pathId, pathIds, ...(name ? { name } : {}) } as Partial<AnyOperation> }
      }))
    }
    await batch.generate(args, form)
    if (trim.length > 0) regenerateMany(useToolpathStore.getState().operations.filter((o) => trim.some((t) => t.opId === o.id)))
  }

  const fresh = profileFormDefaults(selectedTool, 0) as ProfileFormState
  const toDefault = defaultsFor<ProfileFormState>(form, fresh, up)
  const autoStepMM = useAutoStepDownMM(selectedTool, form.stepDownMM, form.depthMM)
  const mm2 = (v: number) => fmtLen(v, units, 2)
  const sized = sizedFor<ProfileFormState>(form, fresh, up)
  const sided = form.side !== 'centerline'

  return (
    <FormShell title={editOp ? `Edit Profile${selectedPaths.length > 1 ? ` — ${selectedPaths.length} paths` : ''}` : 'New Profile'} onClose={onClose}>
      {selectedPaths.length === 0 && <NoPathBanner editing={!!editOp} />}
      <ToggleRow label="Cut Side" options={['inside', 'outside', 'centerline'] as CutSide[]} value={form.side} onChange={changeSide} />
      {canShare && (
        <div>
          <div className="flex items-center gap-1.5">
            <CheckRow id="profile-shared-lines" checked={form.sharedLines} onChange={(v) => up('sharedLines', v)}
              label="Optimize Path" />
            <InfoPopover text={OPTIMIZE_HELP} />
          </div>
          {form.sharedLines && (
            <div className="mt-1.5">
              <div className="flex items-center gap-1.5">
                <CheckRow id="profile-bridge-gaps" checked={form.bridgeGaps} onChange={(v) => up('bridgeGaps', v)}
                  label="Bridge Gaps Through Waste" />
                <InfoPopover text={BRIDGE_HELP} />
              </div>
              {form.bridgeGaps && (
                <LengthInput id="profile-bridge-max" valueMM={form.bridgeMaxMM} minMM={1} maxMM={500} stepMM={1}
                  onChangeMM={(v) => up('bridgeMaxMM', v)} />
              )}
            </div>
          )}
        </div>
      )}
      <DepthField depthMM={form.depthMM} percent={form.depthPercent} onDepth={(mm, pct) => setForm((f) => ({ ...f, depthMM: mm, depthPercent: pct }))}
        maxDepthMM={selectedTool?.maxDepthMM} startZMM={startZ.zMM} />
      {sided && !sharing && (
        <CornerReliefField id="profile-relief-short" value={form.cornerRelief} shortPct={form.reliefShortPct}
          toolDiaMM={selectedTool?.diameterMM} onChange={(v) => up('cornerRelief', v)} onShortPct={(v) => up('reliefShortPct', v)} />
      )}
      <StartRow brief value={form.startFrom} onChange={(v) => up('startFrom', v)} resolved={startZ} opId={selfOpId} />
      <ToolSection id="profile-tool" feedsOf={batch.feedOp && selectedTool && { op: batch.feedOp, tool: selectedTool }} title="Tool" pickerId="profile-tool-pick"
        picker={<ToolPicker id="profile-tool-pick" tools={cutters} value={form.toolId} onChange={setTool} />}
        values={!selectedTool ? [] : [
          stepDownValue({ valueMM: form.stepDownMM, manual: form.stepDownManual, autoMM: autoStepMM, freshMM: seedStepDownMM(selectedTool), units, onManual: (v) => up('stepDownManual', v), onStep: (v) => up('stepDownMM', v) }),
          { label: 'Ramp In', value: onOff(form.rampIn), changed: toDefault('rampIn', onOff) },
          ...(sided ? [{ label: 'Allowance', value: mm2(form.allowanceMM), changed: toDefault('allowanceMM', mm2) }] : []),
          ...(sided ? [
            sized('Finishing', 'finishPass', 'finishPassMM', mm2),
            ...(form.finishPass ? [{ label: 'Spring', value: onOff(form.springPass), changed: toDefault('springPass', onOff) }] : []),
          ] : []),
          ...(sided && !sharing ? [sized('Corners', 'roundCorners', 'cornerToleranceMM', mm2)] : []),
          ...(hasClosed ? [directionValue(form.direction, toDefault('direction', capital))] : []),
          ...(hasOpen ? [{ label: openLabel, value: openWord(form.openDirection), changed: toDefault('openDirection', openWord) }] : []),
        ]}>
        {taperHint && <p className={noteCls}>{taperHint}</p>}
        <StepDownField stepDownMM={form.stepDownMM} onStep={(v) => up('stepDownMM', v)}
          autoMM={autoStepMM} manual={form.stepDownManual} onManual={(v) => up('stepDownManual', v)} />
        {hasClosed && <ToggleRow label="Direction" options={['climb', 'conventional'] as CuttingDirection[]} value={form.direction} onChange={(v) => up('direction', v)} />}
        {hasOpen && (
          <div>
            <ToggleRow label={openLabel} options={['mixed', 'oneWay'] as OpenDirection[]} labels={OPEN_DIRECTION_LABEL} value={form.openDirection} onChange={(v) => up('openDirection', v)} />
            <p className={`${noteCls} mt-0.5`}>
              {form.openDirection === 'mixed'
                ? 'Each depth is cut the other way from the last, with no lift between.'
                : 'Every depth is cut from the start of the line: the tool lifts and goes back for each one, which takes longer.'}
            </p>
          </div>
        )}
        {/* Hidden for centerline: there is no side for stock to be left on, and a field that
            silently does nothing is worse than an absent one. */}
        {sided && (
          <div>
            <label htmlFor="profile-stock-allowance" className="block text-section uppercase text-tertiary mb-1">Stock Allowance</label>
            <LengthInput id="profile-stock-allowance" valueMM={form.allowanceMM} minMM={-5} maxMM={5} stepMM={0.05}
              onChangeMM={(v) => up('allowanceMM', v)} />
            <p className={`${noteCls} mt-0.5`}>{allowanceHint}</p>
          </div>
        )}
        {/* Hidden for centerline: no wall to finish. */}
        {form.side !== 'centerline' && (
          <div>
            <CheckRow id="profile-finish-pass" checked={form.finishPass} onChange={(v) => up('finishPass', v)}
              label="Finishing Pass" hint="one last pass at full depth" />
            {form.finishPass && (
              <>
                <LengthInput id="profile-finish-pass-mm" valueMM={form.finishPassMM} minMM={0.05} maxMM={3} stepMM={0.05}
                  onChangeMM={(v) => up('finishPassMM', v)} />
                <p className="text-label text-secondary mt-0.5">
                  The depth passes stay {fmtLen(form.finishPassMM, units)} off the wall; one pass at full
                  depth then takes it off, so the wall is cut in a single light sweep with no step
                  lines. It runs after every depth pass, so a part is finished while its tabs still
                  hold it — without tabs, hold it down some other way.
                </p>
                <div className="mt-1.5">
                  <CheckRow id="profile-spring-pass" checked={form.springPass} onChange={(v) => up('springPass', v)}
                    label="Spring Pass" hint="repeat it once" />
                </div>
              </>
            )}
          </div>
        )}
        <CheckRow id="profile-ramp-in" checked={form.rampIn} onChange={(v) => up('rampIn', v)}
          label="Ramp In" hint="2× dia, 50% feed" />
        {/* Also hidden for centerline: there is no part side to pull the path away from. */}
        {form.side !== 'centerline' && !sharing && (
          <div>
            <CheckRow id="profile-round-corners" checked={form.roundCorners} onChange={(v) => up('roundCorners', v)}
              label="Round Inside Corners" hint="so the machine need not stop" />
            {form.roundCorners && (
              <>
                <LengthInput id="profile-corner-tolerance" valueMM={form.cornerToleranceMM} minMM={0.01} maxMM={2} stepMM={0.05}
                  onChangeMM={(v) => up('cornerToleranceMM', v)} />
                <p className="text-label text-secondary mt-0.5">
                  The tool is round, so an inside corner already has its radius. Rounding the
                  path lets the machine keep its feed through the corner instead of braking
                  with the spindle running. It can leave up to {fmtLen(form.cornerToleranceMM, units)} in
                  the bottom of a corner, never cut into the part.
                </p>
              </>
            )}
          </div>
        )}
      </ToolSection>
      <ProfileTabs paths={selectedPaths} />
      <OpFormFooter errorMsg={batch.errorMsg}
        notices={[skippedInner === 0
        ? skippedOpenMsg(skippedOpen, `an ${form.side} profile`)
        : `${skippedInner + skippedOpen} paths skipped (${skippedInner} inside other shapes${skippedOpen ? `, ${skippedOpen} open` : ''}) — `
          + 'an outside profile cuts round the outermost closed shapes. Use Select Only to cut the rest.']}
        list={<BatchPathList groups={selectedPaths.map((boundary) => ({ boundary, islands: [] }))} addedIds={addedIds} removed={removedPaths} editing={!!editOp} />}
        disabled={selectedPaths.length === 0 || !selectedTool || form.depthMM <= 0} generating={batch.generating}
        onGenerate={handleGenerate} editing={!!editOp} updating={updating} args={generateArgs} />
    </FormShell>
  )
}
