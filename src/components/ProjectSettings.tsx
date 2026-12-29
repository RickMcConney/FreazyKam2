// THE PROJECT SETTINGS: a sheet over whatever step is on show, as the machine profile is —
// the name and the machine it is for in its title, then four cards: the Stock and where its origin is, what it is
// made of and how the Job is cut. Each setting is shown as a picture of what it sets (the
// block with its axes, the origin on it, the zero on its side) beside the numbers. Opened from
// File › Project settings…, from the stock's label on the canvas (canvas/StockLabel), from the
// stock at the head of the tool list and from the command palette (design/openProjectSettings).
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Shrink } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useProjectStore } from '../store/projectStore'
import { useUIStore, openForm } from '../store/uiStore'
import { useWorkpieceStore, fmtLen, lenValue, ORIGIN_NAME, type OriginPosition, type Material } from '../store/workpieceStore'
import { materialGroups, materialInfo, materialColors, swatchFill, useMaterialLibrary } from '../store/materialStore'
import { useTabStore } from '../store/tabStore'
import { drawingAxes, type MachineXDir } from '../cam/machineFrame'
import { rotaryFrame, DEFAULT_ROTARY, fitMargins, heldTailMM, rotaryRunsAcross, rotaryZeroMM, type RotaryStock } from '../cam/rotary'
import { useToolpathStore } from '../store/toolpathStore'
import { usePathsStore } from '../store/pathsStore'
import { useConstraintsStore } from '../store/constraintsStore'
import { fitViewTo } from '../store/canvasStore'
import { barFit, fitBarToModels, fitBlocker, fitStockToParts, stockFit } from '../tools/fitStock'
import { ElsewhereNote } from '../panels/WorkpiecePanel'
import { MachineIcon } from '../icons/MachineIcon'
import { useMachineMenu } from '../panels/MachineList'
import { machineLabel, projectsOtherMachine, useMachineLibraryStore } from '../store/machineLibraryStore'
import { switchBlocked, switchMachine } from '../store/machineSwitch'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useMachineStore } from '../machine/machineStore'
import { LengthField } from './LengthField'
import { NUMERIC_HINT } from './parseNumeric'
import InfoPopover from './InfoPopover'
import { openHoldDown } from '../design/openHoldDown'
import { useHeldParts } from '../design/HoldDown'
import { helpAttr, type HelpTopic } from '../help/helpTopics'
import { ChevronDown, Menu, Sheet, Segmented, Switch, TitleField, cx } from '../ui'

export function ProjectSheet() {
  const open = useUIStore((s) => s.sheet === 'project')
  const close = () => useUIStore.getState().closeSheet()
  return (
    // The name in the title: "Project: [its name]", edited where it stands.
    <Sheet open={open} onClose={close} width={980}
      title={<span className="flex items-center gap-3 mb-1.5">Project:<NameField /><MachinePicker /></span>}
      subtitle="Saved with the project: its name, the stock it is cut from, how it is cut and which machine it is for.">
      <div className="flex-1 min-w-0 flex flex-col">
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
        <OtherMachineNote />
        <div className="grid grid-cols-2 gap-4">
          <Card title="Stock" help="setup"><StockCard /></Card>
          <Card title="Origin"><OriginCard /></Card>
          <Card title="Material" action={
            <button type="button" onClick={() => useUIStore.getState().openLibrary('materials')} className={linkCls}
              title="The material library: edit a material's numbers, or add your own">Manage materials…</button>
          }><MaterialPicker /></Card>
          <Card title="Job" help="job"><JobCard /></Card>
        </div>
      </div>
      <ElsewhereNote here="project" />
      </div>
    </Sheet>
  )
}

/** Choosing a machine for the project also puts it in use. */
const chooseMachine = (id: string) => { if (switchMachine(id)) useProjectStore.getState().setMachineId(id) }

/** The machine the project is for, beside its name; not there at all with only one to choose. */
function MachinePicker() {
  const lib = useMachineLibraryStore()
  const units = useWorkpieceStore((s) => s.units)
  const post = usePostProcessorStore((s) => s.profiles.find((p) => p.id === s.activeId)?.name ?? '')
  const menu = useMachineMenu(chooseMachine)
  const active = lib.machines.find((m) => m.id === lib.activeId)
  if (lib.machines.length < 2 || !active) return null
  const { tableLimitWidthMM: w, tableLimitHeightMM: h, tableLimitDepthMM: z } = active.settings
  const n = (mm: number) => String(Number(lenValue(mm, units, 1)))
  return (
    <span className="flex items-center gap-3 min-w-0 ml-3" {...helpAttr('machine-profile')}>
      Machine:
      <Menu className="min-w-0" items={menu}
        title={`The machine this project is for: choose another. ${n(w)} × ${n(h)} × ${n(z)} ${units} · ${post}`}
        buttonClassName="max-w-[320px] h-8 !gap-2 px-2.5 border border-default bg-raised text-title"
        trigger={<>
          <MachineIcon look={active.look} size={18} className="text-icon flex-shrink-0" />
          <span className="text-primary truncate">{machineLabel(active)}</span>
          <ChevronDown size={14} className="text-icon flex-shrink-0" />
        </>} />
    </span>
  )
}

/** A project opened for another machine says so and leaves the choice, since a project never
 *  changes the machine by itself. */
