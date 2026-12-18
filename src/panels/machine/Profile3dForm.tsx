// ─── 3D Profile form ──────────────────────────────────────────────────────────
import { FormShell, StepDownField, GenerateBtn, useSessionOps, toolsOfType, pickToolId, LengthInput, FormError, useSingleGenerate, ToggleRow, CheckRow, ToolSection, defaultsFor, stepDownValue, type SectionValue, noteCls } from './shared'
import { ToolPicker } from './ToolPicker'
import InfoPopover from '../../components/InfoPopover'
import { useState, useEffect, useMemo } from 'react'
import { NumericInput } from '../../components/NumericInput'
import { NUMERIC_HINT } from '../../components/parseNumeric'
import { ICON } from '../../theme'
import { AlertCircle, Spline } from 'lucide-react'
import { createModelOutline } from '../../tools/pathToolActions'
import { useUIStore } from '../../store/uiStore'
import { useToolStore, type PassDirection } from '../../store/toolStore'
import { type Profile3dOperation } from '../../store/toolpathStore'
import { useFormDefaultsStore, mergeWithDefaults } from '../../store/formDefaultsStore'
import { usePathsStore } from '../../store/pathsStore'
import { pathCell, sheetName, useSheetLayout } from '../../canvas/useSheets'
import { sameCell } from '../../cam/sheets'
import { modelLabels, pickModelPathId } from './modelPick'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { effectiveStepDownMM } from '../../cam/feeds'
import { profile3dDepthMM, modelBelowCut, MODEL_BELOW_CUT_MSG } from '../../cam/profile3d'
import { enclosingBoundaries } from '../../cam/boundaryCandidates'
import { depthMapFloorLevel } from '../../cam/depthMapMesh'
import { loadImageLuminance } from '../../io/imageLuminance'
import { PROFILE3D_FINISH_TOOL_TYPES, PROFILE3D_ROUGH_TOOL_TYPES, profile3dFormDefaults, profile3dOpFields, profile3dSettingsOf, DEFAULT_SKIP_FLAT_TOL_MM, type Profile3dSettings } from './opDefaults'

type Profile3dFormState = Profile3dSettings

// Mixed is the zigzag every 3D Profile was cut with before the setting existed.
const PASS_DIRECTIONS: readonly PassDirection[] = ['mixed', 'climb', 'conventional']

const DIRECTION_LABEL: Record<PassDirection, string> = { mixed: 'Mixed', climb: 'Climb', conventional: 'Conventional' }

const BOUNDARY_HELP = `How far out the cut goes. Draw a closed shape around the model to clear to it.

Model box: cuts down to the model's base all round it, the tool running its radius past the model's box so the sides come out clean.

Model outline: the same, round the model's own outline seen from above — a round model is cut round, not square.

Inside model outline: the tool's edge stays inside the outline, so it never runs down the steep side. Profile round the outline with a 2D Profile afterwards.

Stock: cuts down to the model's base, the tool running its radius past the stock's edge.

A path: the tool stays inside it; around the model it cuts down to the model's base.`

// The one-hand modes cost a lift and a rapid back per pass, on purpose.
const ONE_HAND_NOTE = 'Every pass is cut the same way, lifting and rapiding back to start the next. Mixed zigzags with no lift.'

const SKIP_TOP_HELP = `Surface at the stock top is never cut. Tick this to also skip a face that a mesh puts a hair below it: anything within the tolerance counts as done.`

const RAMP_HELP = `Enters each cut on a slope, at 50% feed, in both the roughing and the finishing. Off, the tool plunges straight down, and a ball nose hardly cuts at its tip.`

