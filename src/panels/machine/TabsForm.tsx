// ─── Tabs form ────────────────────────────────────────────────────────────────
import { FormShell, PathChip, PathListSection, GenerateBtn, LengthInput, CheckRow } from './shared'
import { DEFAULT_TAB_RAMP_DEG } from '../../ops/opDefaults'
import { useEffect, useMemo, useRef, useState } from 'react'
import { NumericInput } from '../../components/NumericInput'
import { ICON } from '../../theme'
import { AlertCircle, MousePointerClick, Trash2 } from 'lucide-react'
import { useFormDefaultsStore } from '../../store/formDefaultsStore'
import { usePathsStore } from '../../store/pathsStore'
import { useTabStore } from '../../store/tabStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { regenerateAffected, regenerateAffectedMany } from '../../cam/regenerate'
import { applyBridges, setStripRamp, removeStripsOf, stripsOf, holdableParts, holdableHoles } from '../../tools/bridgesRun'
import { MIN_SLUG_MM } from '../../cam/bridges'
import { getBBox } from '../../canvas/selectionUtils'
import { useToolpathStore } from '../../store/toolpathStore'
import { BRIDGE_DEFAULTS } from '../../cam/bridges'
import { useUIStore } from '../../store/uiStore'

// Two ways to hold parts down. TABS belong to one path. HOLDING STRIPS belong to the sheet:
// strips right across it that every through-cut lifts over (cam/bridges.ts, where they are
// called bridges), the only thing that holds a tight nest — there the waste a tab would hold a
// part to is itself cut loose. The UI never says "bridge": the Profile form's "Bridge Gaps
// Through Waste" CUTS through waste, the opposite of leaving a strip standing.
type HoldMode = 'tabs' | 'bridges'

interface TabsFormState {
  count: number
  lengthMM: number
  heightMM: number
  bridgeWidthMM: number
  /** Over several paths, which way to hold them; one path always takes tabs. */
  mode: HoldMode
  /** RAMP over the tabs or strips (cam/tabRamp): a setting of what is ridden over, so every
   *  profile on the path takes it (tabStore `rampDeg`, BridgeSet `rampDeg`). Live on the
   *  tabs or strips already there (`setRamp`); new ones take it as they are placed. */
  rampOn: boolean
  rampDeg: number
}

function removeLabel(strips: number, tabs: number): string {
  const parts: string[] = []
  if (strips > 0) parts.push(`${strips} Strip${strips !== 1 ? 's' : ''}`)
  if (tabs > 0) parts.push(`${tabs} Tab${tabs !== 1 ? 's' : ''}`)
  return `Remove ${parts.join(' and ')}`
}

