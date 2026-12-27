// Shared widgets used by the operation forms (extracted from MachinePanel — tofix.md R1).
// ─── Shared sub-components ───────────────────────────────────────────────────
import { createContext, useContext, useEffect, useMemo, useRef, useState, useId } from 'react'
import { create } from 'zustand'
import { LengthField } from '../../components/LengthField'
import { NumericInput } from '../../components/NumericInput'
import { NUMERIC_HINT } from '../../components/parseNumeric'
import { ICON } from '../../theme'
import { AlertCircle, AlertTriangle, Gauge, Loader2, Pencil, Play, RotateCcw, Square } from 'lucide-react'
import { goSimulate } from '../../sim/startSimulation'
import { OP_ICONS, PATH_TOOL_ICONS } from '../../icons/registry'
import { opColor, PATH_COLOR } from '../../colors'
import OpReadouts, { FeedsEditor, FeedsLine } from '../../design/OpReadouts'
import { openGroupMenuAtSelection, showToolGroup } from '../../design/toolMenus'
import { pathVisual } from '../pathVisual'
import { abortGeneration } from '../../workers/abortGeneration'
import { useUIStore, formMayClose } from '../../store/uiStore'
import { PanelHeader, HeadTile } from '../../design/PanelHeader'
import { useToolStore, type PassDirection, type Tool } from '../../store/toolStore'
import { ToolPicker } from './ToolPicker'
import { SectionTitle, useOpenSection, ValueList, ValueSummary, type SectionValue } from '../sections'
export type { SectionValue }
import { useWorkpieceStore, fmtLen, MM_PER_INCH } from '../../store/workpieceStore'
import { useGenProgressStore } from '../../store/genProgressStore'
import { useToolpathStore, batchOf, isSecondHalf, pathIdsOf, type AnyOperation } from '../../store/toolpathStore'
import { effectiveStepDownMM } from '../../cam/feeds'
import { depthFromPercent, stockLeftMM } from '../../cam/stockDepth'
import { Segmented } from '../../ui'
import { helpAttr } from '../../help/helpTopics'
import { resolveStartZ, listFlatFloorOps, type StartFrom, type StartZ } from '../../cam/startHeight'
import { usePathsStore, type ImportedPath } from '../../store/pathsStore'
import { useFormDefaultsStore } from '../../store/formDefaultsStore'
import { generateReason, runBatchGenerate, singleGenerateArgs, type BatchGenerateArgs, type FormGenerateArgs, type GenerateReason, type SingleGenerate } from '../../ops/batchGenerate'
import { useExcludedPaths, togglePathInSelection, watchSelectionForExclusions, placeExcluded, type ExcludedPath } from './pathExclusion'

// Tracks operations created by this form instance, keyed by target (path/group id), so a
// repeat Generate on the same target updates the existing operation instead of adding a
// duplicate. The map survives selection changes but not closing the form; entries whose
// operation has since been deleted (or undone away) are treated as absent.
export function useSessionOps() {
  const operations = useToolpathStore((s) => s.operations)
  const [byKey, setByKey] = useState<Record<string, string>>({})
  const isLive = (id: string | undefined): id is string =>
    !!id && operations.some((o) => o.id === id)
  return {
    liveOpId: (key: string): string | undefined => {
      const id = byKey[key]
      return isLive(id) ? id : undefined
    },
    remember: (key: string, opId: string) => setByKey((m) => ({ ...m, [key]: opId })),
    // Everything this form session created that still exists. A form needs the whole set,
    // not just the entry for one key, when the keys themselves can change under it — see
    // the Invert Pocket toggle in PocketForm, which re-reads the SAME selection into a
    // different set of boundaries.
    liveEntries: (): { key: string; opId: string }[] =>
      Object.entries(byKey).flatMap(([key, id]) => (isLive(id) ? [{ key, opId: id }] : [])),
    // The operation this form made of what is selected NOW, its main half: whose feeds a new form
    // shows once it has generated. It stays "New", and showed none until it was opened again.
    madeOf: <T extends AnyOperation['type']>(type: T, pathIds: string[]): Extract<AnyOperation, { type: T }> | undefined => {
      const ids = new Set(Object.values(byKey))
      return operations.find((o): o is Extract<AnyOperation, { type: T }> =>
        o.type === type && ids.has(o.id) && !isSecondHalf(o) && pathIdsOf(o).some((id) => pathIds.includes(id)))
    },
    // Earliest live op of this session in PROGRAM order — the one to hand the start-height
    // resolver as "this operation", since it ignores that op and everything after it. A
    // form that has already generated is looking at ops it is about to overwrite; without
    // this they count as preceding cuts and a pocket reads its own floor as its start
    // height (a 5 mm pocket resolving to Z −5).
    firstLiveOpId: (): string | undefined => {
      const ids = new Set(Object.values(byKey))
      return operations.find((o) => ids.has(o.id))?.id
    },
    forget: (keys: string[]) => setByKey((m) => {
      const next = { ...m }
      for (const k of keys) delete next[k]
      return next
    }),
  }
}

/** An operation's name in its form's head, renamed in place, as in the Program list (the name
 *  is what the G-code and the controller's display call it). Until it is given a name of its
 *  own the head shows the kind, as the automatic name repeats what the subtitle says. One
 *  recorded step, nothing regenerated; a blank or unchanged name changes nothing. A form
 *  over a batch (one Generate over several paths) edits several ops, each named for its own
 *  path: no one name fits them, and they are renamed one by one in the Program list. */
function OpName({ opId, kind }: { opId: string; kind: string }) {
  const op = useToolpathStore((s) => s.operations.find((o) => o.id === opId))
  const alone = useToolpathStore((s) => (op ? batchOf(op, s.operations).length === 1 : false))
  const [draft, setDraft] = useState<string | null>(null)
  if (!op || !alone) return <>{kind}</>
  const commit = () => {
    const name = draft?.trim()
    setDraft(null)
    if (name && name !== op.name) useToolpathStore.getState().updateOperation(op.id, { name, nameIsCustom: true })
  }
  if (draft !== null) return (
    <input autoFocus value={draft} aria-label="Toolpath name"
      onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.target.select()} onBlur={commit}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') commit(); else if (e.key === 'Escape') setDraft(null) }}
      className="w-full h-7 -ml-1.5 px-1.5 rounded-md bg-raised border border-strong text-title text-primary focus:outline-none" />
  )
  return (
    <button type="button" onClick={() => setDraft(op.name)}
      title={`Rename "${op.name}": the name the G-code and the machine's display show for this toolpath`}
      className="group max-w-full flex items-center gap-1.5 -ml-1.5 px-1.5 rounded-md hover:bg-hover text-left">
      <span className="truncate">{op.nameIsCustom ? op.name : kind}</span>
      <Pencil size={12} className="text-icon opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0" />
    </button>
  )
}

