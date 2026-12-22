// THE PROJECT SETTINGS: a sheet over whatever step is on show, as the machine profile is —
// the name, then four cards in reach at once: the Stock and where its origin is, what it is
// made of and how the Job is cut. Each setting is shown as a picture of what it sets (the
// block with its axes, the origin on it, the zero on its side) beside the numbers. Opened from
// File › Project settings…, from the stock's label on the canvas (canvas/StockLabel), from the
// stock at the head of the tool list and from the command palette (design/openProjectSettings).
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useProjectStore } from '../store/projectStore'
import { useUIStore, openForm } from '../store/uiStore'
import { useWorkpieceStore, type OriginPosition, type Material } from '../store/workpieceStore'
import { materialGroups, materialInfo, materialColors, useMaterialLibrary } from '../store/materialStore'
import { useTabStore } from '../store/tabStore'
import { drawingAxes, type MachineXDir } from '../cam/machineFrame'
import { ElsewhereNote } from '../panels/WorkpiecePanel'
import { LengthField } from './LengthField'
import { NUMERIC_HINT } from './parseNumeric'
import InfoPopover from './InfoPopover'
import { openHoldDown } from '../design/openHoldDown'
import { useHeldParts } from '../design/HoldDown'
import { helpAttr, type HelpTopic } from '../help/helpTopics'
import { Sheet, Segmented, Switch, cx } from '../ui'

export function ProjectSheet() {
  const open = useUIStore((s) => s.sheet === 'project')
  const close = () => useUIStore.getState().closeSheet()
  return (
    // The name in the title: "Project: [its name]", edited where it stands.
    <Sheet open={open} onClose={close} width={980}
      title={<span className="flex items-center gap-3 mb-1.5">Project:<NameField /></span>}
      subtitle="Saved with the project: its name, the stock it is cut from and how it is cut.">
      <div className="flex-1 min-w-0 flex flex-col">
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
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
      <ElsewhereNote here="project" bar />
      </div>
    </Sheet>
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

// The name, in the sheet's title: kept on Enter or on leaving the field. Esc closes the
// sheet (Sheet catches it first) and leaves the name as it was.
function NameField() {
  const name = useProjectStore((s) => s.name)
  const setName = useProjectStore((s) => s.setName)
  const [draft, setDraft] = useState(name)
  const commit = () => { const n = draft.trim() || 'Untitled Project'; setDraft(n); if (n !== name) setName(n) }
  return (
    <input value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} aria-label="Project name"
      onKeyDown={(e) => { if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur() } }}
      className="w-[320px] h-8 px-2 rounded-md bg-raised border border-default text-title text-primary focus:outline-none focus:border-strong" />
  )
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
  const axes = drawingAxes(machineXDir)
  return (
    <div className="flex items-center gap-4">
      <StockPicture />
      <div className="flex-1 min-w-0 flex flex-col gap-2">
        <LengthRow label={`Width (${axes.across})`} valueMM={widthMM} onChange={setWidth} />
        <LengthRow label={`Height (${axes.up})`} valueMM={heightMM} onChange={setHeight} />
        <LengthRow label="Thickness (Z)" valueMM={thicknessMM} onChange={setThickness} />
      </div>
    </div>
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

const ORIGIN_NAME: Record<OriginPosition, string> = {
  'top-left': 'Top left', 'top-center': 'Top centre', 'top-right': 'Top right',
  'mid-left': 'Left middle', center: 'Centre', 'mid-right': 'Right middle',
  'bottom-left': 'Bottom left', 'bottom-center': 'Bottom centre', 'bottom-right': 'Bottom right',
}
const ORIGINS: OriginPosition[] = ['top-left', 'top-center', 'top-right', 'mid-left', 'center', 'mid-right', 'bottom-left', 'bottom-center', 'bottom-right']

/** Where +X and +Y point on the drawing, as screen steps (y down), for each machine X. */
const PLUS: Record<MachineXDir, { X: [number, number]; Y: [number, number] }> = {
  right: { X: [1, 0], Y: [0, -1] }, up: { X: [0, -1], Y: [-1, 0] },
  left: { X: [-1, 0], Y: [0, 1] }, down: { X: [0, 1], Y: [1, 0] },
}

function OriginCard() {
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
 *  and the hardness Auto Feeds works from. The list does not set the card's height: the Job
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
      title={`${info.label}: hardness ${info.hardness.toFixed(1)}, used for Auto Feeds & Speeds`}
      className={cx('flex items-center gap-2 h-11 px-2 rounded-md border text-left min-w-0 transition-colors',
        on ? 'border-tint-select-fg bg-tint-select-bg' : 'border-subtle bg-panel hover:bg-hover')}>
      <span className="w-6 h-6 rounded flex-shrink-0 border border-black/20"
        style={{ background: `linear-gradient(${c}, color-mix(in srgb, ${c} 78%, black))` }} />
      <span className="flex flex-col min-w-0">
        <span className={cx('text-label truncate', on ? 'text-primary font-semibold' : 'text-primary')}>{info.label}</span>
        <span className="text-[11px] leading-tight text-tertiary">hardness {info.hardness.toFixed(1)}</span>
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
  const strips = bridges?.lines.length ?? 0
  const parts = useHeldParts()
  const loose = parts.filter((p) => p.heldBy === 'none')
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
      <div className="border-t border-subtle pt-3 flex flex-col gap-0.5">
        <span className="text-section uppercase text-tertiary mb-1">Hold-down</span>
        <JobRow label="Tabs" value={tabbed > 0 ? `${tabs.length} on ${tabbed} part${tabbed !== 1 ? 's' : ''}` : 'None'}
          action={tabbed > 0 ? 'Edit…' : 'Add…'} onAction={() => openHoldDown('tabs')} />
        <JobRow label="Holding strips" value={strips > 0 ? `${strips}` : 'None'}
          action={strips > 0 ? 'Edit…' : 'Add…'} onAction={() => openHoldDown('bridges')} />
        {/* Every part a cut sets free, in one line: the one that comes loose is what matters,
            and its button puts tabs on exactly those. */}
        <JobRow label="Parts cut free"
          value={parts.length === 0 ? 'None yet'
            : loose.length > 0 ? <span className="inline-flex items-center gap-1.5 text-warn"><span className="w-1.5 h-1.5 rounded-full bg-warn" />{loose.length} of {parts.length} not held</span>
              : <span className="inline-flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-ok" />all {parts.length} held</span>}
          action={loose.length > 0 ? 'Add tabs…' : undefined}
          onAction={() => openHoldDown('tabs', loose.map((p) => p.path.id))}
          title={loose.length > 0 ? `Not held: ${loose.map((p) => p.path.name).join(', ')}. The cutter throws a loose part on its last pass.` : undefined} />
      </div>
      <div className="border-t border-subtle pt-3 flex flex-col gap-0.5">
        <span className="text-section uppercase text-tertiary mb-1">Layout</span>
        <JobRow label="Double-sided" value={doubleSided ? 'On' : 'Off'} action="Set up…" onAction={() => openForm('doublesided')} />
        <JobRow label="Tiling" value={tiling ? 'On' : 'Off'} action="Set up…" onAction={() => openForm('tiling')} />
      </div>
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