function OtherMachineNote() {
  const lib = useMachineLibraryStore()
  const other = projectsOtherMachine(useProjectStore((s) => s.machineId), lib)
  const blocked = switchBlocked(useMachineStore((s) => s.link))
  const active = lib.machines.find((m) => m.id === lib.activeId)
  if (!other || !active) return null
  const btn = 'h-7 px-2.5 rounded-md border border-strong bg-raised text-body text-primary hover:bg-hover disabled:opacity-50'
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 mb-4 px-2.5 py-2 rounded-md bg-tint-warn-bg text-tint-warn-fg text-body">
      <AlertTriangle size={15} className="flex-shrink-0" />
      <span className="flex-1 min-w-0">This project is for <b className="font-semibold">{machineLabel(other)}</b>.{blocked ? ` ${blocked}.` : ''}</span>
      <button type="button" className={btn} disabled={!!blocked} onClick={() => chooseMachine(other.id)}>Switch to {machineLabel(other)}</button>
      <button type="button" className={btn} onClick={() => useProjectStore.getState().setMachineId(lib.activeId)}>Use {machineLabel(active)} for this project</button>
    </div>
  )
}

const linkCls = 'text-body text-tint-select-fg hover:underline'
const fieldCls = 'w-full bg-raised border border-strong rounded px-2 py-1 text-body text-primary focus:border-tint-select-fg focus:outline-none font-mono'

function Card({ title, action, help, children }: { title: string; action?: React.ReactNode; help?: HelpTopic; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3 p-4 rounded-lg bg-app/60 border border-subtle min-w-0" {...(help ? helpAttr(help) : {})}>
      <header className="flex items-center gap-2">
        <h3 className="flex-1 text-body font-semibold text-primary">{title}</h3>
        {action}
      </header>
      {children}
    </section>
  )
}

// The name in the sheet's title. A blank one is kept as "Untitled Project".
function NameField() {
  const name = useProjectStore((s) => s.name)
  return <TitleField value={name} label="Project name" onCommit={(n) => useProjectStore.getState().setName(n || 'Untitled Project')} />
}

/** A label and a length, the stock's and the job's numbers. The stock's size regenerates the
 *  toolpaths that depend on it (a 3D Profile takes seconds): it commits the number meant, not
 *  each keystroke on the way to it. */
function LengthRow({ label, valueMM, onChange, min = 0.1 }: { label: string; valueMM: number; onChange: (mm: number) => void; min?: number }) {
  const id = useId()
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="text-body text-secondary w-24 flex-shrink-0">{label}</label>
      <LengthField id={id} valueMM={valueMM} onChangeMM={onChange} minMM={min} title={NUMERIC_HINT} live={false} className={fieldCls} />
    </div>
  )
}

// ── STOCK ────────────────────────────────────────────────────────────────────────────────

/** The axis letters are the MACHINE's, as the canvas origin draws them: with +X up the
 *  drawing, the stock's width runs along Y. Each letter keeps its colour (X red, Y green). */
function StockCard() {
  const { widthMM, heightMM, thicknessMM, machineXDir, setWidth, setHeight, setThickness } = useWorkpieceStore(useShallow((s) => ({
    widthMM: s.widthMM, heightMM: s.heightMM, thicknessMM: s.thicknessMM, machineXDir: s.machineXDir,
    setWidth: s.setWidth, setHeight: s.setHeight, setThickness: s.setThickness,
  })))
  const rotary = useWorkpieceStore((s) => s.rotary)
  const axes = drawingAxes(machineXDir)
  return (
    <div className="flex flex-col gap-3">
      <StockKind />
      {rotary ? <RotaryFields r={rotary} /> : (
        <div className="flex items-center gap-4">
          <StockPicture />
          <div className="flex-1 min-w-0 flex flex-col gap-2">
            <LengthRow label={`Width (${axes.across})`} valueMM={widthMM} onChange={setWidth} />
            <LengthRow label={`Height (${axes.up})`} valueMM={heightMM} onChange={setHeight} />
            <LengthRow label="Thickness (Z)" valueMM={thicknessMM} onChange={setThickness} />
          </div>
        </div>
      )}
      {rotary ? <FitBar r={rotary} /> : <FitBoard />}
    </div>
  )
}

/** The stock made as big as what is on it, with room round it: a margin, the button and what it would do. */
function FitRow({ marginMM, onMargin, ready, blocker, onFit, title, note }: {
  marginMM: number; onMargin: (mm: number) => void; ready: boolean; blocker: string | null; onFit: () => boolean; title: string; note: string
}) {
  const fit = () => {
    if (!onFit()) return
    const s = useWorkpieceStore.getState()
    fitViewTo({ minX: 0, minY: 0, maxX: s.widthMM, maxY: s.heightMM })
  }
  return (
    <div className="border-t border-subtle pt-3 flex flex-col gap-2" {...helpAttr('fit-stock')}>
      <div className="flex items-center gap-3">
        <LengthRow label="Margin" valueMM={marginMM} onChange={onMargin} min={0} />
        <button type="button" onClick={fit} disabled={!ready || !!blocker} title={title}
          className="flex-shrink-0 h-8 px-3 flex items-center gap-1.5 rounded-md border border-strong bg-raised text-body text-primary hover:bg-hover disabled:opacity-50 disabled:hover:bg-raised">
          <Shrink size={14} className="text-icon" />Fit to parts
        </button>
      </div>
      <p className={cx('text-label', blocker ? 'text-warn' : 'text-tertiary')}>{blocker ?? note}</p>
    </div>
  )
}