/** The head of a form in the inspector: its kind as a tile, its name, what it works on. */
function FormHeader({ title, onClose }: { title: string; onClose: () => void }) {
  const form = useUIStore((s) => s.openFormId) ?? ''
  const editOpId = useUIStore((s) => s.editOpId)
  const editing = editOpId !== null
  const selected = usePathsStore((s) => s.selectedIds.length)
  const first = usePathsStore((s) => (s.selectedIds.length === 1 ? s.paths.find((p) => p.id === s.selectedIds[0]) : undefined))
  const isOp = form in OP_ICONS && !(form in PATH_TOOL_ICONS)
  // Its colour in the tool list: the operation's own, the tabs', else the path colour.
  const color = isOp || form === 'tabs' ? opColor({ type: form }) : PATH_COLOR
  const ToolIcon = PATH_TOOL_ICONS[form]
  const name = title.replace(/^Edit\s+/, '')
  // What it works on: "Text · FreazyKam" for one path, "4 paths" for several.
  const kind = first ? pathVisual(first).label : ''
  const what = first ? (kind && !first.name.startsWith(kind) ? `${kind} · ${first.name}` : first.name)
    : selected ? `${selected} paths` : ''
  const subtitle = what || (isOp ? (editing ? 'No paths' : 'Select what to cut') : 'Modify')
  const OpIcon = isOp ? OP_ICONS[form] : undefined
  // Back to the group the form was chosen from, keeping the selection: picking another for the
  // same paths is the commonest reason to go back. On the left the tool list is right beside
  // it; on the right the group opens as a menu by the selection, as A and E open it.
  const origin = useUIStore((s) => s.formOrigin)
  const side = useUIStore((s) => s.formSide)
  const back = origin ? () => {
    if (!formMayClose()) return
    onClose()
    if (side === 'left') showToolGroup(origin)
    else openGroupMenuAtSelection(origin, 'right')
  } : undefined
  return (
    <PanelHeader title={editOpId && isOp ? <OpName opId={editOpId} kind={name} /> : name} subtitle={subtitle} onBack={back}
      backLabel={origin === 'pathtools' ? 'Back to Modify' : origin === 'holddown' ? 'Back to Hold-down' : 'Back to Add toolpath'}
      lead={
        <HeadTile color={color}>{OpIcon ? <OpIcon size={16} /> : ToolIcon ? <ToolIcon size={16} /> : null}</HeadTile>
      }
      // Closing by hand puts down what the form was given to cut, too (Escape does the
      // same). Only here: a form that closes itself after applying (Boolean, Weld…) leaves
      // its result selected.
      onClose={() => { onClose(); usePathsStore.getState().selectPath(null) }} />
  )
}

export function FormShell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useExcludedPathsScope()
  return (
    <div className="flex flex-col">
      {/* The head stays at the top while the form scrolls, so what is open and its × are
          always in view; the Generate button stays at the foot the same way (GenerateBtn). */}
      <div className="sticky top-0 z-10 bg-panel"><FormHeader title={title} onClose={onClose} /></div>
      <div className="px-4 py-3.5 space-y-3">{children}</div>
    </div>
  )
}

/** What the operation being edited will do (design/OpReadouts): the
 *  estimate — its feeds are in its tools' boxes. In an operation's form above its path list, so the Generate button stays the
 *  last thing in the form; nothing while a new one is set up. */
export function OpSummary() {
  const editOpId = useUIStore((s) => s.editOpId)
  if (!editOpId) return null
  return <div className="-mx-4"><OpReadouts opId={editOpId} /></div>
}

// `label` is only for a distinction the list can't otherwise show — "island" against a
// boundary. Plain membership needs no label: everything in the list is selected, so
// saying so on every row is noise.
// `state` marks a path the next Generate will ADD to the operation or take AWAY from it —
// see reviseBatch. A chip with no state is one that is simply there, which is every chip
// outside an edit whose selection has been changed.
export function PathChip({ path, label, state, index }: {
  path: ImportedPath
  label?: string
  /** `excluded`: clicked out of the selection in this list (see PathListSection), shown so
   *  it can be clicked back in. Struck through like `removed`, without its − sign, which
   *  means "the next Regenerate takes this out of the batch". */
  state?: 'added' | 'removed' | 'excluded'
  /** Position in CUT order, 1-based. Set on the top-level entries of a list of more than
   *  one, so the order the paths were picked in — which is the order they will be cut
   *  (see useSelectedPathsInOrder) — can be read off the form instead of the G-code. */
  index?: number
}) {
  const tone = state === 'added'
    ? 'text-emerald-800 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/40'
    : state === 'removed' || state === 'excluded'
      ? 'text-tertiary bg-raised line-through'
      : 'text-primary bg-raised'
  const toggle = usePathToggle(path.id)
  return (<>
    <div className={`text-body rounded px-2 py-1 flex items-center gap-1.5 ${tone} ${toggle.className}`}
      {...toggle.props}>
      {state && state !== 'excluded' && <span className="flex-shrink-0 no-underline">{state === 'added' ? '+' : '−'}</span>}
      {index !== undefined && (
        <span className="flex-shrink-0 tabular-nums text-tertiary no-underline">{index}.</span>
      )}
      <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: path.color }} />
      <span className="truncate">{path.name}</span>
      {label && <span className="text-secondary flex-shrink-0">({label})</span>}
    </div>
    <ExcludedAfter id={path.id} />
  </>)
}

// What the pending revision will do, under the path list of a form that is EDITING a
// batch. With nothing pending it says how to make something pending instead: the
// mechanism is a shift-click on the canvas, which nothing else in the form would tell
// you about.
export function PathRevisionHint({ added, removed }: { added: number; removed: number }) {
  if (added === 0 && removed === 0) {
    return (
      <p className="text-label text-secondary normal-case mt-1">
        Shift-click on the canvas to add or remove paths, then Regenerate.
      </p>
    )
  }
  const bits = [
    added > 0 ? `${added} path${added > 1 ? 's' : ''} added` : '',
    removed > 0 ? `${removed} removed` : '',
  ].filter(Boolean).join(', ')
  return (
    <p className="text-label text-warn normal-case mt-1">
      {bits} — Regenerate Toolpath to apply.
    </p>
  )
}

// ─── Click a path in the list to take it out of the selection, or put it back ────────
// The state and its rules are in `pathExclusion.ts`; what is here draws them.

const NO_EXCLUDED: ExcludedPath[] = []
const NO_IDS: string[] = []
const NO_PATHS: ImportedPath[] = []

/** Ids clicked out of the open form's path list — a form leaves them out of its own
 *  `removed` rows, since the list already draws each one where it was. */
export function useExcludedPathIds(): Set<string> {
  const entries = useExcludedPaths((s) => s.entries)
  return useMemo(() => new Set(entries.map((e) => e.id)), [entries])
}

// The row drawn above `el` in its list, read off the DOM at the click: only the rendered
// list knows the order the form chose to draw its rows in.
function rowAbove(el: HTMLElement): string | null {
  const rows = [...(el.closest('[data-path-list]')?.querySelectorAll<HTMLElement>('[data-path-id]') ?? [])]
  const i = rows.indexOf(el)
  return i > 0 ? rows[i - 1].dataset.pathId ?? null : null
}

function useExcludedPathsScope(): void {
  useEffect(() => watchSelectionForExclusions(), [])
}

// What a toggleable list hands its rows, worked out ONCE per list in PathListSection: null
// outside one, so a chip outside a PathListSection — the Tabs and point-edit forms'
// "selected" chip — stays inert, and so does a list showing an edited operation's SAVED
// sources. The rows read only this, never the stores: each row subscribing for itself was a
// `selectedIds.includes` per row per selection change — O(n²), with 890 rows on the
// Charizard sheet — and every chip on every form subscribing to every path edit.
interface PathListCtx {
  selected: Set<string>
  /** The excluded paths to draw straight after each row (null = above the first). */
  below: Map<string | null, ImportedPath[]>
}
const PathToggleContext = createContext<PathListCtx | null>(null)

/** Click handling for one row of a toggleable path list; inert outside one. */
export function usePathToggle(id: string): { className: string; props: React.HTMLAttributes<HTMLDivElement> & { 'data-path-id': string } } {
  const ctx = useContext(PathToggleContext)
  if (!ctx) return { className: '', props: { 'data-path-id': id } }
  return {
    className: 'cursor-pointer hover:ring-1 hover:ring-strong',
    props: {
      'data-path-id': id,
      onClick: (e) => togglePathInSelection(id, rowAbove(e.currentTarget)),
      title: ctx.selected.has(id) ? 'Click to leave this path out' : 'Click to put this path back',
    },
  }
}

