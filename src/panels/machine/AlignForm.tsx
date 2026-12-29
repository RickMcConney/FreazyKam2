// ─── Align form ──────────────────────────────────────────────────────────────
import { useEffect, useMemo } from 'react'
import {
  AlertCircle,
  AlignStartVertical, AlignCenterVertical, AlignEndVertical, AlignStartHorizontal, AlignCenterHorizontal,
  AlignEndHorizontal, AlignHorizontalSpaceAround, AlignVerticalSpaceAround,
} from 'lucide-react'
import { FormShell, PathChip, PathListSection } from './shared'
import { ICON } from '../../theme'
import { Segmented } from '../../ui'
import { LengthField } from '../../components/LengthField'
import { usePathsStore, useSelectedPaths, bakePathsSteps } from '../../store/pathsStore'
import { useConstraintsStore } from '../../store/constraintsStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { useUIStore } from '../../store/uiStore'
import { useToolStore } from '../../store/toolStore'
import { useToolpathStore } from '../../store/toolpathStore'
import { cutGapMM } from '../../tools/cutGap'
import {
  alignMoves, alignUnits, asOneBlock, blockingConstraints, distributeMinimum, distributeMoves, insetBox, sheetBoxOf, unionBox,
  EDGE_AXIS, type AlignEdge, type AlignResult, type Axis, type Box,
} from '../../tools/align'

const EDGES: { edge: AlignEdge; label: string; Icon: typeof AlignStartVertical }[] = [
  { edge: 'left', label: 'Align left edges', Icon: AlignStartVertical },
  { edge: 'hcenter', label: 'Align centres across', Icon: AlignCenterVertical },
  { edge: 'right', label: 'Align right edges', Icon: AlignEndVertical },
  { edge: 'top', label: 'Align top edges', Icon: AlignStartHorizontal },
  { edge: 'vcenter', label: 'Align centres up and down', Icon: AlignCenterHorizontal },
  { edge: 'bottom', label: 'Align bottom edges', Icon: AlignEndHorizontal },
]

const headCls = 'block text-section uppercase text-tertiary mb-1'
const btnCls = 'flex items-center justify-center w-7 h-7 rounded text-icon hover:text-primary hover:bg-hover transition-colors disabled:opacity-40 disabled:pointer-events-none'

/**
 * ALIGN AND DISTRIBUTE, for what is selected (tools/align), as a tool under Modify. A button moves the
 * objects at once, so there is nothing to apply and closing it asks nothing (uiStore LIVE_FORMS). Against the selection's box or
 * the sheet each object is on; one object has nothing to line up with but its sheet.
 * Objects that are grouped or constrained together move as one; one the stock holds stays.
 * Both are said above the buttons as soon as the selection is made, and the canvas shows
 * the constraints behind them while a button or that warning is under the pointer.
 */