function FitBoard() {
  const paths = usePathsStore((s) => s.paths)
  const operations = useToolpathStore((s) => s.operations)
  const constraints = useConstraintsStore((s) => s.constraints)
  const marginMM = useUIStore((s) => s.stockMarginMM)
  const { widthMM, heightMM, doubleSided, tiling, units } = useWorkpieceStore(useShallow((s) => ({
    widthMM: s.widthMM, heightMM: s.heightMM, doubleSided: s.doubleSided, tiling: s.tiling, units: s.units,
  })))
  const fit = useMemo(() => stockFit(paths, marginMM, units), [paths, marginMM, units])
  const fits = !!fit && fit.widthMM === widthMM && fit.heightMM === heightMM && Math.abs(fit.dx) < 1e-3 && Math.abs(fit.dy) < 1e-3
  return (
    <FitRow marginMM={marginMM} onMargin={(mm) => useUIStore.setState({ stockMarginMM: mm })}
      ready={!!fit && !fits} blocker={fit && fitBlocker({ doubleSided, tiling }, constraints, operations)} onFit={() => fitStockToParts(marginMM)}
      title="Make the stock just big enough for everything on the canvas, with at least this margin all round, rounded up to the next 10 mm or half inch"
      note={!fit ? 'Draw or import something, and the stock can be fitted round it.'
        : fits ? 'The stock fits the parts with this margin.'
        : `Makes the stock ${fmtLen(fit.widthMM, units)} × ${fmtLen(fit.heightMM, units)} and moves everything onto it. Leave room for the cutter to go round the outside.`} />
  )
}

function FitBar({ r }: { r: RotaryStock }) {
  const paths = usePathsStore((s) => s.paths)
  const operations = useToolpathStore((s) => s.operations)
  const constraints = useConstraintsStore((s) => s.constraints)
  const marginMM = useUIStore((s) => s.barMarginMM)
  const units = useWorkpieceStore((s) => s.units)
  const fit = useMemo(() => barFit(paths, r, marginMM, units), [paths, r, marginMM, units])
  const fits = !!fit && fit.lengthMM === r.lengthMM && fit.sizeMM === r.sizeMM && Math.abs(fit.shiftMM) < 1e-3
  const round = r.shape === 'round'
  return (
    <FitRow marginMM={marginMM} onMargin={(mm) => useUIStore.setState({ barMarginMM: mm })}
      ready={!!fit && !fits} blocker={fit && fitBlocker({ doubleSided: null, tiling: null }, constraints, operations)} onFit={() => fitBarToModels(marginMM)}
      title="Make the bar just long and thick enough for the models on it, with at least this much wood outside them, rounded up to the next 10 mm or half inch"
      note={!fit ? 'Import a model, and the bar can be fitted round it.'
        : fits ? 'The bar fits the models with this margin.'
        : `Makes the bar ${fmtLen(fit.lengthMM, units)} long, ${fmtLen(round ? fit.sizeMM / 2 : fit.sizeMM, units)} ${round ? 'in radius' : 'a side'}${Math.abs(fit.shiftMM) < 1e-3 ? '' : ', and moves the models along it'}. The held ends are added, with room for the stems and the cutter.`} />
  )
}

/** Flat board or a bar on the rotary axis. The toolpaths and layouts for a board mean nothing on
 *  a bar, so while the project has any the switch stays where it is and says what is in the way. */
function StockKind() {
  const { rotary, doubleSided, tiling, bridges } = useWorkpieceStore(useShallow((s) => ({
    rotary: s.rotary, doubleSided: s.doubleSided, tiling: s.tiling, bridges: s.bridges,
  })))
  const ops = useToolpathStore((s) => s.operations.length)
  const tabs = useTabStore((s) => s.tabs.length)
  const inTheWay = rotary ? [ops > 0 && `the rotary toolpath${ops !== 1 ? 's' : ''}`].filter((s): s is string => !!s) : [
    ops > 0 && `${ops} toolpath${ops !== 1 ? 's' : ''}`, tabs > 0 && 'tabs', bridges && 'holding strips',
    doubleSided && 'the double-sided setup', tiling && 'the tiling',
  ].filter((s): s is string => !!s)
  // Said quietly until the switch is tried: every project with a toolpath would open on a warning.
  const [refused, setRefused] = useState(false)
  const blocked = inTheWay.length > 0
  useEffect(() => { if (!blocked) setRefused(false) }, [blocked])
  const pick = (kind: 'flat' | 'rotary') => {
    const s = useWorkpieceStore.getState()
    if ((kind === 'rotary') === !!s.rotary) return
    if (inTheWay.length > 0) { setRefused(true); return }
    if (kind === 'flat') { s.setRotary(null); return }
    s.setRotary({
      ...(s.lastRotary ?? DEFAULT_ROTARY),
      flat: { widthMM: s.widthMM, heightMM: s.heightMM, thicknessMM: s.thicknessMM, origin: s.origin, zOrigin: s.zOrigin },
    })
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className={blocked ? 'opacity-60' : undefined}>
        <Segmented value={rotary ? 'rotary' : 'flat'} onChange={pick}
          options={[
            { value: 'flat', label: 'Flat board' },
            { value: 'rotary', label: 'Rotary', title: 'A round or square bar, turned by the A axis' },
          ]} />
      </div>
      {blocked && (refused ? (
        <p role="alert" className="flex items-start gap-2 px-2.5 py-2 rounded-md bg-tint-warn-bg text-tint-warn-fg text-body">
          <AlertTriangle size={15} className="flex-shrink-0 mt-0.5" />
          <span>
            <b className="font-semibold">Can't switch to {rotary ? 'a flat board' : 'rotary stock'} yet.</b> What this project has was made for {rotary ? 'the bar' : 'a flat board'}.
            First remove {inTheWay.join(', ')}. Your shapes can stay.
          </span>
        </p>
      ) : (
        <p className="text-label text-tertiary">To use {rotary ? 'a flat board' : 'rotary stock'}, first remove {inTheWay.join(', ')}. Your shapes can stay.</p>
      ))}
    </div>
  )
}