// The excluded paths that were drawn straight below `id` — rendered by the row for `id`
// itself, so they keep their place in the list. Each is a PathChip, so a run of them
// clicked out one after another chains down from the first.
export function ExcludedAfter({ id }: { id: string | null }) {
  const here = useContext(PathToggleContext)?.below.get(id)
  if (!here) return null
  return <>{here.map((p) => <PathChip key={p.id} path={p} state="excluded" />)}</>
}

// The path list every operation form ends with: same header, same divider, same placement
// just above the Generate button (which stays at the form's foot), whatever the form. Forms differ only in the chips they put
// inside — a pocket labels its islands, a profile has nothing to add.
//
// The list SCROLLS IN PLACE past a capped height: a nest or a batch of a few hundred paths
// otherwise made the whole sidebar scroll, and reading down the list pushed the form's own
// controls — Generate included — off the top. The header stays put above the scroller.
//
// `toggle`: the list shows the SELECTION, so a click on a row takes that path out of it or
// puts it back (see togglePathInSelection), and a path clicked out stays in its row.
// `listed` names the UNSELECTED paths the form draws rows for itself — an edited batch's
// struck-through `removed` members — since an excluded path may sit below one of them.
export function PathListSection({ count, toggle = false, listed, children }: {
  count: number
  toggle?: boolean
  listed?: Iterable<string>
  children: React.ReactNode
}) {
  const entries = useExcludedPaths((s) => (toggle ? s.entries : NO_EXCLUDED))
  // Only a toggleable list reads the selection and the paths at all.
  const selectedIds = usePathsStore((s) => (toggle ? s.selectedIds : NO_IDS))
  const paths = usePathsStore((s) => (toggle && entries.length > 0 ? s.paths : NO_PATHS))
  // By content: a form hands a fresh `listed` array on every render.
  const listedKey = [...(listed ?? [])].join('\n')
  const { ctx, orphans } = useMemo(() => {
    if (!toggle) return { ctx: null, orphans: [] }
    const selected = new Set(selectedIds)
    const drawn = new Set(listedKey ? listedKey.split('\n') : [])
    const placed = placeExcluded(entries, paths, selected, drawn)
    const orphans = placed.get(undefined) ?? []
    placed.delete(undefined)
    return { ctx: { selected, below: placed as Map<string | null, ImportedPath[]> }, orphans }
  }, [toggle, selectedIds, entries, paths, listedKey])
  if (count === 0 && entries.length === 0) return null
  return (
    <div className="pt-1 border-t border-default">
      <div className="block text-section uppercase text-tertiary mb-1">
        Paths{count > 1 && <span className="normal-case text-tertiary"> ({count})</span>}
        {toggle && <span className="normal-case tracking-normal text-tertiary"> · click to include/exclude</span>}
      </div>
      <PathToggleContext.Provider value={ctx}>
        <div data-path-list className="space-y-0.5 max-h-[30vh] overflow-y-auto overscroll-contain">
          {/* Excluded from the very top of the list: nothing is drawn above them. */}
          <ExcludedAfter id={null} />
          {children}
          {orphans.map((p) => <PathChip key={p.id} path={p} state="excluded" />)}
        </div>
      </PathToggleContext.Provider>
    </div>
  )
}


// Defined beside the forms' new-op defaults so the MCP bridge can use them too.
export { toolsOfType, pickToolId } from '../../ops/opDefaults'

/** The bare tool dropdown, for the forms with nothing to list under it (Nest, Tiling, Double-Sided). */
export function ToolSelector({ tools, value, onChange }: {
  tools: Tool[]
  value: string
  onChange: (id: string) => void
}) {
  const id = useId()
  return (
    <div>
      <label className="block text-section uppercase text-tertiary mb-1" htmlFor={id}>Tool</label>
      <ToolPicker id={id} tools={tools} value={value} onChange={onChange} />
    </div>
  )
}

export function ToggleRow<T extends string>({ label, options, value, onChange, labels, wrap = false }: {
  /** Three to a row: more options than fit across. */
  wrap?: boolean
  label: string
  options: readonly T[]
  /** Null: nothing picked yet — no option is lit, and picking one is the action. */
  value: T | null
  onChange: (v: T) => void
  labels?: Partial<Record<T, string>>
}) {
  const groupId = useId()
  return (
    <div>
      <div className="block text-section uppercase text-tertiary mb-1" id={groupId}>{label}</div>
      <div className={`${wrap ? 'grid grid-cols-3' : 'flex'} gap-0.5 p-0.5 rounded-md bg-app border border-default`} role="group" aria-labelledby={groupId}>
        {options.map((o) => (
          <button key={o} onClick={() => onChange(o)} aria-pressed={value === o}
            className={[
              'flex-1 h-[26px] text-label rounded-[5px] transition-colors capitalize',
              value === o
                ? 'bg-hover text-primary font-semibold shadow-sm'
                : 'text-secondary hover:text-primary',
            ].join(' ')}>
            {labels?.[o] ?? o}
          </button>
        ))}
      </div>
    </div>
  )
}



// The class every numeric field in every operation form wears. Exported so a form that
// lays its own field out still matches the ones built from LengthInput.
export const FIELD_CLS = 'flex-1 h-[30px] bg-app border border-default rounded-md px-2.5 font-mono text-[12px] text-primary focus:outline-none focus:border-strong min-w-0'

// A length field: held in mm, shown and typed in the user's chosen units.
//
// Bounds and step are given in MM and converted here, so no call site has to decide which
// space its limits live in — the hand-rolled conversions elsewhere in the app get that
// wrong (an inch-mode `min={0.1}` is a 2.54 mm floor, not 0.1 mm). Form state stays in mm
// throughout; only the display changes, so saved defaults and generated toolpaths are
// unaffected by the toggle.
export function LengthInput({ id, valueMM, onChangeMM, minMM, maxMM, stepMM = 0.5, className }: {
  /** Forwarded to the underlying input so a <label htmlFor> can point at it. */
  id?: string
  valueMM: number
  onChangeMM: (mm: number) => void
  minMM?: number
  maxMM?: number
  stepMM?: number
  className?: string
}) {
  return (
    <LengthField id={id} valueMM={valueMM} onChangeMM={onChangeMM} minMM={minMM} maxMM={maxMM} stepMM={stepMM}
      className={className ?? FIELD_CLS} title={NUMERIC_HINT} />
  )
}

// Resolves the surface an operation starts from, live, as the form is edited. Cheap —
// preceding flat-floor ops only, bbox-rejected before any polygon work (see startHeight.ts).
export function useStartZ(
  startFrom: StartFrom | undefined,
  footprintD: string,
  cutMarginMM: number,
  opId?: string,
): StartZ {
  const operations = useToolpathStore((s) => s.operations)
  const paths = usePathsStore((s) => s.paths)
  const widthMM = useWorkpieceStore((s) => s.widthMM)
  const heightMM = useWorkpieceStore((s) => s.heightMM)
  const tools = useToolStore((s) => s.tools)
  return useMemo(
    () => resolveStartZ({ startFrom, footprintD, cutMarginMM, opId }, operations, paths, { widthMM, heightMM }, tools),
    [startFrom, footprintD, cutMarginMM, opId, operations, paths, widthMM, heightMM, tools],
  )
}