export function AlignForm({ onClose }: { onClose: () => void }) {
  const selectedPaths = useSelectedPaths()
  const paths = usePathsStore((s) => s.paths)
  const constraints = useConstraintsStore((s) => s.constraints)
  const widthMM = useWorkpieceStore((s) => s.widthMM)
  const heightMM = useWorkpieceStore((s) => s.heightMM)
  const alignTo = useUIStore((s) => s.alignTo)
  const asBlock = useUIStore((s) => s.alignAsBlock)
  const gapSetting = useUIStore((s) => s.distributeGapMM)
  const lengthUnits = useWorkpieceStore((s) => s.units)
  const operations = useToolpathStore((s) => s.operations)
  const tools = useToolStore((s) => s.tools)
  const marginMM = useUIStore((s) => s.sheetMarginMM)
  const setOptions = useUIStore((s) => s.setAlignOptions)
  const setBlockers = useUIStore((s) => s.setAlignBlockers)
  // What the canvas shows as in the way belongs to the button under the pointer, so it goes
  // when the form does.
  useEffect(() => () => useUIStore.getState().setAlignBlockers([]), [])

  const stock = useMemo(() => ({ widthMM, heightMM }), [widthMM, heightMM])
  const units = useMemo(() => alignUnits(selectedPaths, paths, constraints, stock), [selectedPaths, paths, constraints, stock])
  // TOOLPATHS: the gap the objects' own cuts need; null when none is cut round its outside.
  const fromToolpaths = gapSetting === 'toolpaths'
  const cutGap = useMemo(() => {
    if (!fromToolpaths) return null
    const byId = new Map(selectedPaths.map((p) => [p.id, p]))
    return cutGapMM(units.map((u) => u.pathIds.flatMap((id) => byId.get(id) ?? [])), operations, paths, tools)
  }, [fromToolpaths, units, selectedPaths, operations, paths, tools])
  const gapMM = fromToolpaths ? cutGap?.gapMM ?? 0 : gapSetting
  if (units.length === 0) return (
    <FormShell title="Align" onClose={onClose}>
      <p className="text-body text-warn flex items-center gap-1">
        <AlertCircle size={ICON.sm} /> Select the parts to line up
      </p>
      {/* Any clicked out of the list, to be put back. */}
      <PathListSection count={0} toggle>{null}</PathListSection>
    </FormShell>
  )
  const toSheet = units.length === 1 || alignTo === 'sheet'

  // The sheet the box is on, less the margin that keeps parts off its edge.
  const sheetArea = (b: Box) => insetBox(sheetBoxOf(b, stock), marginMM)

  function bake(r: AlignResult) {
    if (r.moves.length === 0) return
    bakePathsSteps(r.moves.map((m) => ({ pathIds: m.pathIds, step: { kind: 'translate', dx: m.dx, dy: m.dy } })), 'move')
  }

  function align(edge: AlignEdge) {
    if (!toSheet) {
      const box = unionBox(units.map((u) => u.box))
      bake(alignMoves(units, edge, () => box))
      return
    }
    bake(alignMoves(asBlock ? [asOneBlock(units)] : units, edge, (b) => sheetArea(b)))
  }

  function distribute(axis: Axis) {
    const span = toSheet ? sheetArea(unionBox(units.map((u) => u.box))) : null
    bake(distributeMoves(units, axis, gapMM, span))
  }

  // Under the pointer or in focus, a button has the canvas show the constraints in its way.
  const showsBlockers = (axis: Axis, block: boolean) => {
    const on = () => setBlockers(blockingConstraints(units, axis, block))
    const off = () => setBlockers([])
    return { onMouseEnter: on, onFocus: on, onMouseLeave: off, onBlur: off }
  }
  const alignsAsBlock = toSheet && asBlock && units.length > 1

  // SAID AS SOON AS THE SELECTION IS MADE, not after a click: which objects constraints tie
  // together, and which a stock edge holds. Under the pointer, the line has the canvas show
  // every constraint it is about.
  const tied = units.reduce((n, u) => n + ((u.objects ?? 1) > 1 ? u.objects! : 0), 0)
  const heldAxes = (['x', 'y'] as const).filter((ax) => units.some((u) => u.locked.has(ax)))
  const heldCount = units.filter((u) => u.locked.size > 0).length
  const warnings = [
    tied > 0 && `${tied} objects are tied by constraints and move together`,
    heldCount > 0 && `${heldCount === 1 ? '1 object is' : `${heldCount} objects are`} held by the stock edge ${
      heldAxes.length === 2 ? 'both ways' : heldAxes[0] === 'x' ? 'left to right' : 'up and down'}`,
  ].filter((w): w is string => !!w)
  const allBlockers = () => setBlockers([...new Set([...blockingConstraints(units, 'x', false), ...blockingConstraints(units, 'y', false)])])

  const noCut = fromToolpaths && !cutGap
  const canDistribute = !noCut && units.length >= distributeMinimum(gapMM, toSheet ? unionBox(units.map((u) => u.box)) : null)
  const cannotDistribute = noCut ? 'None of these objects has an outside cut to take the gap from'
    : `Distribute needs ${distributeMinimum(gapMM, toSheet ? units[0].box : null)} objects or more`
  const against = toSheet ? 'its sheet' : 'the selection'

  return (
    <FormShell title="Align" onClose={onClose}>
      {warnings.length > 0 && (
        <div className="flex flex-col gap-0.5 text-label text-warn cursor-default" title="Point here to see those constraints on the canvas"
          onMouseEnter={allBlockers} onMouseLeave={() => setBlockers([])}>
          {warnings.map((w) => <p key={w}>{w}</p>)}
        </div>
      )}
      <div>
      <div className={headCls}>Align to</div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 min-h-7">
        {units.length === 1
          ? <span className="text-label text-tertiary">Against its sheet</span>
          : (
            <Segmented size="sm" value={alignTo} onChange={(v) => setOptions({ alignTo: v })}
              options={[
                { value: 'selection', label: 'Selection', title: 'Line the objects up with each other' },
                { value: 'sheet', label: 'Sheet', title: 'Line the objects up with the sheet they are on' },
              ]} />
          )}
        {/* To the right of the switch, so it appearing moves nothing under the pointer. */}
        {toSheet && (
          <label className="flex items-center gap-1 h-7 w-[6.75rem] px-1.5 rounded bg-raised border border-strong focus-within:border-tint-select-fg"
            title="How far in from the sheet's edge to put things">
            <span className="text-label text-tertiary select-none">Margin</span>
            <LengthField valueMM={marginMM} minMM={0} onChangeMM={(mm) => setOptions({ sheetMarginMM: mm })} title="How far in from the sheet's edge"
              steppers={false} className="flex-1 min-w-0 w-0 text-body text-primary font-mono tabular-nums bg-transparent outline-none" />
          </label>
        )}
        {units.length > 1 && alignTo === 'sheet' && (
          <label className="flex items-center gap-1.5 cursor-pointer" title="Move the selection as one block, so its layout stays as it is">
            <input type="checkbox" className="accent-tint-select-fg w-3.5 h-3.5"
              checked={asBlock} onChange={(e) => setOptions({ alignAsBlock: e.target.checked })} />
            <span className="text-label text-tertiary">As one block</span>
          </label>
        )}
      </div>
      </div>
      <div>
      <div className={headCls}>Align</div>
      <div className="flex items-center gap-0.5 -mx-1">
        {EDGES.map(({ edge, label, Icon }, i) => (
          <span key={edge} className={i === 3 ? 'ml-2 flex' : 'flex'}>
            <button type="button" aria-label={label} title={`${label}, against ${against}`} onClick={() => align(edge)} className={btnCls}
              {...showsBlockers(EDGE_AXIS[edge], alignsAsBlock)}>
              <Icon size={ICON.md} />
            </button>
          </span>
        ))}
      </div>
      </div>
      <div>
      <div className={headCls}>Distribute</div>
      <div className="flex flex-wrap items-center gap-0.5">
        <button type="button" aria-label="Distribute across" disabled={!canDistribute} onClick={() => distribute('x')} className={btnCls + ' -ml-1'} {...showsBlockers('x', false)}
          title={canDistribute ? 'Space the objects evenly from left to right' : cannotDistribute}>
          <AlignHorizontalSpaceAround size={ICON.md} />
        </button>
        <button type="button" aria-label="Distribute up and down" disabled={!canDistribute} onClick={() => distribute('y')} className={btnCls} {...showsBlockers('y', false)}
          title={canDistribute ? 'Space the objects evenly from top to bottom' : cannotDistribute}>
          <AlignVerticalSpaceAround size={ICON.md} />
        </button>
        {/* Left, after the buttons, so the gap field appearing to its right moves nothing. */}
        <Segmented size="sm" className="ml-2" value={gapSetting === null ? 'even' : fromToolpaths ? 'toolpaths' : 'gap'}
          onChange={(v) => setOptions({ distributeGapMM: v === 'even' ? null : v === 'toolpaths' ? v : 6 })}
          options={[
            { value: 'even', label: 'Even', title: toSheet ? 'Spread them over the sheet: the outer two at the margin, the rest evenly between' : 'Keep the outer two where they are and even out the gaps between' },
            { value: 'gap', label: 'Gap', title: `This exact gap between the objects, ${toSheet ? 'centred on the sheet' : 'about the middle of the row'} — at least the cutter's width to cut between them` },
            { value: 'toolpaths', label: 'Toolpaths', title: 'The gap their outside cuts need: the cutter, and the stock allowance and finishing pass on both walls' },
          ]} />
        {cutGap && <span className="ml-1 text-label text-secondary font-mono tabular-nums">{fmtLen(cutGap.gapMM, lengthUnits)}</span>}
        {typeof gapSetting === 'number' && (
          // The same box as the Properties panel's fields.
          <label className="flex items-center gap-1 h-7 w-20 ml-1 px-1.5 rounded bg-raised border border-strong focus-within:border-tint-select-fg">
            <LengthField valueMM={gapSetting} minMM={0} onChangeMM={(mm) => setOptions({ distributeGapMM: mm })} title="The gap between the objects"
              steppers={false} className="flex-1 min-w-0 w-0 text-body text-primary font-mono tabular-nums bg-transparent outline-none" />
          </label>
        )}
      </div>
      {noCut && <p className="mt-1 text-label text-warn">Give the objects an outside profile first.</p>}
      {cutGap && cutGap.uncut > 0 && (
        <p className="mt-1 text-label text-secondary">{cutGap.uncut} of these {units.length} objects {cutGap.uncut === 1 ? 'has' : 'have'} no outside cut yet.</p>
      )}
      </div>
      <PathListSection count={selectedPaths.length} toggle>
        {selectedPaths.map((p) => <PathChip key={p.id} path={p} />)}
      </PathListSection>
    </FormShell>
  )
}