const setBar = (changes: Partial<RotaryStock>) => {
  const s = useWorkpieceStore.getState()
  if (s.rotary) s.setRotary(fitMargins({ ...s.rotary, ...changes }))
}

function RotaryFields({ r }: { r: RotaryStock }) {
  const round = r.shape === 'round'
  return (
    <div className="flex items-center gap-4">
      <BarPicture r={r} />
      <div className="flex-1 min-w-0 flex flex-col gap-2">
        <ChoiceRow label="Shape">
          <Segmented size="sm" value={r.shape} onChange={(shape) => setBar({ shape })}
            options={[{ value: 'round', label: 'Round' }, { value: 'square', label: 'Square' }]} />
        </ChoiceRow>
        <ChoiceRow label="Lies along">
          <Segmented size="sm" value={r.axis} onChange={(axis) => setBar({ axis })}
            title="The machine axis the rotary's centreline lies along"
            options={[{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }]} />
        </ChoiceRow>
        <LengthRow label="Length" valueMM={r.lengthMM} onChange={(lengthMM) => setBar({ lengthMM })} />
        {round
          ? <LengthRow label="Radius" valueMM={r.sizeMM / 2} onChange={(mm) => setBar({ sizeMM: mm * 2 })} />
          : <LengthRow label="Side" valueMM={r.sizeMM} onChange={(sizeMM) => setBar({ sizeMM })} />}
        <LengthRow label="Chuck end" valueMM={r.chuckMM} onChange={(chuckMM) => setBar({ chuckMM })} min={0} />
        <ChoiceRow label="Tailstock">
          <Switch checked={r.tailstock} onChange={(tailstock) => setBar({ tailstock })} label="Tailstock" />
          <span className="text-body text-primary">{r.tailstock ? 'On' : 'Off'}</span>
        </ChoiceRow>
        {r.tailstock && <LengthRow label="Tail end" valueMM={r.tailMM} onChange={(tailMM) => setBar({ tailMM })} min={0} />}
        <p className="text-label text-tertiary">{r.tailstock
          ? 'The two ends are held and not cut. They are part of the length.'
          : 'Only the chuck holds the bar, so keep it short. The top of the last piece is carved whole.'}</p>
      </div>
    </div>
  )
}

function ChoiceRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-body text-secondary w-24 flex-shrink-0">{label}</span>
      {children}
    </div>
  )
}

/** The bar in its chuck: from the end, to its shape, and from the side, to its proportions, with the
 *  work zero and its axes on both, where Origin puts it. */
function BarPicture({ r }: { r: RotaryStock }) {
  const machineXDir = useWorkpieceStore((s) => s.machineXDir)
  const material = useWorkpieceStore((s) => s.material)
  useMaterialLibrary()
  const color = materialColors(material).light
  const len = 116
  const d = Math.min(44, Math.max(12, len * r.sizeMM / r.lengthMM))
  const x0 = 26, cy = 104, held = `color-mix(in srgb, ${color} 55%, black)`
  const mm = (v: number) => v / r.lengthMM * len
  const along = r.axis === 'x' ? 'X' : 'Y', surface = r.zZero === 'surface'
  const endY = 44, endR = 20
  const zx = x0 + mm(rotaryZeroMM(r)), zy = surface ? cy - d / 2 : cy
  const way = rotaryFrame(r, machineXDir).aSign
  // On the wood the letters need an edge to be read by.
  const letter = surface ? undefined : { paintOrder: 'stroke', stroke: '#111827', strokeWidth: 1.5 }
  const zUp = (x: number, y: number) => (
    <g className={AXIS_INK.Z}>
      <path d={`M${x} ${y}v-13`} strokeWidth={1.75} />
      <path d={`M${x} ${y - 19}l-3.5 7h7z`} className="stroke-none" />
      <text x={x - way * 8} y={y - 11} textAnchor="middle" style={letter} className="stroke-none text-[10px] font-semibold">Z</text>
    </g>
  )
  const zero = (x: number, y: number) => <circle data-zero={r.zZero} cx={x} cy={y} r={2.75} fill="#fff" stroke="#111827" strokeWidth={1} />
  return (
    <svg viewBox="0 0 168 140" className="w-[168px] h-[140px] flex-shrink-0" aria-hidden>
      {r.shape === 'round'
        ? <circle cx={84} cy={endY} r={endR} style={{ fill: color }} className="stroke-strong" />
        : <rect x={84 - endR} y={endY - endR} width={2 * endR} height={2 * endR} style={{ fill: color }} className="stroke-strong" />}
      <path d={`M84 ${endY - 6}v12M78 ${endY}h12`} className={AXIS_INK[along]} strokeWidth={1.5} />
      {zUp(84, surface ? endY - endR : endY)}
      {zero(84, surface ? endY - endR : endY)}
      <rect x={8} y={cy - 32} width={18} height={64} rx={3} className="fill-icon" />
      <rect x={x0} y={cy - d / 2} width={len} height={d} style={{ fill: color }} className="stroke-strong" />
      <rect x={x0} y={cy - d / 2} width={mm(r.chuckMM)} height={d} style={{ fill: held }} />
      <rect x={x0 + len - mm(heldTailMM(r))} y={cy - d / 2} width={mm(heldTailMM(r))} height={d} style={{ fill: held }} />
      {r.tailstock && <path d={`M${x0 + len} ${cy}l14 -7v14z`} className="fill-icon" />}
      <line x1={2} y1={cy} x2={166} y2={cy} className={AXIS_INK[along]} strokeWidth={1.5} strokeDasharray="9 3 2 3" />
      <g className={AXIS_INK[along]}>
        <path d={`M${zx} ${zy}h${way * 14}`} strokeWidth={2} />
        <path d={`M${zx + way * 20} ${zy}l${-way * 7} -3.5v7z`} className="stroke-none" />
        <text x={zx + way * 15} y={zy - 6} textAnchor="middle" style={letter} className="stroke-none text-[10px] font-semibold">{along}</text>
      </g>
      {zUp(zx, zy)}
      {zero(zx, zy)}
    </svg>
  )
}