// "Start" picker: a reference, not a raw number. Auto is the default and needs no input;
// the resolved height is always shown next to it so the value is visible and explained.
export function StartRow({ value, onChange, resolved, opId, brief = false }: {
  /** Where an auto start came from goes in the tooltip instead of a line of its own — unless
   *  it starts below the stock top, which is worth a line anywhere. */
  brief?: boolean
  value?: StartFrom
  onChange: (v: StartFrom) => void
  resolved: StartZ
  opId?: string
}) {
  const operations = useToolpathStore((s) => s.operations)
  const paths = usePathsStore((s) => s.paths)
  const widthMM = useWorkpieceStore((s) => s.widthMM)
  const heightMM = useWorkpieceStore((s) => s.heightMM)
  const units = useWorkpieceStore((s) => s.units)
  const tools = useToolStore((s) => s.tools)
  const candidates = useMemo(
    () => listFlatFloorOps(operations, paths, { widthMM, heightMM }, tools, opId),
    [operations, paths, widthMM, heightMM, tools, opId],
  )

  const mode = value ?? { mode: 'auto' as const }
  const selected = mode.mode === 'op' ? `op:${mode.opId}` : mode.mode

  const startId = useId()
  return (
    <div>
      <label className="block text-section uppercase text-tertiary mb-1" htmlFor={startId}>
        Start <span className={`normal-case ${resolved.zMM < 0 ? 'text-tint-select-fg' : 'text-tertiary'}`}>
          Z {fmtLen(resolved.zMM, units)}
        </span>
      </label>
      <div className="flex items-center gap-1">
        <select
          id={startId}
          title={mode.mode === 'auto' ? resolved.label : undefined}
          value={selected}
          onChange={(e) => {
            const v = e.target.value
            if (v.startsWith('op:')) onChange({ mode: 'op', opId: v.slice(3) })
            else if (v === 'manual') onChange({ mode: 'manual', zMM: resolved.zMM })
            else onChange({ mode: v as 'auto' | 'stock' })
          }}
          className="flex-1 h-[30px] bg-app border border-default rounded-md px-2.5 text-label text-primary focus:outline-none focus:border-strong min-w-0"
        >
          <option value="auto">Auto (from earlier cuts)</option>
          <option value="stock">Stock top</option>
          {candidates.map((c) => (
            <option key={c.opId} value={`op:${c.opId}`}>Floor of {c.name} ({fmtLen(c.zMM, units)})</option>
          ))}
          <option value="manual">Custom…</option>
        </select>
        {mode.mode === 'manual' && (
          <>
            <LengthInput valueMM={mode.zMM} maxMM={0} stepMM={0.5}
              onChangeMM={(v) => onChange({ mode: 'manual', zMM: Math.min(0, v) })}
              className="w-20 h-[30px] bg-app border border-default rounded-md px-2.5 text-label text-primary focus:outline-none focus:border-strong min-w-0"
            />
          </>
        )}
      </div>
      {/* Where the number came from. On auto this is the debugging line: it says which
          operation's floor was picked, or why none was — "nothing cut here yet" (no
          overlapping earlier cut) vs "reaches uncut stock" (overlapping, but this cut
          extends past its edge). */}
      {mode.mode === 'auto' && (!brief || resolved.zMM < 0) && (
        <p className="text-label text-secondary mt-0.5">{resolved.label}</p>
      )}
      {mode.mode === 'manual' && mode.zMM < 0 && (
        <p className="text-label text-warn flex items-center gap-1 mt-0.5">
          <AlertCircle size={10} className="shrink-0" />
          Nothing checks this — over uncut stock the first pass cuts full depth.
        </p>
      )}
    </div>
  )
}

/**
 * A STEPOVER IS TYPED, NOT SLID. It was a range input in 5 % notches: no 33 %, no matching a
 * feeds chart, fiddly on a tablet, and silent about what it means on THIS bit. Typed as a
 * percentage of the tool's diameter, with that width in length units beside it.
 */
export function StepoverField({ id, label = 'Stepover', percent, onPercent, minPct = 5, maxPct = 100, step = 5, toolDiaMM }: {
  id: string
  step?: number
  label?: string
  percent: number
  onPercent: (v: number) => void
  minPct?: number
  maxPct?: number
  /** The diameter the percentage is of; the width it comes to is shown when given. */
  toolDiaMM?: number
}) {
  const units = useWorkpieceStore((s) => s.units)
  return (
    <div>
      <label htmlFor={id} className="block text-section uppercase text-tertiary mb-1">{label}</label>
      <div className="flex items-center gap-1">
        <NumericInput id={id} value={percent} min={minPct} max={maxPct} step={step}
          onChange={onPercent} className={FIELD_CLS} title={NUMERIC_HINT} />
        <span className="text-label text-secondary">%</span>
        {toolDiaMM != null && toolDiaMM > 0 && (
          <span className="text-label text-secondary ml-1">
            ({fmtLen(toolDiaMM * percent / 100, units, 2)})
          </span>
        )}
      </div>
    </div>
  )
}

/** For a form's `values`: what `k` would be on a new form and how to put it back, or false
 *  while it already is that. `show` is how the list words it. */
export function defaultsFor<F>(form: F, fresh: F, up: <K extends keyof F>(k: K, v: F[K]) => void) {
  return <K extends keyof F>(k: K, show: (v: F[K]) => string): SectionValue['changed'] =>
    form[k] !== fresh[k] && { to: show(fresh[k]), reset: () => up(k, fresh[k]) }
}
/** For a setting that is a checkbox AND a size: listed as the size, or Off, and reset as one. */
export function sizedFor<F>(form: F, fresh: F, up: <K extends keyof F>(k: K, v: F[K]) => void) {
  type Keys<T> = { [K in keyof F]: F[K] extends T ? K : never }[keyof F]
  return (label: string, on: Keys<boolean>, size: Keys<number>, show: (v: number) => string): SectionValue => {
    const word = (f: F) => (f[on] ? show(f[size] as number) : 'Off')
    return {
      label, value: word(form),
      changed: word(form) !== word(fresh) && { to: word(fresh), reset: () => { up(on, fresh[on]); up(size, fresh[size]) } },
    }
  }
}

/** Climb / Conventional as a section lists it. */
export const directionValue = <V extends string>(v: V, changed: SectionValue['changed']): SectionValue =>
  ({ label: 'Direction', value: v.charAt(0).toUpperCase() + v.slice(1), changed, wide: v === 'conventional' })
/** The hand of straight passes: Mixed is the zigzag, what every one was before the choice existed. */
export const PASS_DIRECTIONS: readonly PassDirection[] = ['mixed', 'climb', 'conventional']
export const PASS_DIRECTION_LABEL: Record<PassDirection, string> = { mixed: 'Mixed', climb: 'Climb', conventional: 'Conventional' }
export const capital = (v: string) => v.charAt(0).toUpperCase() + v.slice(1)
/** The explanations inside an open section. */
export const noteCls = 'text-label text-secondary'
/** A step-down as a closed box's summary words it. */
export const inSteps = (v: SectionValue): SectionValue => ({ ...v, short: `${v.value} steps` })
export const onOff = (v: boolean) => (v ? 'On' : 'Off')

/** A step-down as a section lists it: the auto value unless one was typed over it. */
export function stepDownValue({ valueMM, manual, autoMM, freshMM, units, onManual, onStep }: {
  valueMM: number; manual: boolean; autoMM: number | null; freshMM: number; units: 'mm' | 'in'
  onManual: (v: boolean) => void; onStep: (v: number) => void
}): SectionValue {
  const show = (v: number) => fmtLen(v, units, 2)
  return {
    label: 'Step Down',
    value: show(manual ? valueMM : autoMM ?? valueMM),
    changed: autoMM !== null
      ? manual && { to: `Auto (${show(autoMM)})`, reset: () => onManual(false) }
      : valueMM !== freshMM && { to: show(freshMM), reset: () => onStep(freshMM) },
  }
}