export function Profile3dForm({ onClose, editOp }: { onClose: () => void; editOp?: Profile3dOperation }) {
  // Individual selectors, not whole-store destructuring — see DrillForm.
  const tools = useToolStore((s) => s.tools)
  const paths = usePathsStore((s) => s.paths)
  const load = useFormDefaultsStore((s) => s.load)
  const autoFeedEnabled = useWorkpieceStore((s) => s.autoFeedEnabled)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const units = useWorkpieceStore((s) => s.units)

  // Finishing: a ball nose, bull nose, taper or end mill — profile3d dilates the height
  // map by the tool's own profile, so all are gouge-free by the same construction (a ball
  // nose and an end mill are finished against the triangles themselves: cam/dropCutter). No fall-back to the whole library; `canGenerate` gates it.
  // The ROUGHING bit is a ball nose or a flat end mill — the two shapes profile3d models
  // a rougher as. Any other type (a V-bit, a drill) would silently become no roughing pass
  // at all, so it is not offered.
  const finishTools = toolsOfType(tools, PROFILE3D_FINISH_TOOL_TYPES)
  const roughTools = toolsOfType(tools, PROFILE3D_ROUGH_TOOL_TYPES)
  const defaultTool = finishTools[0]
  // The model: an STL, or an imported picture read as a depth map (cam/depthMapMesh).
  const stlPaths = paths.filter((p) => !!p.stlSrc)
  const imagePaths = paths.filter((p) => !!p.imageSrc)
  const modelPaths = [...stlPaths, ...imagePaths]
  const selectedIds = usePathsStore((s) => s.selectedIds)
  // Copies of one model share its name; the list says where each is (modelPick).
  const cells = useSheetLayout()
  const doubleSided = useWorkpieceStore((s) => s.doubleSided)
  const widthMM = useWorkpieceStore((s) => s.widthMM)
  const heightMM = useWorkpieceStore((s) => s.heightMM)
  const labels = useMemo(() => modelLabels(modelPaths, (p) => {
    const cell = pathCell(p, { widthMM, heightMM })
    const k = cells.findIndex((c) => sameCell(c, cell))
    return k >= 0 ? sheetName(cell, k, doubleSided) : 'off the sheets'
  }), [modelPaths, cells, doubleSided, widthMM, heightMM])

  const [form, setForm] = useState<Profile3dFormState>(() => {
    const base: Profile3dFormState = editOp ? profile3dSettingsOf(editOp)
      : mergeWithDefaults(load('profile3d'), profile3dFormDefaults(defaultTool, thicknessMM, modelPaths[0]?.id ?? ''), tools)
    // A saved default's boundary path is an id from the session it was saved in. Kept, it
    // showed "Model box" in the select (no option matched) while the form still said
    // 'path', and Generate was disabled with nothing visible to say why.
    const staleBoundary = base.boundary === 'path' && !paths.some((p) => p.id === base.boundaryPathId)
    return { ...base,
      // A NEW operation cuts the selected model, as every other form cuts the selection.
      ...(editOp ? {} : { pathId: pickModelPathId(modelPaths, usePathsStore.getState().selectedIds, base.pathId) }),
      ...(staleBoundary ? { boundary: 'model' as const, boundaryPathId: '' } : {}),
      // A new operation starts on auto: a step-down pinned on the last job is not one for this.
      stepDownManual: editOp ? base.stepDownManual : false,
      toolId: pickToolId(base.toolId, finishTools),
      // '' is "no roughing pass" — an explicit choice, not a stale id.
      roughingToolId: base.roughingToolId === '' ? '' : pickToolId(base.roughingToolId, roughTools) }
  })
  // The tolerance the checkbox turns back on at — the last one typed, this session.
  const [skipTolLast, setSkipTolLast] = useState(() => form.skipFlatTolMM > 0 ? form.skipFlatTolMM : DEFAULT_SKIP_FLAT_TOL_MM)
  const session = useSessionOps()
  const { generating, errorMsg, generate } = useSingleGenerate<Profile3dFormState>('profile3d', 'profile3d', session)

  // Keep the model in step: a model clicked on the canvas while the form is open becomes the
  // one cut (not while editing an operation — that cuts its own model), and a model deleted
  // or imported after the form opened is caught here too.
  // Keyed on the model IDS, not their count: a swap in one edit (undo then re-import, a
  // delete and an add together) keeps the count and left the form on a deleted model.
  const modelIdsKey = modelPaths.map((p) => p.id).join()
  useEffect(() => {
    const id = pickModelPathId(modelPaths, editOp ? [] : selectedIds, form.pathId)
    if (id && id !== form.pathId) setForm((f) => ({ ...f, pathId: id }))
  }, [modelIdsKey, selectedIds]) // eslint-disable-line react-hooks/exhaustive-deps

  const selectedTool = tools.find((t) => t.id === form.toolId)
  const selectedPath = paths.find((p) => p.id === form.pathId)
  const isDepthMap = !!selectedPath?.imageSrc
  const hasModel = !!selectedPath && (isDepthMap || (!!selectedPath.stlSrc && !!selectedPath.stlModelBounds))
  // A depth map is finished by raster only: waterline ran out of memory on one. The form
  // keeps its own choice, so going back to an STL brings Waterline back.
  const strategy = isDepthMap ? 'raster' : form.finishStrategy
  // The picture's background level, as the carve will find it (cam/depthMapMesh) — shown so
  // the floor is not a silent guess. Decoded through the same cache the generate uses.
  const [floorLevel, setFloorLevel] = useState<number | null>(null)
  const imageSrc = selectedPath?.imageSrc
  useEffect(() => {
    setFloorLevel(null)
    if (!imageSrc) return
    let live = true
    loadImageLuminance(imageSrc).then((img) => { if (live) setFloorLevel(depthMapFloorLevel(img, form.invertDepth)) }, () => {})
    return () => { live = false }
  }, [imageSrc, form.invertDepth])
  // Offered as a boundary: the (up to three) closed paths that completely enclose the
  // model, tightest first. The one this op already uses stays on the list whatever it has
  // since become, so opening an op never quietly swaps its boundary.
  const boundaryPaths = useMemo(() => {
    const fits = selectedPath ? enclosingBoundaries(paths, selectedPath) : []
    const current = form.boundary === 'path' ? paths.find((p) => p.id === form.boundaryPathId) : undefined
    return current && !fits.includes(current) ? [...fits, current] : fits
  }, [paths, selectedPath, form.boundary, form.boundaryPathId])
  const roughingTool = form.roughingToolId ? tools.find((t) => t.id === form.roughingToolId) : undefined
  const hasRoughing = !!form.roughingToolId

  function handleToolChange(toolId: string) {
    const t = tools.find((x) => x.id === toolId)
    if (t) setForm((f) => ({ ...f, toolId }))
  }

  function up<K extends keyof Profile3dFormState>(k: K, v: Profile3dFormState[K]) {
    setForm((f) => ({ ...f, [k]: v }))
  }

  function handleGenerate() {
    if (!selectedTool || !selectedPath || !hasModel) return
    // The op's settings, written the same way whether it is new or edited: an unused
    // roughing or boundary field is cleared, not left behind from an earlier setting.
    // Re-Generate for a model this form already generated for updates that op in place.
    const { name, ...settings } = profile3dOpFields(form, selectedPath, selectedTool, roughingTool)
    void generate({ key: form.pathId, name, settings, editOp }, form)
  }

  const depthCutMM = profile3dDepthMM(form.maxDepthMM, thicknessMM)
  const nothingReached = modelBelowCut(form.modelTopMM, depthCutMM)
  const canGenerate = !nothingReached && !!selectedTool && PROFILE3D_FINISH_TOOL_TYPES.includes(selectedTool.type) && hasModel && !generating && form.maxDepthMM > 0
    && (!isDepthMap || form.reliefDepthMM > 0)
    && (form.boundary !== 'path' || boundaryPaths.some((p) => p.id === form.boundaryPathId))

  const fresh = profile3dFormDefaults(selectedTool, thicknessMM, form.pathId) as Profile3dFormState
  const toDefault = defaultsFor<Profile3dFormState>(form, fresh, up)
  const directionValue = (k: 'roughingDirection' | 'finishDirection'): SectionValue => ({
    label: 'Direction', value: DIRECTION_LABEL[form[k]], changed: toDefault(k, (v) => DIRECTION_LABEL[v]), wide: form[k] === 'conventional',
  })
  const autoRoughStepMM = autoFeedEnabled && roughingTool ? effectiveStepDownMM(roughingTool, form.roughingStepDownMM, depthCutMM) : null

  return (
    <FormShell title={editOp ? 'Edit 3D Profile' : 'New 3D Profile'} onClose={onClose}>
      {/* Model: an STL, or a picture read as a depth map */}
      <div>
        <label htmlFor="p3d-stl-model" className="block text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider mb-1">Model</label>
        {modelPaths.length === 0 ? (
          <p className="text-body text-amber-600 dark:text-amber-400 flex items-center gap-1">
            <AlertCircle size={ICON.sm} /> Import an STL or a depth map image first
          </p>
        ) : (
          <select id="p3d-stl-model"
            value={form.pathId}
            onChange={(e) => up('pathId', e.target.value)}
            className="w-full bg-gray-50 dark:bg-neutral-900 border border-gray-400 dark:border-neutral-700 rounded px-2 py-1 text-body text-gray-900 dark:text-neutral-100 focus:outline-none focus:border-blue-500"
          >
            {stlPaths.length > 0 && <optgroup label="STL">
              {stlPaths.map((p) => (
                <option key={p.id} value={p.id}>{labels.get(p.id) ?? p.name}</option>
              ))}
            </optgroup>}
            {imagePaths.length > 0 && <optgroup label="Depth map image">
              {imagePaths.map((p) => (
                <option key={p.id} value={p.id}>{labels.get(p.id) ?? p.name}</option>
              ))}
            </optgroup>}
          </select>
        )}
      </div>

      {/* A depth map's height comes from brightness: how tall, and which way up */}
      {isDepthMap && (
        <div>
          <label htmlFor="p3d-relief" className="block text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider mb-1">Relief Depth</label>
          <LengthInput id="p3d-relief" valueMM={form.reliefDepthMM} minMM={0.1} stepMM={0.5}
            onChangeMM={(v) => up('reliefDepthMM', v)} />
          <div className="flex items-center gap-1.5 mt-1">
            <CheckRow id="p3d-invert-depth" checked={form.invertDepth} onChange={(v) => up('invertDepth', v)} label="Dark is high" />
            <InfoPopover text={`${form.invertDepth ? 'Black' : 'White'} is the top of the relief. The background is ${fmtLen(form.reliefDepthMM, units)} below it, and anything ${form.invertDepth ? 'lighter' : 'darker'} is cut flat there.`
              + (floorLevel !== null ? ` Background: grey ${form.invertDepth ? 255 - floorLevel : floorLevel}${form.invertDepth ? ' and above' : ' and below'}.` : '')} />
          </div>
          {form.modelTopMM + form.reliefDepthMM > depthCutMM + 1e-9 && !nothingReached && (
            <p className="text-label text-amber-600 dark:text-amber-500 flex items-center gap-1 mt-0.5">
              <AlertCircle size={10} className="shrink-0" /> Deeper than Max Depth — the lowest parts are cut flat at {fmtLen(depthCutMM, units)}
            </p>
          )}
        </div>
      )}

      {/* Where the cut may go */}
      <div>
        <div className="flex items-center gap-1.5 mb-1">
          <label htmlFor="p3d-boundary" className="text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider">Boundary</label>
          <InfoPopover text={BOUNDARY_HELP} />
        </div>
        <select id="p3d-boundary"
          value={form.boundary === 'path' ? `path:${form.boundaryPathId}` : form.boundary}
          onChange={(e) => {
            const v = e.target.value
            if (v.startsWith('path:')) setForm((f) => ({ ...f, boundary: 'path', boundaryPathId: v.slice(5) }))
            else setForm((f) => ({ ...f, boundary: v as 'model' | 'outline' | 'outlineInside' | 'stock' }))
          }}
          className="w-full bg-gray-50 dark:bg-neutral-900 border border-gray-400 dark:border-neutral-700 rounded px-2 py-1 text-body text-gray-900 dark:text-neutral-100 focus:outline-none focus:border-blue-500"
        >
          <option value="model">Model box</option>
          {/* A depth map's outline is its box: only an STL has one of its own. */}
          {(!isDepthMap || form.boundary === 'outline') && <option value="outline">Model outline</option>}
          <option value="outlineInside">Inside model outline</option>
          <option value="stock">Stock</option>
          {boundaryPaths.map((p) => (
            <option key={p.id} value={`path:${p.id}`}>{p.name}</option>
          ))}
        </select>
        {form.boundary === 'outlineInside' && !!selectedPath?.stlSrc && (
          <button type="button"
            title="Adds the model's outline as a closed path, ready for a 2D Profile round the outside."
            onClick={() => {
              const r = createModelOutline(selectedPath)
              useUIStore.getState().showStatus('error' in r ? r.error : `Added ${r.paths[0].name} — profile it outside to cut the sides`, 'error' in r ? 'error' : 'info')
            }}
            className="w-full mt-1 flex items-center justify-center gap-1.5 py-1 text-body rounded border transition-colors bg-gray-50 dark:bg-neutral-900 border-gray-400 dark:border-neutral-700 text-gray-700 dark:text-neutral-300 hover:text-gray-900 dark:hover:text-neutral-100">
            <Spline size={ICON.sm} />Make Outline Path
          </button>
        )}
        {form.boundary === 'path' && !boundaryPaths.some((p) => p.id === form.boundaryPathId) && (
          <p className="text-label text-amber-600 dark:text-amber-500 flex items-center gap-1 mt-0.5">
            <AlertCircle size={10} className="shrink-0" /> Pick a path
          </p>
        )}
      </div>

      {/* How far below the stock top the model sits */}
      <div>
        <label htmlFor="p3d-model-top" className="block text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider mb-1">Model Top Below Stock</label>
        <LengthInput id="p3d-model-top" valueMM={form.modelTopMM} minMM={0} stepMM={0.5}
          onChangeMM={(v) => up('modelTopMM', v)} />
      </div>

      {/* Max depth */}
      <div>
        <label htmlFor="p3d-max-depth" className="block text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider mb-1">Max Depth</label>
        <LengthInput id="p3d-max-depth" valueMM={form.maxDepthMM} minMM={0.1} stepMM={0.5}
          onChangeMM={(v) => up('maxDepthMM', v)} />
        {nothingReached && (
          <p className="text-label text-amber-600 dark:text-amber-500 flex items-center gap-1 mt-0.5">
            <AlertCircle size={10} className="shrink-0" /> {MODEL_BELOW_CUT_MSG}
          </p>
        )}
        {depthCutMM < form.maxDepthMM && (
          // Not a problem, so not amber: the cut simply stops at the bottom of the stock.
          <p className="text-label text-gray-600 dark:text-neutral-400 mt-0.5">
            Deeper than the stock: stops at its bottom, {fmtLen(thicknessMM, units)} down.
          </p>
        )}
        {selectedTool && form.maxDepthMM > selectedTool.maxDepthMM && (
          <p className="text-label text-amber-600 dark:text-amber-500 flex items-center gap-1 mt-0.5">
            <AlertCircle size={10} className="shrink-0" />
            Exceeds tool Max Z ({fmtLen(selectedTool.maxDepthMM, units)})
          </p>
        )}
      </div>

      {/* Ground already at the stock top: a flush face, read through a mesh a hair off true */}
      <div>
        <div className="flex items-center gap-1.5">
          <CheckRow id="p3d-skip-top" checked={form.skipFlatTolMM > 0} onChange={(v) => up('skipFlatTolMM', v ? skipTolLast : 0)}
            label="Skip finished top" />
          <InfoPopover text={SKIP_TOP_HELP} />
        </div>
        {form.skipFlatTolMM > 0 && (
          <div className="mt-1">
            <label htmlFor="p3d-skip-tol" className="block text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider mb-1">Tolerance</label>
            <LengthInput id="p3d-skip-tol" valueMM={form.skipFlatTolMM} minMM={0.001} maxMM={1} stepMM={0.01}
              onChangeMM={(v) => { up('skipFlatTolMM', v); setSkipTolLast(v) }} />
          </div>
        )}
      </div>

      {/* One setting for both passes, so it is in neither tool's box. */}
      <div className="flex items-center gap-1.5">
        <CheckRow id="p3d-ramp-in" checked={form.rampIn} onChange={(v) => up('rampIn', v)}
          label="Ramp In" hint="50% feed" />
        <InfoPopover text={RAMP_HELP} />
      </div>

      {/* ── A box per tool, in cutting order ─────────────────────────────────── */}
      <ToolSection id="p3d-roughing" title="Roughing" pickerId="p3d-roughing-tool-optional"
        picker={<ToolPicker id="p3d-roughing-tool-optional"
          tools={roughTools}
          value={form.roughingToolId}
          onChange={(id) => { up('roughingToolId', id); up('stepDownManual', false) }}
          none={{ value: '', label: 'None — single pass' }} />}
        values={!hasRoughing ? [] : [
          stepDownValue({ valueMM: form.roughingStepDownMM, manual: form.stepDownManual, autoMM: autoRoughStepMM, freshMM: fresh.roughingStepDownMM, units, onManual: (v) => up('stepDownManual', v), onStep: (v) => up('roughingStepDownMM', v) }),
          { label: 'Stepover', value: `${form.roughingStepoverPercent}%`, changed: toDefault('roughingStepoverPercent', (v) => `${v}%`) },
          { label: 'Allowance', value: fmtLen(form.roughingStockAllowanceMM, units, 2), changed: toDefault('roughingStockAllowanceMM', (v) => fmtLen(v, units, 2)) },
          { label: 'Angle', value: `${form.roughingRasterAngleDeg === '' ? form.rasterAngleDeg + 90 : form.roughingRasterAngleDeg}°`, changed: toDefault('roughingRasterAngleDeg', () => `Auto (${form.rasterAngleDeg + 90}°)`) },
          directionValue('roughingDirection'),
        ]}>
        <p className={noteCls}>
          Cuts in levels of increasing depth; the finishing tool then takes off what is left.
        </p>
        <StepDownField stepDownMM={form.roughingStepDownMM}
          onStep={(v) => up('roughingStepDownMM', v)} minMM={0.1} maxMM={50}
          autoMM={autoRoughStepMM}
          manual={form.stepDownManual} onManual={(v) => up('stepDownManual', v)} />
        <div>
          <label htmlFor="p3d-roughing-stepover" className="block text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider mb-1">
            Stepover
          </label>
          <div className="flex items-center gap-1">
            <NumericInput id="p3d-roughing-stepover"
              value={form.roughingStepoverPercent}
              min={5} max={100} step={5}
              onChange={(v) => up('roughingStepoverPercent', v)}
              className="flex-1 bg-gray-50 dark:bg-neutral-900 border border-gray-400 dark:border-neutral-700 rounded px-2 py-1 text-body text-gray-900 dark:text-neutral-100 focus:outline-none focus:border-blue-500 min-w-0"
            />
            <span className="text-label text-gray-600 dark:text-neutral-400">%</span>
            {roughingTool && (
              <span className="text-label text-gray-600 dark:text-neutral-400 ml-1">
                ({fmtLen(roughingTool.diameterMM * form.roughingStepoverPercent / 100, units)})
              </span>
            )}
          </div>
        </div>
        <div>
          <label htmlFor="p3d-roughing-angle" className="block text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider mb-1">
            Angle
          </label>
          <div className="flex items-center gap-1">
            {/* Blank means auto, so this is the one numeric field that can legally
                be emptied — `onEmpty` is what says so. `value` is the angle auto
                resolves to, which is what a stepper nudges off. */}
            <NumericInput id="p3d-roughing-angle"
              value={form.roughingRasterAngleDeg === '' ? form.rasterAngleDeg + 90 : form.roughingRasterAngleDeg}
              isEmpty={form.roughingRasterAngleDeg === ''}
              onEmpty={() => up('roughingRasterAngleDeg', '')}
              min={-180} max={180} step={15}
              placeholder={`auto (${form.rasterAngleDeg + 90}°)`}
              onChange={(v) => up('roughingRasterAngleDeg', v)}
              title={NUMERIC_HINT}
              className="flex-1 bg-gray-50 dark:bg-neutral-900 border border-gray-400 dark:border-neutral-700 rounded px-2 py-1 text-body text-gray-900 dark:text-neutral-100 focus:outline-none focus:border-blue-500 min-w-0"
            />
            <span className="text-label text-gray-600 dark:text-neutral-400">°</span>
          </div>
        </div>
        <ToggleRow label="Direction" options={PASS_DIRECTIONS} value={form.roughingDirection}
          onChange={(v) => up('roughingDirection', v)} />
        {form.roughingDirection !== 'mixed' && <p className={`${noteCls} -mt-1`}>{ONE_HAND_NOTE}</p>}
        <div>
          <label htmlFor="p3d-stock-allowance" className="block text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider mb-1">
            Stock Allowance
          </label>
          <LengthInput id="p3d-stock-allowance" valueMM={form.roughingStockAllowanceMM} minMM={0} maxMM={2} stepMM={0.1}
            onChangeMM={(v) => up('roughingStockAllowanceMM', v)} />
        </div>
      </ToolSection>

      <ToolSection id="p3d-finishing" title={hasRoughing ? 'Finishing' : 'Carving'} pickerId="p3d-f7"
        picker={<>
          <ToolPicker id="p3d-f7"
            tools={finishTools}
            value={form.toolId}
            onChange={handleToolChange}
            emptyText="No ball nose, bull nose, taper or end mill — add one in the Tool Library"
            label={(t) => `${t.name} (Ø${fmtLen(t.diameterMM, units)}${t.type === 'taper' ? ' tip' : ''})`} />
          {selectedTool && !PROFILE3D_FINISH_TOOL_TYPES.includes(selectedTool.type) && (
            <p className="text-label text-amber-600 dark:text-amber-400 flex items-center gap-1 mt-0.5">
              <AlertCircle size={ICON.xs} /> 3D Profile needs a ball nose, bull nose, taper or end mill
            </p>
          )}
        </>}
        values={!selectedTool ? [] : [
          { label: 'Strategy', value: strategy === 'raster' ? 'Raster' : 'Waterline', changed: !isDepthMap && toDefault('finishStrategy', () => 'Raster') },
          { label: 'Stepover', value: `${form.stepoverPercent}%`, changed: toDefault('stepoverPercent', (v) => `${v}%`) },
          ...(strategy === 'raster' ? [{ label: 'Angle', value: `${form.rasterAngleDeg}°`, changed: toDefault('rasterAngleDeg', (v) => `${v}°`) }] : []),
          directionValue('finishDirection'),
        ]}>
        {/* The stepover comes off the TIP, so a fine taper asks for a great many passes. */}
        {selectedTool?.type === 'taper' && (
          <p className={noteCls}>Taper: passes are spaced off the Ø{fmtLen(selectedTool.diameterMM, units)} tip.</p>
        )}
        {/* Flat-bottomed: right for flats, terraces and straight walls; on a curve every pass
            leaves a step a stepover wide. */}
        {selectedTool?.type === 'endmill' && (
          <p className={noteCls}>End mill: flats and walls finish clean; curved surfaces are left stepped.</p>
        )}
        <div>
          <label htmlFor="p3d-finish-strategy" className="block text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider mb-1">
            Strategy
          </label>
          <select id="p3d-finish-strategy"
            value={strategy}
            onChange={(e) => up('finishStrategy', e.target.value as 'raster' | 'waterline')}
            className="w-full bg-gray-50 dark:bg-neutral-900 border border-gray-400 dark:border-neutral-700 rounded px-2 py-1 text-body text-gray-900 dark:text-neutral-100 focus:outline-none focus:border-blue-500"
          >
            <option value="raster">Raster</option>
            <option value="waterline" disabled={isDepthMap}>Waterline</option>
          </select>
          {isDepthMap && (
            <p className="text-label text-gray-600 dark:text-neutral-400 mt-0.5">
              A depth map is finished with Raster.
            </p>
          )}
        </div>
        <div>
          <label htmlFor="p3d-xy" className="block text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider mb-1">
            Stepover (XY)
          </label>
          <div className="flex items-center gap-1">
            <NumericInput id="p3d-xy"
              value={form.stepoverPercent}
              min={1} max={100} step={5}
              onChange={(v) => up('stepoverPercent', v)}
              className="flex-1 bg-gray-50 dark:bg-neutral-900 border border-gray-400 dark:border-neutral-700 rounded px-2 py-1 text-body text-gray-900 dark:text-neutral-100 focus:outline-none focus:border-blue-500 min-w-0"
            />
            <span className="text-label text-gray-600 dark:text-neutral-400">%</span>
            {selectedTool && (
              <span className="text-label text-gray-600 dark:text-neutral-400 ml-1">
                ({fmtLen(selectedTool.diameterMM * form.stepoverPercent / 100, units)})
              </span>
            )}
          </div>
        </div>
        {strategy === 'raster' && <div>
          <label htmlFor="p3d-angle" className="block text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider mb-1">Angle</label>
          <div className="flex items-center gap-1">
            <NumericInput id="p3d-angle"
              value={form.rasterAngleDeg}
              min={-90} max={90} step={15}
              onChange={(v) => up('rasterAngleDeg', v)}
              className="flex-1 bg-gray-50 dark:bg-neutral-900 border border-gray-400 dark:border-neutral-700 rounded px-2 py-1 text-body text-gray-900 dark:text-neutral-100 focus:outline-none focus:border-blue-500 min-w-0"
            />
            <span className="text-label text-gray-600 dark:text-neutral-400">°</span>
          </div>
        </div>}
        <ToggleRow label="Direction" options={PASS_DIRECTIONS} value={form.finishDirection}
          onChange={(v) => up('finishDirection', v)} />
        {form.finishDirection !== 'mixed' && (
          <p className={`${noteCls} -mt-1`}>{strategy === 'raster' ? ONE_HAND_NOTE : 'Every waterline ring is turned to cut that way.'}</p>
        )}
      </ToolSection>

      <FormError msg={errorMsg} />
      <GenerateBtn
        disabled={!canGenerate}
        generating={generating}
        onClick={handleGenerate}
        label={editOp ? 'Regenerate Toolpath' : session.liveOpId(form.pathId) ? 'Update Toolpath' : 'Generate Toolpath'}
      />
    </FormShell>
  )
}