// Whole class names, as Tailwind finds them in the source: an axis's line and its letter.
const AXIS_INK = { X: 'stroke-axis-x fill-axis-x', Y: 'stroke-axis-y fill-axis-y', Z: 'stroke-axis-z fill-axis-z' } as const
const AXIS_FILL = { X: 'fill-axis-x', Y: 'fill-axis-y', Z: 'fill-axis-z' } as const

/** The stock as a block in isometric view, in its material's colour, with the axis along
 *  each edge. Its proportions follow the stock; a thin sheet is drawn thicker than it is,
 *  or it would be a line. */
function StockPicture() {
  const { w, h, t, material, machineXDir } = useWorkpieceStore(useShallow((s) => ({
    w: s.widthMM, h: s.heightMM, t: s.thicknessMM, material: s.material, machineXDir: s.machineXDir,
  })))
  useMaterialLibrary()
  const color = materialColors(material).light
  const uid = useId().replace(/:/g, '')
  const big = Math.max(w, h, 1)
  const W = Math.max(0.3, w / big), H = Math.max(0.3, h / big)
  const T = Math.min(0.32, Math.max(0.1, (t / big) * 4))
  // x along the width runs down to the right, y along the height up to the right.
  const C = 54, S = 31
  const p = (x: number, y: number, z: number) => `${((x + y) * C).toFixed(1)},${((x - y) * S - z * C).toFixed(1)}`
  const poly = (pts: [number, number, number][]) => pts.map((q) => p(...q)).join(' ')
  const axes = drawingAxes(machineXDir)
  const o = 0.16 // how far the axes stand off the block
  const arrow = (from: [number, number, number], to: [number, number, number], letter: 'X' | 'Y' | 'Z', anchor: 'start' | 'end' | 'middle', dx: number, dy: number) => {
    const [x2, y2] = p(...to).split(',').map(Number)
    return (
      <g className={AXIS_INK[letter]}>
        <polyline points={`${p(...from)} ${p(...to)}`} fill="none" strokeWidth={1.5} markerEnd={`url(#${uid}-${letter})`} />
        <text x={x2 + dx} y={y2 + dy} textAnchor={anchor} className="stroke-none text-[12px] font-semibold">{letter}</text>
      </g>
    )
  }
  return (
    <svg viewBox="-10 -56 140 116" className="w-[168px] h-[140px] flex-shrink-0 overflow-visible" aria-hidden>
      <defs>
        {(['X', 'Y', 'Z'] as const).map((l) => (
          <marker key={l} id={`${uid}-${l}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L8,4 L0,8 z" className={AXIS_FILL[l]} />
          </marker>
        ))}
      </defs>
      <g transform={`translate(${(1 - (W + H) / 2) * C * 0.9}, 0)`}>
        <polygon points={poly([[0, 0, 0], [W, 0, 0], [W, 0, T], [0, 0, T]])} style={{ fill: `color-mix(in srgb, ${color} 72%, black)` }} className="stroke-strong" strokeWidth={1} strokeLinejoin="round" />
        <polygon points={poly([[W, 0, 0], [W, H, 0], [W, H, T], [W, 0, T]])} style={{ fill: `color-mix(in srgb, ${color} 55%, black)` }} className="stroke-strong" strokeWidth={1} strokeLinejoin="round" />
        <polygon points={poly([[0, 0, T], [W, 0, T], [W, H, T], [0, H, T]])} style={{ fill: color }} className="stroke-strong" strokeWidth={1} strokeLinejoin="round" />
        {arrow([0, -o, 0], [W, -o, 0], axes.across, 'end', -6, 16)}
        {arrow([W + o, 0, 0], [W + o, H, 0], axes.up, 'start', 6, 12)}
        {arrow([W + o * 0.7, H + o * 0.7, 0], [W + o * 0.7, H + o * 0.7, T + 0.18], 'Z', 'start', 6, 4)}
      </g>
    </svg>
  )
}

// ── ORIGIN ───────────────────────────────────────────────────────────────────────────────

const ORIGINS: OriginPosition[] = ['top-left', 'top-center', 'top-right', 'mid-left', 'center', 'mid-right', 'bottom-left', 'bottom-center', 'bottom-right']

/** Where +X and +Y point on the drawing, as screen steps (y down), for each machine X. */
const PLUS: Record<MachineXDir, { X: [number, number]; Y: [number, number] }> = {
  right: { X: [1, 0], Y: [0, -1] }, up: { X: [0, -1], Y: [-1, 0] },
  left: { X: [-1, 0], Y: [0, 1] }, down: { X: [0, 1], Y: [1, 0] },
}

/** On a bar the work zero is always on the centreline: what is left to choose is where along
 *  it, and what Z counts from. */
function RotaryOrigin({ r }: { r: RotaryStock }) {
  const machineXDir = useWorkpieceStore((s) => s.machineXDir)
  const units = useWorkpieceStore((s) => s.units)
  const along = r.axis.toUpperCase(), cross = r.axis === 'x' ? 'Y' : 'X'
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <span className="text-label text-secondary">{along}0 · along the bar</span>
        <Segmented size="sm" className="self-start" value={r.zeroAt} onChange={(zeroAt) => setBar({ zeroAt })}
          options={[{ value: 'chuck', label: 'Chuck end' }, { value: 'middle', label: 'Middle' }, { value: 'tail', label: 'Tail end' }]} />
        {(r.zeroAt === 'chuck' || (r.zeroAt === 'tail' && r.tailstock)) && (
          <div className="flex flex-col gap-1">
            <LengthRow label="In from it" valueMM={r.zeroInMM} onChange={(zeroInMM) => setBar({ zeroInMM })} min={0} />
            <span className="text-label text-tertiary">
              {along}0 is {fmtLen(r.zeroAt === 'chuck' ? rotaryZeroMM(r) : r.lengthMM - rotaryZeroMM(r), units)} from the end of the bar, past the held part.
              The program ends by going back to it, so keep it clear of the {r.zeroAt === 'chuck' ? 'chuck' : 'tailstock'}.
            </span>
          </div>
        )}
        <span className="text-label text-tertiary">{cross}0 is the centreline. The chuck is at the {rotaryRunsAcross(r.axis, machineXDir) ? 'left' : 'bottom'} of the drawing.</span>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-label text-secondary">Z0 · from the side</span>
        <Segmented size="sm" className="self-start" value={r.zZero} onChange={(zZero) => setBar({ zZero })}
          options={[{ value: 'centre', label: 'Centreline' }, { value: 'surface', label: 'Stock surface' }]} />
        <span className="text-label text-tertiary">{r.zZero === 'centre'
          ? 'Set once for the rotary: it stays right for a bar of any size.'
          : r.shape === 'square' ? 'The middle of a flat face, turned to the top.' : 'The top of the bar. Set it again for a bar of another size.'}</span>
      </div>
    </div>
  )
}

function OriginCard() {
  const rotary = useWorkpieceStore((s) => s.rotary)
  return rotary ? <RotaryOrigin r={rotary} /> : <BoardOrigin />
}

function BoardOrigin() {
  const { zOrigin, setZOrigin } = useWorkpieceStore(useShallow((s) => ({ zOrigin: s.zOrigin, setZOrigin: s.setZOrigin })))
  return (
    <div className="grid grid-cols-2 gap-4">
      <div className="flex flex-col gap-2 min-w-0">
        <span className="text-label text-secondary">X0 Y0 · from above</span>
        <OriginPicker />
      </div>
      <div className="flex flex-col gap-2 min-w-0">
        <span className="text-label text-secondary">Z0 · from the side</span>
        <ZeroPicture />
        <Segmented size="sm" value={zOrigin} onChange={setZOrigin} title="Z0: the height the G-code counts from"
          className="self-start"
          options={[{ value: 'top', label: 'Top of stock' }, { value: 'bottom', label: 'Bottom of stock' }]} />
      </div>
    </div>
  )
}

/** The stock from above, in its proportions, with a button on each of the nine points the
 *  origin can be; the chosen one carries the machine's +X and +Y arrows. */
function OriginPicker() {
  const { w, h, origin, setOrigin, machineXDir, material } = useWorkpieceStore(useShallow((s) => ({
    w: s.widthMM, h: s.heightMM, origin: s.origin, setOrigin: s.setOrigin, machineXDir: s.machineXDir, material: s.material,
  })))
  useMaterialLibrary()
  const color = materialColors(material).light
  // Fits 150 × 96, keeping the stock's shape within reason.
  const ratio = Math.min(2.4, Math.max(0.6, w / Math.max(h, 1)))
  const bw = ratio >= 150 / 96 ? 150 : 96 * ratio, bh = bw / ratio
  const pos = (o: OriginPosition): [number, number] => {
    const [v, hz] = o === 'center' ? ['mid', 'center'] : o.split('-')
    return [hz === 'left' ? 0 : hz === 'right' ? bw : bw / 2, v === 'top' ? 0 : v === 'bottom' ? bh : bh / 2]
  }
  const axes = PLUS[machineXDir]
  const [ox, oy] = pos(origin)
  const uid = useId().replace(/:/g, '')
  return (
    <div className="flex flex-col items-center gap-2 py-2">
      <div role="radiogroup" aria-label="X0 Y0" className="relative" style={{ width: bw, height: bh, margin: '14px 22px' }}>
        <div className="absolute inset-0 rounded-[3px] border border-strong" style={{ background: `color-mix(in srgb, ${color} 45%, transparent)` }} />
        <svg className="absolute overflow-visible pointer-events-none" style={{ left: ox, top: oy }} width="1" height="1" aria-hidden>
          <defs>
            {(['X', 'Y'] as const).map((l) => (
              <marker key={l} id={`${uid}-${l}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M0,0 L8,4 L0,8 z" className={AXIS_FILL[l]} />
              </marker>
            ))}
          </defs>
          {(['X', 'Y'] as const).map((l) => {
            const [dx, dy] = axes[l]
            // The letter beside the arrow's tip, on the side away from the stock's middle, so
            // it never sits on one of the points.
            let [px, py] = [dy, -dx]
            if ((ox + px - bw / 2) * px + (oy + py - bh / 2) * py < 0) { px = -px; py = -py }
            return (
              <g key={l} className={AXIS_INK[l]}>
                <line x1={0} y1={0} x2={dx * 26} y2={dy * 26} strokeWidth={1.75} markerEnd={`url(#${uid}-${l})`} />
                <text x={dx * 20 + px * 10} y={dy * 20 + py * 10 + 4} textAnchor="middle" className="stroke-none text-[11px] font-semibold">{l}</text>
              </g>
            )
          })}
        </svg>
        {ORIGINS.map((o) => {
          const [x, y] = pos(o)
          const on = o === origin
          return (
            <button key={o} type="button" role="radio" aria-checked={on} aria-label={ORIGIN_NAME[o]} title={ORIGIN_NAME[o]}
              onClick={() => setOrigin(o)}
              className="absolute w-6 h-6 -translate-x-1/2 -translate-y-1/2 rounded-full flex items-center justify-center group"
              style={{ left: x, top: y }}>
              <span className={cx('rounded-full transition-all',
                on ? 'w-3.5 h-3.5 bg-tint-select-fg ring-2 ring-panel' : 'w-2 h-2 bg-icon/70 group-hover:w-3 group-hover:h-3 group-hover:bg-primary')} />
            </button>
          )
        })}
      </div>
      <span className="text-body text-primary">{ORIGIN_NAME[origin]}</span>
    </div>
  )
}

/** The stock from the side on the machine's bed, with Z0 marked where it is. */
function ZeroPicture() {
  const { zOrigin, t, units, material } = useWorkpieceStore(useShallow((s) => ({ zOrigin: s.zOrigin, t: s.thicknessMM, units: s.units, material: s.material })))
  useMaterialLibrary()
  const color = materialColors(material).light
  const top = 30, bottom = 62
  const zY = zOrigin === 'top' ? top : bottom
  const tText = `${Number((units === 'in' ? t / 25.4 : t).toFixed(units === 'in' ? 3 : 2))} ${units === 'in' ? 'in' : 'mm'}`
  return (
    <div className="flex flex-col gap-1">
      <svg viewBox="0 0 200 84" className="w-full h-[96px]" aria-hidden>
        <rect x={6} y={bottom} width={188} height={10} className="fill-hover" />
        <rect x={30} y={top} width={130} height={bottom - top} rx={2} style={{ fill: `color-mix(in srgb, ${color} 72%, black)` }} className="stroke-strong" strokeWidth={1} />
        <line x1={18} y1={zY} x2={176} y2={zY} className="stroke-axis-z" strokeWidth={2} strokeDasharray="5 3" />
        <text x={180} y={zY + 4} className="fill-axis-z text-[12px] font-semibold">Z0</text>
        <text x={95} y={bottom + 20} textAnchor="middle" className="fill-tertiary text-[10px]">machine bed</text>
      </svg>
      <span className="text-label text-tertiary">
        {zOrigin === 'top' ? 'Cuts go below zero: a cut through is −' + tText + '.' : 'The top of the stock is at +' + tText + '.'}
      </span>
    </div>
  )
}

// ── MATERIAL ─────────────────────────────────────────────────────────────────────────────

const KIND_LABELS = { wood: 'Wood', plastic: 'Plastic', metal: 'Metal' } as const

/** Every material in the library as a tile, by kind, softest first: its colour, its name
 *  and the cutting resistance Auto Feeds works from. The list does not set the card's height: the Job
 *  card beside it does, and a long library scrolls inside, the chosen one brought into view. */
function MaterialPicker() {
  const lib = useMaterialLibrary()
  const material = useWorkpieceStore((s) => s.material)
  const setMaterial = useWorkpieceStore((s) => s.setMaterial)
  const groups = useMemo(() => materialGroups(lib).filter((g) => g.materials.length > 0), [lib])
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [])
  return (
    <div className="relative flex-1 min-h-[220px]">
    <div ref={list} role="radiogroup" aria-label="Material" className="absolute inset-0 overflow-y-auto pr-1 flex flex-col gap-3">
      {groups.map((g) => (
        <div key={g.kind} className="flex flex-col gap-1.5">
          <span className="text-section uppercase text-tertiary">{KIND_LABELS[g.kind]}</span>
          <div className="grid grid-cols-3 gap-1.5">
            {g.materials.map((m) => <MaterialTile key={m} m={m} on={m === material} onPick={() => setMaterial(m)} />)}
          </div>
        </div>
      ))}
    </div>
    </div>
  )
}