/** The form's head, which stays at the top over what scrolls (FormShell), and a little room. */
const FORM_HEAD_PX = 64
/** …and of its foot, the Generate button, which stays over the end of it. */
const FORM_FOOT_PX = 72

/**
 * A TOOL AND EVERYTHING THAT BELONGS TO IT, whose settings fold away without hiding what they
 * are. The tool's dropdown never folds: it is what people change most. Closed, the settings
 * are listed with their values and nothing else; open, they are fields with explanations. So
 * a form reads at a glance, and nobody presses Generate on a setting they could not see —
 * which is what tabs would do. Two rules for a form that uses it: every field in `children`
 * has its entry in `values`, and a WARNING goes outside or in `picker`, never in `children`,
 * where a closed section would hide it. No `values`: just the tool, nothing to open (no
 * clearing tool picked). Open or closed is remembered per section.
 *
 * `oneOf`: the ids of the form's boxes, in order, of which ONE is open at a time (two tools' worth
 * of fields is too long a form). Closed, such a box is a summary of a line or two instead of the
 * list, which still names everything that is not its default.
 */
export function ToolSection({ id, title, pickerId, picker, values, oneOf, feedsOf, children }: {
  id: string
  title: string
  /** The dropdown's own id, which the title is the label of. */
  pickerId: string
  picker: React.ReactNode
  values: SectionValue[]
  oneOf?: readonly string[]
  /** The operation this tool cuts, once there is one, and the tool picked for it: what it runs at
   *  is a line at the box's foot, which opens under itself into the override. `roughing`: see FeedsEditor. */
  feedsOf?: { op: AnyOperation; tool: Tool; roughing?: boolean }
  children?: React.ReactNode
}) {
  const [open, flip] = useOpenSection(id, false, oneOf)
  const opens = values.length > 0
  const feedsOpen = useUIStore((s) => s.feedsOpen === id)
  const feedsId = useId()
  const box = useRef<HTMLDivElement>(null)
  const toggle = () => {
    flip()
    // The box above folding up can carry this one off the top, under the form's head.
    if (!open && oneOf) requestAnimationFrame(() => {
      const el = box.current, scroller = el?.closest('.overflow-y-auto')
      if (el && scroller && el.getBoundingClientRect().top < scroller.getBoundingClientRect().top + FORM_HEAD_PX) el.scrollIntoView({ block: 'start' })
    })
  }
  const toggleFeeds = () => {
    useUIStore.setState({ feedsOpen: feedsOpen ? null : id })
    // It opens downwards, out of sight on a box at the form's foot.
    if (!feedsOpen) requestAnimationFrame(() => document.getElementById(feedsId)?.scrollIntoView({ block: 'nearest' }))
  }
  const bodyId = useId()
  const changed = values.flatMap((v) => (v.changed ? [{ label: v.label, ...v.changed }] : []))
  return (
    <div ref={box} className="border border-default rounded-md" style={{ scrollMarginTop: FORM_HEAD_PX }}>
      {/* The title line opens and closes the settings; with none to open it is only a title.
          The whole line is the target, not just its arrow. */}
      {opens ? (
        <button type="button" onClick={toggle} aria-expanded={open} aria-controls={bodyId} aria-label={`${title} settings`}
          className="group w-full text-left px-2 pt-1.5 pb-1 rounded-t-md hover:bg-hover transition-colors">
          <SectionTitle title={title} open={open} />
        </button>
      ) : <div className="px-2 pt-1.5 pb-1"><SectionTitle title={title} /></div>}
      <label htmlFor={pickerId} className="sr-only">{title} tool</label>
      <div className={`px-2 ${opens && !open ? 'pb-1' : 'pb-2'}`}>{picker}</div>
      {/* The closed list opens them too: a value is what one clicks to change it. */}
      {opens && !open && (
        <button type="button" onClick={toggle} aria-label={`Edit ${title} settings`}
          className={`w-full text-left px-2 pt-0.5 pb-1.5 hover:bg-hover transition-colors ${feedsOf ? '' : 'rounded-b-md'}`}>
          {oneOf ? <ValueSummary values={values} /> : <ValueList values={values} />}
        </button>
      )}
      {open && opens && <div id={bodyId} className="px-2 pb-2 space-y-2.5">
        {/* What has been changed, and the way back: one button each, so a default can be read
            without giving up the value (a tablet has no hover to read it from). */}
        {changed.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 text-label">
            {changed.map((c) => (
              <button key={c.label} type="button" onClick={c.reset} title={`Set ${c.label} back to ${c.to}`}
                className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-strong text-tint-select-fg hover:bg-hover">
                <RotateCcw size={10} className="shrink-0" />{c.label}: {c.to}
              </button>
            ))}
            {changed.length > 1 && (
              <button type="button" onClick={() => changed.forEach((c) => c.reset())}
                className="px-1.5 py-0.5 text-tint-select-fg hover:underline">Reset all</button>
            )}
          </div>
        )}
        {children}
      </div>}
      {/* What it runs at, and under it, when asked for, the override. That one is written at once and
          needs no Regenerate, so it is apart from the settings above. */}
      {feedsOf && (
        <button type="button" onClick={toggleFeeds} aria-expanded={feedsOpen} aria-controls={feedsId}
          title={feedsOpen ? 'Fold the feeds and speeds away. What you set stays' : 'Run this toolpath faster or slower than its tool normally would'} {...helpAttr('feeds-speeds')}
          className={`group/feeds w-full text-left flex items-start gap-1.5 px-2 py-1.5 border-t border-subtle hover:bg-hover transition-colors ${feedsOpen ? '' : 'rounded-b-md'}`}>
          <Gauge size={13} className="shrink-0 mt-0.5 text-icon" />
          <span className="flex-1 min-w-0"><FeedsLine {...feedsOf} /></span>
          <span className="shrink-0 text-body leading-snug text-tint-select-fg group-hover/feeds:underline">{feedsOpen ? 'Done' : 'Adjust…'}</span>
        </button>
      )}
      {feedsOf && feedsOpen && (
        <div id={feedsId} role="region" aria-label={`${title} feeds and speeds`} className="px-2 pt-1 pb-2.5" style={{ scrollMarginBottom: FORM_FOOT_PX }} {...helpAttr('feeds-speeds')}>
          {/* A fresh one per bit: a slider let go half-way belongs to the bit it was dragged for. */}
          <FeedsEditor key={`${feedsOf.op.id}|${feedsOf.tool.id}|${!!feedsOf.roughing}`} {...feedsOf} />
        </div>
      )}
    </div>
  )
}

/**
 * A step-down field that knows about Auto Feeds. Off: a plain field holding the user's value.
 * On: shows the auto-calculated value, EDITABLE — typing over it pins the typed value for
 * this operation (`BaseOperation.stepDownManual`), the label turns "(manual)" and an Auto
 * button puts it back. No trip to the Job to turn Auto Feeds off for every operation just to
 * change one.
 */