export function TabsForm({ onClose }: { onClose: () => void }) {
  const paths = usePathsStore((s) => s.paths)
  const selectedIds = usePathsStore((s) => s.selectedIds)
  const tabs = useTabStore((s) => s.tabs)
  const applyTabsMany = useTabStore((s) => s.applyTabsMany)
  const deleteTab = useTabStore((s) => s.deleteTab)
  const deleteTabsOf = useTabStore((s) => s.deleteTabsOf)
  const bridges = useWorkpieceStore((s) => s.bridges)
  const units = useWorkpieceStore((s) => s.units)
  const load = useFormDefaultsStore((s) => s.load)
  const save = useFormDefaultsStore((s) => s.save)
  const placing = useUIStore((s) => s.tabPlace !== null)

  const [form, setForm] = useState<TabsFormState>(() => {
    const saved = load('tabs') as Partial<TabsFormState> | null
    const asked = useUIStore.getState().requestTabsMode
    return {
      count: saved?.count ?? 4,
      lengthMM: saved?.lengthMM ?? 5,
      heightMM: saved?.heightMM ?? BRIDGE_DEFAULTS.heightMM,
      bridgeWidthMM: saved?.bridgeWidthMM ?? bridges?.widthMM ?? BRIDGE_DEFAULTS.widthMM,
      mode: asked ?? saved?.mode ?? 'bridges',
      rampOn: saved?.rampOn ?? false,
      rampDeg: saved?.rampDeg ?? DEFAULT_TAB_RAMP_DEG,
    }
  })
  // A chip asks for the kind it stands for — on opening (read above) or while the form is
  // already open, when it does not remount.
  const askedMode = useUIStore((s) => s.requestTabsMode)
  useEffect(() => {
    if (!askedMode) return
    useUIStore.getState().setRequestTabsMode(null)
    setForm((f) => (f.mode === askedMode ? f : { ...f, mode: askedMode }))
  }, [askedMode])

  // Every selected path. A sheet of parts is tabbed in one click, as one undo step
  // (applyTabsMany). An STL model takes tabs on its silhouette seen from above
  // (cam/stlOutline), a depth-map picture on its box — and a 3D Profile cut round it leaves
  // each one as a bar of stock from the cut in to the model (cam/profile3dTabs).
  const byId = new Map(paths.map((p) => [p.id, p]))
  const targets = selectedIds.flatMap((id) => {
    const p = byId.get(id)
    return p ? [p] : []
  })
  const modelTargets = targets.filter((p) => p.stlSrc || p.imageSrc).length
  // Strips join drawn parts; a model's box is not one.
  const stripTargets = targets.filter((p) => !p.stlSrc && !p.imageSrc)
  const targetIds = new Set(targets.map((p) => p.id))
  const singlePath = targets.length === 1 ? targets[0] : null
  // The choice is shown from the start — it used to appear only with several paths selected
  // or Click to Place on, which cost a click to reach the strips. Only a selection of nothing
  // but models is held by tabs whatever the toggle says: strips join drawn parts.
  const modelsOnly = targets.length > 0 && stripTargets.length === 0
  const mode: HoldMode = modelsOnly ? 'tabs' : form.mode
  // A model's tabs stand in a 3D Profile, which does not ramp: they stay square.
  const rampDeg = form.rampOn && !modelsOnly ? form.rampDeg : 0
  // The per-tab rows are for one path; over several the form says how many there are.
  const targetTabs = tabs.filter((t) => targetIds.has(t.pathId))
  const pathTabs = singlePath ? targetTabs : []
  const tabsOn = new Map<string, number>()
  for (const t of targetTabs) tabsOn.set(t.pathId, (tabsOn.get(t.pathId) ?? 0) + 1)

  // OPENED ON TABS THAT ARE THERE (their chip, or a selection that has them), the form
  // shows THOSE tabs' count and size, not the last ones applied anywhere — it is editing
  // them. Read again when the selection changes, never while the fields are being typed in.
  const selKey = selectedIds.join(',')
  useEffect(() => {
    const first = targets.find((p) => tabsOn.has(p.id))
    if (!first) return
    const own = targetTabs.filter((t) => t.pathId === first.id)
    const deg = own[0].rampDeg ?? 0
    setForm((f) => ({ ...f, count: own.length, lengthMM: own[0].lengthMM, heightMM: own[0].heightMM, rampOn: deg > 0, rampDeg: deg > 0 ? deg : f.rampDeg }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey])
  // On the strips, the ramp shown is the strips' own while there are some.
  useEffect(() => {
    if (mode !== 'bridges' || !bridges) return
    const deg = bridges.rampDeg ?? 0
    setForm((f) => ({ ...f, rampOn: deg > 0, rampDeg: deg > 0 ? deg : f.rampDeg }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])
  const retab = targetTabs.length > 0

  function up<K extends keyof TabsFormState>(k: K, v: TabsFormState[K]) {
    setForm((f) => {
      const next = { ...f, [k]: v }
      // The kind is remembered as soon as it is picked, not only on Apply.
      if (k === 'mode') save('tabs', next)
      return next
    })
  }

  // CLICK TO PLACE publishes the sizes a click would use, and follows the fields while it is
  // on. (The canvas tool: canvas/useTabPlaceTool.) It goes off with the form.
  const togglePlacing = () => {
    const ui = useUIStore.getState()
    if (ui.tabPlace) ui.setTabPlace(null)
    else { ui.setTabPlace({ kind: form.mode, lengthMM: form.lengthMM, heightMM: form.heightMM, widthMM: form.bridgeWidthMM, rampDeg }); save('tabs', form) }
  }
  useEffect(() => {
    if (useUIStore.getState().tabPlace) useUIStore.getState().setTabPlace({ kind: form.mode, lengthMM: form.lengthMM, heightMM: form.heightMM, widthMM: form.bridgeWidthMM, rampDeg })
  }, [form.mode, form.lengthMM, form.heightMM, form.bridgeWidthMM, rampDeg])
  useEffect(() => () => useUIStore.getState().setTabPlace(null), [])

  // THE RAMP IS LIVE on what is already there: it changes how the cut rides over the tabs or
  // strips, not where they stand, so it needs no Apply. Re-place Strips would throw away
  // strips placed or moved by hand just to change an angle. A slider drag settles first.
  const rampTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (rampTimer.current) clearTimeout(rampTimer.current) }, [])
  function setRamp(on: boolean, deg: number) {
    setForm((f) => ({ ...f, rampOn: on, rampDeg: deg }))
    if (rampTimer.current) clearTimeout(rampTimer.current)
    rampTimer.current = setTimeout(() => {
      rampTimer.current = null
      const live = on && !modelsOnly ? deg : 0
      if (mode === 'bridges') {
        if (useWorkpieceStore.getState().bridges?.lines.length) setStripRamp(live)
        return
      }
      const own = targets.map((p) => p.id).filter((id) => tabsOn.has(id))
      if (own.length === 0) return
      useTabStore.getState().setTabsRamp(own, live)
      regenerateAffectedMany(own)
    }, 250)
  }

  function handleApply() {
    if (targets.length === 0) return
    if (mode === 'bridges') applyBridges(stripTargets, form.bridgeWidthMM, form.heightMM, form.count, rampDeg)
    else {
      applyTabsMany(targets, form.count, form.lengthMM, form.heightMM, { keepPlaces: true, rampDeg })
      regenerateAffectedMany(targets.map((p) => p.id))
    }
    save('tabs', form)
  }

  function handleDelete(id: string) {
    deleteTab(id)
    if (singlePath) regenerateAffected(singlePath.id)
  }

  function handleRemoveAll() {
    if (ownStrips > 0) removeStripsOf(targets.map((p) => p.id))
    if (targetTabs.length > 0) handleClearAll()
  }

  function handleClearAll() {
    if (targets.length === 0) return
    deleteTabsOf(targets.map((p) => p.id))
    regenerateAffectedMany(targets.map((p) => p.id))
  }

  const inputCls = 'flex-1 h-[1.875rem] bg-app border border-default rounded-md px-2.5 text-label text-primary focus:outline-none focus:border-strong min-w-0'
  const labelCls = 'block text-section uppercase text-tertiary mb-1'
  const clearBtnCls = 'w-full py-1 rounded text-label border border-strong text-secondary hover:text-danger hover:border-red-400 transition-colors'
  const lineCount = bridges?.lines.length ?? 0
  // The strips holding the SELECTED parts — what the remove button takes, as it takes only
  // the selected paths' tabs. A chip selects its own paths, so it removes only its own.
  const ownStrips = useMemo(() => stripsOf(targets.map((p) => p.id)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bridges, selectedIds])
  // Strips join only the parts some cut sets free — not the labels and holes a drag box
  // catches with them (holdableParts) — read off the outlines, so profiling can come later.
  const operations = useToolpathStore((s) => s.operations)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const joinParts = mode === 'bridges' ? holdableParts(stripTargets, operations, thicknessMM, form.heightMM) : []
  const joinable = joinParts.length
  // Holes whose slug strips hold — big enough to matter (planSlugStrips skips the rest).
  const slugHoles = mode === 'bridges' && joinable > 0
    ? holdableHoles(stripTargets, joinParts, operations, thicknessMM, form.heightMM).filter((h) => {
      const b = getBBox(h.d)
      return !!b && Math.min(b.maxX - b.minX, b.maxY - b.minY) >= MIN_SLUG_MM
    }).length
    : 0

  return (
    <FormShell title={mode === 'bridges' ? 'Holding strips' : 'Tabs'} onClose={onClose}>
      <div>
        <div className={labelCls}>Path</div>
        {singlePath ? (
          <PathChip path={singlePath} label="selected" />
        ) : targets.length > 1 ? (
          <p className="text-body text-secondary">{targets.length} selected paths</p>
        ) : placing ? (
          <p className="text-body text-secondary">None selected — clicking on the canvas places them one at a time</p>
        ) : (
          <p className="text-body text-warn flex items-center gap-1"><AlertCircle size={ICON.sm} /> Select one or more paths first, or click to place</p>
        )}
      </div>
      {/* Hand placement, beside the automatic one: one strip or tab per click. */}
      <div>
        <button onClick={togglePlacing}
          title="Each click on the canvas places one strip or one tab — whichever Hold With is set to. Shift-click a strip or tab to delete it; drag one to move it. Ones placed or moved by hand are kept when you Apply again."
          className={[
            'w-full flex items-center justify-center gap-1.5 py-1 text-body rounded border transition-colors',
            placing
              ? 'bg-inverse border-tint-select-fg text-on-inverse'
              : 'bg-raised border-strong text-secondary hover:text-primary',
          ].join(' ')}>
          <MousePointerClick size={ICON.sm} />{placing ? 'Click to Place — on' : 'Click to Place'}
        </button>
        {placing && (
          <p className="text-label text-secondary mt-0.5">
            {form.mode === 'bridges'
              ? 'Click between two parts for a strip joining them, or on an outline facing open stock for a strip into it. Strips hold wherever the profile cuts through the stock.'
              : 'Click on an outline for a tab there.'}
            {' '}Drag a strip or tab to move it, Shift-click to delete. Switch Hold With below to place the other kind.
          </p>
        )}
      </div>
      {!modelsOnly && (
        <div>
          <div className={labelCls}>Hold With</div>
          <div className="flex gap-1">
            {(['bridges', 'tabs'] as const).map((m) => (
              <button key={m} aria-pressed={mode === m} onClick={() => up('mode', m)}
                className={[
                  'flex-1 py-1 text-body rounded border transition-colors',
                  mode === m
                    ? 'bg-inverse border-tint-select-fg text-on-inverse'
                    : 'bg-raised border-strong text-tertiary hover:text-primary',
                ].join(' ')}>
                {m === 'bridges' ? 'Joined by strips' : 'Tabs on each path'}
              </button>
            ))}
          </div>
          <p className="text-label text-secondary mt-0.5">
            {mode === 'bridges'
              ? 'Short holding strips join each part to its neighbours, square across the gaps, so every part hangs through the others on the sheet\'s edge. A large hole\'s slug is held to its part the same way.'
              : 'Each path gets its own tabs. On a tight nest a neighbour\'s cut can sweep them away — use holding strips there.'}
          </p>
        </div>
      )}
      {/* The count is tabs on each path, or the joins each part makes into the network — each
          join is a tab on it, so it is the same question either way. */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor="tabs-count" className={labelCls}>{mode === 'bridges' ? 'Joins Per Part' : 'Count'}</label>
          <NumericInput id="tabs-count" value={form.count} min={1} max={20} step={1} integer
            onChange={(v) => up('count', v)}
            className={inputCls} />
        </div>
        <div>
          <label htmlFor="tabs-height" className={labelCls}>Height</label>
          <LengthInput id="tabs-height" valueMM={form.heightMM} minMM={0.1} stepMM={0.5}
            onChangeMM={(v) => up('heightMM', v)} className={inputCls} />
        </div>
      </div>
      {mode === 'tabs' && (
        <div>
          <label htmlFor="tabs-length" className={labelCls}>Length</label>
          <LengthInput id="tabs-length" valueMM={form.lengthMM} minMM={0.5} stepMM={1}
            onChangeMM={(v) => up('lengthMM', v)} className={inputCls} />
          <p className="text-label text-secondary mt-0.5">Tab width along the path edge</p>
          {modelTargets > 0 && (
            <p className="text-label text-secondary mt-0.5">
              On a 3D model the tabs go on its outline as seen from above. A 3D Profile that cuts through the stock leaves each one as a bar from the cut in to the model.
            </p>
          )}
        </div>
      )}
      {mode === 'bridges' && (
        <div>
          <label htmlFor="bridge-width" className={labelCls}>Width</label>
          <LengthInput id="bridge-width" valueMM={form.bridgeWidthMM} minMM={0.5} stepMM={1}
            onChangeMM={(v) => up('bridgeWidthMM', v)} className={inputCls} />
          <p className="text-label text-secondary mt-0.5">
            How wide each strip is across the gap it joins{bridges ? ` — strips already placed are ${fmtLen(bridges.widthMM, units)}, and a placed one matches them` : ''}
          </p>
        </div>
      )}
      {mode === 'bridges' && (
        <p className="text-label text-secondary">
          {joinable === 0
            ? 'None of the selected paths is a part outline — only closed outlines not inside another are joined.'
            : `Joining ${joinable} part${joinable !== 1 ? 's' : ''}${slugHoles > 0 ? ` and holding the slug in ${slugHoles} hole${slugHoles !== 1 ? 's' : ''}` : ''}${joinable + slugHoles < targets.length ? ` — the other ${targets.length - joinable - slugHoles} selected paths (labels, small holes) are left out` : ''}. Strips hold wherever the profile cuts through the stock.`}
        </p>
      )}
      {!modelsOnly && (
        <div>
          <CheckRow id="tabs-ramp" checked={form.rampOn} onChange={(v) => setRamp(v, form.rampDeg)}
            label={mode === 'bridges' ? 'Ramp Over Strips' : 'Ramp Over Tabs'} hint="so the machine need not stop" />
          {form.rampOn && (
            <>
              <label htmlFor="tabs-ramp-deg" className="block text-section uppercase text-tertiary mt-1">
                Ramp Angle <span className="text-tertiary normal-case">{form.rampDeg}°</span>
              </label>
              <input id="tabs-ramp-deg" type="range" min={5} max={45} step={1} value={form.rampDeg}
                onChange={(e) => setRamp(true, parseInt(e.target.value))}
                className="w-full accent-tint-select-fg" />
              <p className="text-label text-secondary mt-0.5">
                Every profile on {mode === 'bridges' ? 'the sheet climbs over each strip' : 'the path climbs over each tab'} and
                back down while it keeps moving, instead of stopping to lift straight up and drop. A ramp
                leaves a wedge of stock at the foot, about {fmtLen((units === 'in' ? 3.175 : 1) / Math.tan(form.rampDeg * Math.PI / 180), units)} long
                per 1{units === 'in' ? '/8"' : ' mm'} of height; trim it off with the {mode === 'bridges' ? 'strip' : 'tab'}. Shallower
                runs faster: Z is usually the slowest axis.
              </p>
            </>
          )}
        </div>
      )}
      {mode === 'bridges' && bridges && lineCount > 0 && (
        <div className="space-y-1">
          <p className="text-label text-secondary">
            {lineCount} holding strip{lineCount !== 1 ? 's' : ''}, {fmtLen(bridges.widthMM, units)} wide and {fmtLen(bridges.heightMM, units)} high.
            Re-placing replaces them all.
          </p>
        </div>
      )}
      {mode === 'tabs' && pathTabs.length > 0 && (
        <div className="space-y-1">
          <div className="block text-section uppercase text-tertiary">
            Current Tabs <span className="normal-case text-tertiary">({pathTabs.length})</span>
          </div>
          {pathTabs.map((tab, i) => (
            <div key={tab.id} className="flex items-center gap-1.5 text-body text-secondary bg-raised rounded px-2 py-1">
              <span className="flex-1">Tab {i + 1} — {(tab.t * 100).toFixed(0)}% along path</span>
              <button onClick={() => handleDelete(tab.id)}
                className="p-0.5 rounded hover:bg-danger/40 text-secondary hover:text-danger transition-colors flex-shrink-0">
                <Trash2 size={ICON.xs} />
              </button>
            </div>
          ))}
        </div>
      )}
      {/* Several paths: no per-tab rows (hundreds of them), just the count. */}
      {!singlePath && targetTabs.length > 0 && (
        <p className="text-label text-secondary">
          {targetTabs.length} tab{targetTabs.length !== 1 ? 's' : ''} on {tabsOn.size} of the {targets.length} selected paths
        </p>
      )}
      {/* ONE remove, whichever kind the toggle is on: the strips and the tabs that hold the
          SELECTED paths — no others — and it says how many of each. It was two buttons,
          each shown only in its own mode, so strips could not be removed with the toggle on
          tabs — and a chip opened the form on whichever mode it was left on. */}
      {(ownStrips > 0 || targetTabs.length > 0) && (
        <button onClick={handleRemoveAll} className={clearBtnCls}>
          {removeLabel(ownStrips, targetTabs.length)}
        </button>
      )}
      <GenerateBtn disabled={targets.length === 0 || (mode === 'bridges' && joinable === 0)} generating={false} onClick={handleApply}
        label={mode === 'bridges' ? (lineCount > 0 ? 'Re-place Strips' : 'Place Strips')
          : `${retab ? 'Regenerate' : 'Apply'} Tabs${targets.length > 1 ? ` on ${targets.length} Paths` : ''}`} />
      {targets.length > 1 && (
        <PathListSection count={targets.length} toggle>
          {targets.map((p) => {
            const n = tabsOn.get(p.id) ?? 0
            return <PathChip key={p.id} path={p} label={n > 0 ? `${n} tab${n !== 1 ? 's' : ''}` : undefined} />
          })}
        </PathListSection>
      )}
    </FormShell>
  )
}