function MaterialTile({ m, on, onPick }: { m: Material; on: boolean; onPick: () => void }) {
  const info = materialInfo(m)
  const c = materialColors(m).light
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onPick}
      title={`${info.label}: cutting resistance ${info.hardness.toFixed(1)}, used for Auto Feeds & Speeds`}
      className={cx('flex items-center gap-2 h-11 px-2 rounded-md border text-left min-w-0 transition-colors',
        on ? 'border-tint-select-fg bg-tint-select-bg' : 'border-subtle bg-panel hover:bg-hover')}>
      <span className="w-6 h-6 rounded flex-shrink-0 border border-black/20"
        style={{ background: swatchFill(c) }} />
      <span className="flex flex-col min-w-0">
        <span className={cx('text-label truncate', on ? 'text-primary font-semibold' : 'text-primary')}>{info.label}</span>
        <span className="text-[11px] leading-tight text-tertiary">resistance {info.hardness.toFixed(1)}</span>
      </span>
    </button>
  )
}

// ── JOB ──────────────────────────────────────────────────────────────────────────────────

const AUTO_FEED_HELP =
  "When on, cutting feed and step-down are computed from material, tool and rigidity. " +
  "If the machine can't feed fast enough for the target chip load, the spindle speed is " +
  "lowered instead (a warning is added to the G-code — set it by hand if your machine has " +
  "no spindle control). When off, the tool's own feeds and your step-down are used."