export function StepDownField({ label = 'Step Down', stepDownMM, onStep, autoMM, manual = false, onManual, minMM = 0.01, maxMM }: {
  label?: string
  stepDownMM: number
  onStep: (v: number) => void
  /** The auto-calculated step-down, or null when Auto Feeds is off (or there is no tool). */
  autoMM: number | null
  manual?: boolean
  onManual: (manual: boolean) => void
  minMM?: number
  maxMM?: number
}) {
  const units = useWorkpieceStore((s) => s.units)
  const id = useId()
  if (autoMM != null) {
    return (
      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="block text-section uppercase text-tertiary" htmlFor={id}>
            {label}{' '}
            {manual
              ? <span className="text-warn normal-case">(manual)</span>
              : <span className="text-tint-select-fg normal-case">(auto)</span>}
          </label>
          {manual && (
            <button type="button" onClick={() => onManual(false)}
              title={`Back to the auto-calculated step down (${fmtLen(autoMM, units)})`}
              className="flex items-center gap-0.5 text-label text-tint-select-fg hover:underline">
              <RotateCcw size={10} /> Auto
            </button>
          )}
        </div>
        <LengthInput id={id} valueMM={manual ? stepDownMM : autoMM} minMM={minMM} maxMM={maxMM} stepMM={0.5}
          onChangeMM={(v) => { onStep(v); if (!manual) onManual(true) }} />
        {manual && (
          <p className="text-label text-secondary mt-0.5">Auto would use {fmtLen(autoMM, units)}</p>
        )}
      </div>
    )
  }
  return (
    <div>
      <label className="block text-section uppercase text-tertiary mb-1" htmlFor={id}>{label}</label>
      <LengthInput id={id} valueMM={stepDownMM} minMM={minMM} maxMM={maxMM} stepMM={0.5} onChangeMM={onStep} />
    </div>
  )
}

/** The auto-calculated step-down for this tool and cut, or null when Auto Feeds is off. Pass
 *  `engagementFraction` (WOC / D) where the cut is less than a full slot: a low one (trochoidal)
 *  lets the step go deeper, and the value shown must be the one generated. */
export function useAutoStepDownMM(tool: Tool | undefined, stepDownMM: number, depthMM: number, engagementFraction?: number): number | null {
  const autoFeedEnabled = useWorkpieceStore((s) => s.autoFeedEnabled)
  return autoFeedEnabled && tool ? effectiveStepDownMM(tool, stepDownMM, depthMM, engagementFraction) : null
}

/**
 * A depth, in mm (or inches) or as a PERCENTAGE OF THE STOCK's thickness (cam/stockDepth). A
 * number typed with its unit — 50%, 6 mm — switches to it, as the buttons do; a bare one stays
 * in the unit the field shows. The percentage is the setting and the mm follow the stock, in an
 * open form too, so a Generate after the thickness changed writes the depth the board has now.
 */
export function StockDepthInput({ label, depthMM, percent, onDepth, minMM = 0.01, startZMM = 0 }: {
  label: string
  depthMM: number
  /** Set: the depth is this % of the stock's thickness, and `depthMM` is what that comes to. */
  percent: number | undefined
  onDepth: (mm: number, percent: number | undefined) => void
  minMM?: number
  /** The surface the cut starts from: the percentage is of the stock left under it. */
  startZMM?: number
}) {
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const leftMM = stockLeftMM(thicknessMM, startZMM)
  const units = useWorkpieceStore((s) => s.units)
  const id = useId()
  const setPercent = (p: number) => {
    const held = Math.min(MAX_DEPTH_PERCENT, Math.max(MIN_DEPTH_PERCENT, p))
    onDepth(depthFromPercent(held, leftMM), held)
  }
  const setMM = (mm: number) => onDepth(Math.max(minMM, mm), undefined)
  useEffect(() => {
    if (percent !== undefined && leftMM > 0 && Math.abs(depthMM - depthFromPercent(percent, leftMM)) > 1e-6) {
      onDepth(depthFromPercent(percent, leftMM), percent)
    }
  }, [percent, leftMM, depthMM]) // eslint-disable-line react-hooks/exhaustive-deps
  const typedUnit = (v: number, unit: '%' | 'mm' | 'in') => {
    if (unit !== '%') setMM(unit === 'in' ? v * MM_PER_INCH : v)
    else if (leftMM > 0) setPercent(v)
    return true
  }
  const title = 'Type a depth, or a percentage of the stock under the start: 100% goes just through'
  return (
    <div>
      <div className="flex items-end justify-between mb-1">
        <label className="block text-section uppercase text-tertiary" htmlFor={id}>{label}</label>
        {leftMM > 0 && (
          <Segmented size="sm" value={percent === undefined ? 'length' : 'percent'}
            onChange={(v) => {
              if (v === 'length') onDepth(depthMM, undefined)
              else if (percent === undefined) setPercent((depthMM / leftMM) * 100)
            }}
            options={[
              { value: 'length', label: units, title: 'A fixed depth' },
              { value: 'percent', label: '%', title: 'A percentage of the stock under the start: follows it when it changes. 100% goes just through' },
            ]} />
        )}
      </div>
      {percent === undefined
        ? <LengthField id={id} valueMM={depthMM} onChangeMM={setMM} minMM={minMM} stepMM={0.5} className={FIELD_CLS} title={title} onTypedUnit={typedUnit} />
        : <NumericInput id={id} value={percent} onChange={setPercent} min={MIN_DEPTH_PERCENT} max={MAX_DEPTH_PERCENT} step={5} unit="%"
            className={FIELD_CLS} title={title} onTypedUnit={typedUnit} />}
      {percent !== undefined && (
        <p className="text-label text-secondary mt-0.5">{fmtLen(depthMM, units)} {leftMM < thicknessMM ? `of the ${fmtLen(leftMM, units)} left under the start` : `in the ${fmtLen(thicknessMM, units)} stock`}</p>
      )}
    </div>
  )
}
const MIN_DEPTH_PERCENT = 0.1
// Past 100 for a cut a little into the spoilboard, which the field then warns about.
const MAX_DEPTH_PERCENT = 200

/** How deep a cut goes, with its two warnings. The step-down is the tool's: see ToolSection. */
export function DepthField({ depthMM, percent, onDepth, maxDepthMM, startZMM = 0 }: {
  depthMM: number
  percent: number | undefined
  onDepth: (mm: number, percent: number | undefined) => void
  maxDepthMM?: number
  // Surface the cut starts from. Depth is measured from there, so both warnings below
  // have to test the TOTAL reach from stock top, not the depth field alone.
  startZMM?: number
}) {
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const units = useWorkpieceStore((s) => s.units)
  // Reach from the stock top: an op starting 2 mm down needs 2 mm more tool than its
  // depth field says, and gets 2 mm closer to the spoilboard.
  const totalDepthMM = Math.abs(Math.min(0, startZMM)) + depthMM
  const depthExceeds = maxDepthMM != null && totalDepthMM > maxDepthMM
  // Guard against plunging past the bottom of the stock into the spoilboard.
  const pastStockMM = thicknessMM > 0 ? totalDepthMM - thicknessMM : 0
  const cutsPastStock = pastStockMM > 0.001
  return (
    <div>
      <StockDepthInput label="Depth" depthMM={depthMM} percent={percent} onDepth={onDepth} startZMM={startZMM} />
      {depthExceeds && (
        <p className="text-label text-warn flex items-center gap-1 mt-0.5">
          <AlertCircle size={10} className="shrink-0" />
          Exceeds tool Max Z ({fmtLen(maxDepthMM, units)})
        </p>
      )}
      {cutsPastStock && (
        <p className="text-label text-warn flex items-center gap-1 mt-0.5">
          <AlertCircle size={10} className="shrink-0" />
          {fmtLen(pastStockMM, units)} past stock bottom ({fmtLen(thicknessMM, units)})
        </p>
      )}
    </div>
  )
}

/**
 * Why a Generate failed, in the form that asked for it.
 *
 * Every failure also reaches the status bar (see `toolpathStore.setError`), but that
 * message is transient and sits at the far end of the window from the button that was
 * just clicked. Four of the fourteen forms had a banner of their own and the rest had
 * nothing, so whether a failure was explained depended on which form you were in. One
 * definition, rendered by every form, directly above its Generate button.
 */
/**
 * A form's non-fatal banner: the Generate worked, but not the way the user asked for it.
 *
 * Amber and a triangle, so it cannot be mistaken for FormError below it — nothing failed
 * and nothing needs fixing, but a strategy the user chose on purpose was not the one that
 * ran, and silently machining something else is how a surprise ends up on the spindle.
 * Also published to the status bar, which is where an AUTOMATIC regeneration reports (no
 * form is open then, because nobody clicked anything) — but that is one truncating
 * transient line, so a user watching the panel they just clicked in would miss it.
 */
export function FormNotice({ msg }: { msg: string | null }) {
  if (!msg) return null
  return (
    <p className="text-body text-warn flex items-start gap-1.5">
      <AlertTriangle size={ICON.sm} className="mt-0.5 shrink-0" />{msg}
    </p>
  )
}

export function FormError({ msg }: { msg: string | null }) {
  if (!msg) return null
  return (
    <p className="text-body text-danger flex items-start gap-1.5">
      <AlertCircle size={ICON.sm} className="mt-0.5 shrink-0" />{msg}
    </p>
  )
}

export { discardFailedOps } from '../../ops/batchGenerate'

/**
 * `[message, report, clear]` for a form's Generate.
 *
 * `report` marks the operation failed — which publishes the status-bar message and
 * clears its segments — and hands back the text for the banner, so the two can never
 * disagree about what went wrong. Call `clear()` at the top of a Generate.
 */
export function useGenerateError(): [string | null, (opId: string, err: unknown) => string, () => void] {
  const [msg, setMsg] = useState<string | null>(null)
  const report = (opId: string, err: unknown) => {
    const text = err instanceof Error ? err.message : 'Generation failed'
    useToolpathStore.getState().setError(opId, text)
    setMsg(text)
    return text
  }
  return [msg, report, () => setMsg(null)]
}

// `onClick` receives the mouse event so a form can read modifiers — PocketForm uses
// shift-click to force a strategy the shape would otherwise decline. Handlers that take no
// argument stay assignable, so the other forms are unaffected.
/**
 * The form's Generate button, which IS its progress bar while it runs — and, beside it, a
 * STOP. A long generation (a 3D profile, an adaptive pocket, a few hundred labels) was
 * stoppable only by undoing or opening another project, which nobody would look for.
 *
 * Stop is `abortGeneration`, the same abort undo uses: the workers are terminated (the
 * only real stop — a solve never yields), operations that finished keep their
 * toolpaths, and the one cut short is left NEEDS-UPDATE rather than failed — the user
 * stopped it, nothing went wrong — and the form still remembers it, so Generate picks it
 * back up. Every generate loop already treats the cancel as a stop, not a failure.
 *
 * `reason` is what a Generate would change (batchGenerate `generateReason`). Null — nothing:
 * the toolpath on the canvas is the one it would make — turns the button off and says so.
 * Left out, the button does not know and stays on.
 */
export function GenerateBtn({ disabled, generating, onClick, label = 'Generate Toolpath', title, reason }: { disabled: boolean; generating: boolean; onClick: (e: React.MouseEvent) => void; label?: string; title?: string; reason?: GenerateReason }) {
  const upToDate = reason === null && !generating && !disabled
  // The form host marks the form changed on any input in it, a feed slider or a value typed
  // back included, and only Generate cleared that — which is now off. So what the form
  // really differs by decides, or closing it would ask about changes there are none of.
  const dirty = useUIStore((s) => s.formDirty)
  const lastReason = useRef(reason)
  useEffect(() => {
    if (reason === null && dirty) useUIStore.getState().setFormDirty(false)
    // …and a field that only commits on blur is a change after its typing was cleared.
    else if (reason === 'settings' && lastReason.current === null && !dirty) useUIStore.getState().setFormDirty(true)
    lastReason.current = reason
  }, [reason, dirty])
  // Progress is only published once a generation has been running long enough to be worth
  // showing (see genProgressStore); short ones keep the plain spinner.
  const pct = useGenProgressStore((s) => s.overall)
  const stage = useGenProgressStore((s) => s.label)
  const showBar = generating && pct !== null
  // Editing an operation that is already in the program: Simulate beside the button, a small
  // second action, so both stay in view at the foot of the form.
  const editOpId = useUIStore((s) => s.editOpId)
  const form = useUIStore((s) => s.openFormId) ?? ''
  const simulate = !!editOpId && form in OP_ICONS && !(form in PATH_TOOL_ICONS)

  const main = (
    <button onClick={(e) => { onClick(e); useUIStore.getState().setFormDirty(false) }} disabled={disabled || generating || upToDate}
      title={upToDate ? 'Nothing has changed since this toolpath was generated' : title}
      className="relative flex-1 min-w-0 h-[34px] rounded-md text-body font-semibold bg-inverse hover:opacity-90 text-on-inverse disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-1.5 overflow-hidden">
      {/* Fill behind the label, so the button itself is the progress bar. */}
      {showBar && (
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 bg-tint-select-bg/60 transition-[width] duration-150 ease-linear"
          style={{ width: `${Math.round(pct * 100)}%` }}
        />
      )}
      <span className="relative flex items-center gap-1.5 truncate">
        {generating && <Loader2 size={ICON.sm} className="animate-spin shrink-0" />}
        {generating
          ? showBar
            ? `${stage ? `${stage} · ` : ''}${Math.round(pct * 100)}%`
            : 'Generating…'
          : upToDate ? 'Toolpath Up to Date' : label}
      </span>
    </button>
  )
  // Fixed at the foot of the form while the rest scrolls under it, on the form's own ground
  // and across its full width (the FormShell body's 16 px padding), so it is always in reach.
  // At the end of the scroll it sits where it is written, the last thing in the form.
  const foot = 'sticky bottom-0 z-10 -mx-4 px-4 py-2 bg-panel border-t border-subtle'
  if (!generating) return (
    <div className={`${foot} flex gap-1.5`}>
      {main}
      {simulate && (
        <button type="button" onClick={goSimulate} title="Simulate the whole program" aria-label="Simulate"
          className="shrink-0 w-[34px] h-[34px] rounded-md flex items-center justify-center border border-default text-icon hover:bg-hover hover:text-icon-strong transition-colors">
          <Play size={ICON.sm} />
        </button>
        // TODO(redesign): "Simulate op" — simulate this operation alone — see TODO-redesign.md.
      )}
    </div>
  )
  return (
    <div className={`${foot} flex gap-1.5`}>
      {/* Generating is not disabled-looking: it is the progress, so it stays at full colour. */}
      <div className="flex-1 min-w-0 flex [&>button:disabled]:opacity-100 [&>button:disabled]:cursor-default">{main}</div>
      <button onClick={() => { if (abortGeneration() === 0) useUIStore.getState().showStatus('Generation stopped') }} title="Stop generating — finished toolpaths are kept; the rest are left to regenerate"
        className="shrink-0 px-2.5 py-1.5 rounded text-body font-medium bg-danger hover:bg-danger text-on-inverse transition-colors flex items-center gap-1.5">
        <Square size={ICON.sm} className="fill-current" />Stop
      </button>
    </div>
  )
}

// ─── The batch Generate (see batchGenerate.ts) ────────────────────────────────

/**
 * A Generate whose form was reopened under it. A Regenerate that drops the operation the form was
 * opened on moves the form to another (`onReanchor`), which mounts it afresh: the progress, the Stop
 * and any failure belonged to the one that went, so they are kept here for the one that came.
 */
const NOT_HANDED = { opIds: [] as string[], generating: false, errorMsg: null as string | null }
const useHandedOver = create(() => NOT_HANDED)

/**
 * A form's Generate: `generate(args, form)` runs `runBatchGenerate` with the form's own
 * error banner, and saves `form` as the defaults for the next one — under `formKey`, or under
 * every key it returns for this form (Profile keeps a set per cut side, `profileSaveKeys`).
 */