/** How this project is cut: the height it travels at, whether the feeds are worked out for
 *  it, how its parts are held and how it is laid out on the machine. Each of the last opens
 *  its own form, which puts the sheet away. */
function JobCard() {
  const { safeHeightMM, autoFeedEnabled, doubleSided, tiling, bridges, setSafeHeight, setAutoFeedEnabled } = useWorkpieceStore(useShallow((s) => ({
    safeHeightMM: s.safeHeightMM, autoFeedEnabled: s.autoFeedEnabled, doubleSided: s.doubleSided, tiling: s.tiling, bridges: s.bridges,
    setSafeHeight: s.setSafeHeight, setAutoFeedEnabled: s.setAutoFeedEnabled,
  })))
  const tabs = useTabStore((s) => s.tabs)
  const tabbed = new Set(tabs.map((t) => t.pathId)).size
  const rotary = useWorkpieceStore((s) => !!s.rotary)
  const strips = bridges?.lines.length ?? 0
  const parts = useHeldParts()
  const loose = parts.filter((p) => p.heldBy === 'none')
  // Tabs that a neighbour cuts away: more tabs go the same way, strips do not (tools/sweptTabs).
  const swept = loose.some((p) => p.swept > 0)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <LengthRow label="Safe height" valueMM={safeHeightMM} onChange={setSafeHeight} />
        <p className="text-label text-tertiary pl-[104px]">How high above the stock the cutter travels between cuts.</p>
      </div>
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <span className="text-body text-secondary w-24 flex-shrink-0">Auto Feeds</span>
          <Switch checked={autoFeedEnabled} onChange={setAutoFeedEnabled} label="Auto Feeds & Speeds" />
          <span className="text-body text-primary">{autoFeedEnabled ? 'On' : 'Off'}</span>
          <InfoPopover text={AUTO_FEED_HELP} />
        </div>
        <p className="text-label text-tertiary pl-[104px]">
          {autoFeedEnabled
            ? 'Feeds, speeds and step-downs are worked out from the material, the tool and your machine profile.'
            : "Every operation cuts with its tool's own feeds and the step-down you type."}
        </p>
      </div>
      {rotary ? (
        <p className="border-t border-subtle pt-3 text-label text-tertiary">Tabs, holding strips, double-sided and tiling are for a flat board. A bar is held by its ends.</p>
      ) : <>
      <div className="border-t border-subtle pt-3 flex flex-col gap-0.5">
        <span className="text-section uppercase text-tertiary mb-1">Hold-down</span>
        <JobRow label="Tabs" value={tabbed > 0 ? `${tabs.length} on ${tabbed} part${tabbed !== 1 ? 's' : ''}` : 'None'}
          action={tabbed > 0 ? 'Edit…' : 'Add…'} onAction={() => openHoldDown('tabs')} />
        <JobRow label="Holding strips" value={strips > 0 ? `${strips}` : 'None'}
          action={strips > 0 ? 'Edit…' : 'Add…'} onAction={() => openHoldDown('bridges')} />
        {/* Every part a cut sets free, in one line: the one that comes loose is what matters,
            and its button puts tabs on exactly those — or strips between all the parts, where
            a neighbour's cut goes through the tabs. */}
        <JobRow label="Parts cut free"
          value={parts.length === 0 ? 'None yet'
            : loose.length > 0 ? <span className="inline-flex items-center gap-1.5 text-warn"><span className="w-1.5 h-1.5 rounded-full bg-warn" />{loose.length} of {parts.length} not held</span>
              : <span className="inline-flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-ok" />all {parts.length} held</span>}
          action={loose.length > 0 ? (swept ? 'Add strips…' : 'Add tabs…') : undefined}
          onAction={() => (swept ? openHoldDown('bridges', parts.map((p) => p.path.id)) : openHoldDown('tabs', loose.map((p) => p.path.id)))}
          title={loose.length > 0 ? `Not held: ${loose.map((p) => p.path.name).join(', ')}. ${swept ? 'The cut of the part beside it goes through its tabs. ' : ''}The cutter throws a loose part on its last pass.` : undefined} />
      </div>
      <div className="border-t border-subtle pt-3 flex flex-col gap-0.5">
        <span className="text-section uppercase text-tertiary mb-1">Layout</span>
        <JobRow label="Double-sided" value={doubleSided ? 'On' : 'Off'} action="Set up…" onAction={() => openForm('doublesided')} />
        <JobRow label="Tiling" value={tiling ? 'On' : 'Off'} action="Set up…" onAction={() => openForm('tiling')} />
      </div>
      </>}
    </div>
  )
}

function JobRow({ label, value, action, onAction, title }: {
  label: string; value: React.ReactNode; action?: string; onAction: () => void; title?: string
}) {
  return (
    <div className="flex items-center gap-2 h-8" title={title}>
      <span className="text-body text-secondary w-28 flex-shrink-0">{label}</span>
      <span className="flex-1 min-w-0 truncate text-body text-primary">{value}</span>
      {action && (
        <button type="button" onClick={onAction}
          className="h-7 px-2.5 rounded-md border border-default text-label text-secondary hover:text-primary hover:bg-hover flex-shrink-0">
          {action}
        </button>
      )}
    </div>
  )
}