export function useBatchGenerate<F extends object>(type: BatchGenerateArgs['type'], formKey: string | ((form: F) => string[])) {
  const [generating, setGenerating] = useState(false)
  const [errorMsg, reportError, clearError] = useGenerateError()
  const editOpId = useUIStore((s) => s.editOpId)
  const handed = useHandedOver((s) => (s.opIds.includes(editOpId ?? '') ? s : null))
  // What was handed over is said until this form is put away, or generates again.
  useEffect(() => () => { if (!useHandedOver.getState().generating) useHandedOver.setState(NOT_HANDED) }, [])
  const save = useFormDefaultsStore((s) => s.save)
  const generate = async (args: FormGenerateArgs, form: F) => {
    clearError()
    useHandedOver.setState(NOT_HANDED)
    setGenerating(true)
    let handedOver = false
    try {
      await runBatchGenerate({
        ...args, type,
        onError: (opId, err) => { const errorMsg = reportError(opId, err); if (handedOver) useHandedOver.setState({ errorMsg }) },
        onReanchor: (opIds) => { handedOver = true; useHandedOver.setState({ opIds, generating: true, errorMsg: null }) },
      })
    } finally {
      setGenerating(false)
      if (handedOver) useHandedOver.setState({ generating: false })
      for (const key of typeof formKey === 'string' ? [formKey] : formKey(form)) save(key, form)
    }
  }
  return { generating: generating || !!handed?.generating, errorMsg: errorMsg ?? handed?.errorMsg ?? null, generate }
}

/**
 * The Generate of a form that makes ONE operation — Surface, Photo V-Carve, 3D Profile.
 * It is a batch of one through the same `runBatchGenerate`: those three forms each wrote
 * out the add/update, remember, generate, report and discard steps by hand, and had
 * drifted (one saved its defaults after a failure, two only on success; one could leave
 * the button spinning; none checked a Stop pressed between jobs).
 *
 * `key` is what the form session remembers the op by (the model or image path, or a
 * fixed key for an op with no path). `settings` must not carry `name`: the name is
 * written only where it is still the automatic one, never over one the user typed.
 */
export function useSingleGenerate<F extends object>(type: BatchGenerateArgs['type'], formKey: string, session: BatchGenerateArgs['session']) {
  const { generating, errorMsg, generate } = useBatchGenerate<F>(type, formKey)
  const run = (a: SingleGenerate, form: F) => generate(singleGenerateArgs(a, session), form)
  const reasonFor = (a: SingleGenerate | null) => generateReason(a && singleGenerateArgs(a, session))
  return { generating, errorMsg, generate: run, reasonFor }
}

/** Whose feeds a one-operation form shows: the one it edits, or made under `key`. */
export function useFeedOp<O extends AnyOperation>(editOp: O | undefined, session: { liveOpId: (key: string) => string | undefined }, key: string): O | undefined {
  const made = session.liveOpId(key)
  return useToolpathStore((s) => editOp ?? (made ? s.operations.find((o) => o.id === made) as O | undefined : undefined))
}

/** Whether Shift or Alt is held: Pocket's Shift-click asks for something no setting says, so
 *  it has to get through a button that is otherwise off. */
export function useForceKeyHeld(): boolean {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    const on = (e: KeyboardEvent) => setHeld(e.shiftKey || e.altKey)
    const off = () => setHeld(false)
    window.addEventListener('keydown', on); window.addEventListener('keyup', on); window.addEventListener('blur', off)
    return () => { window.removeEventListener('keydown', on); window.removeEventListener('keyup', on); window.removeEventListener('blur', off) }
  }, [])
  return held
}

/** The Generate button's words: an edited batch regenerates, a repeat click updates. */
export function generateLabel(editing: boolean, updating: boolean): string {
  return editing ? 'Regenerate Toolpath' : updating ? 'Update Toolpath' : 'Generate Toolpath'
}

/** Shown above the form while there is nothing to cut. */
export function NoPathBanner({ editing, closed = false }: { editing: boolean; closed?: boolean }) {
  return (
    <p className="text-body text-warn flex items-center gap-1">
      <AlertCircle size={ICON.sm} /> {editing ? 'Path not found' : closed ? 'Select a closed path first' : 'Select a path first'}
    </p>
  )
}

/** A labelled on/off — Ramp In, Finishing pass, Invert Pocket — as a toggle row: the words
 *  on the left, a switch on the right. Still a checkbox underneath, so the label clicks it. */
export const SWITCH_CLS = "appearance-none flex-shrink-0 w-7 h-4 rounded-full bg-hover border border-strong relative cursor-pointer transition-colors checked:bg-inverse checked:border-inverse before:content-[''] before:absolute before:top-px before:left-px before:w-3 before:h-3 before:rounded-full before:bg-icon before:transition-transform checked:before:translate-x-3 checked:before:bg-panel disabled:opacity-40 disabled:cursor-not-allowed"

export function CheckRow({ id, checked, onChange, label, hint }: {
  id: string; checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string
}) {
  return (
    <div className="flex items-center gap-2.5">
      <label htmlFor={id} className="flex-1 min-w-0 flex flex-col gap-0.5 cursor-pointer">
        <span className="text-label text-primary">{label}</span>
        {hint && <span className="text-[11px] text-tertiary">{hint.charAt(0).toUpperCase() + hint.slice(1)}</span>}
      </label>
      <input type="checkbox" id={id} checked={checked} onChange={(e) => onChange(e.target.checked)} className={SWITCH_CLS} />
    </div>
  )
}

/**
 * The paths a batch cuts, above the Generate button — see PathListSection. A single-path
 * form passes each path as a boundary with no islands. Islands keep their label because
 * that is a real distinction; nothing else needs one.
 */
export function BatchPathList({ groups, addedIds, removed, editing }: {
  groups: { boundary: ImportedPath; islands: ImportedPath[] }[]
  addedIds: Set<string>
  removed: ImportedPath[]
  editing: boolean
}) {
  // A member clicked out in the list is drawn in its own row by the list (ExcludedAfter);
  // only one taken out on the canvas joins the removed rows at the end.
  const excludedIds = useExcludedPathIds()
  const removedRows = removed.filter((p) => !excludedIds.has(p.id))
  return (
    <PathListSection count={groups.reduce((n, g) => n + 1 + g.islands.length, 0)}
      toggle listed={removedRows.map((p) => p.id)}>
      {groups.map(({ boundary, islands }, gi) => (
        <div key={boundary.id} className="space-y-0.5">
          <PathChip path={boundary} index={groups.length > 1 ? gi + 1 : undefined}
            state={addedIds.has(boundary.id) ? 'added' : undefined} />
          {islands.map((p) => (
            <PathChip key={p.id} path={p} label="island" state={addedIds.has(p.id) ? 'added' : undefined} />
          ))}
        </div>
      ))}
      {removedRows.map((p) => <PathChip key={p.id} path={p} state="removed" />)}
      {editing && <PathRevisionHint added={addedIds.size} removed={removed.length} />}
    </PathListSection>
  )
}

// The path list by id, built once per paths array and shared by every form that looks
// paths up by id on render — a `paths.find` per batch op was ~165k comparisons a render
// with a 186-hole drill batch open on an 890-path sheet.
const pathIndexes = new WeakMap<readonly ImportedPath[], Map<string, ImportedPath>>()
export function pathIndex(paths: readonly ImportedPath[]): Map<string, ImportedPath> {
  let m = pathIndexes.get(paths)
  if (!m) { m = new Map(paths.map((p) => [p.id, p])); pathIndexes.set(paths, m) }
  return m
}
