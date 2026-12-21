import { useState, useId } from 'react'
import { SectionTitle, useOpenSection, ValueList, type SectionValue } from './sections'
import { useShallow } from 'zustand/react/shallow'
import { ICON } from '../theme'
import { Import, RotateCcw, Share } from 'lucide-react'
import { RestoreMachineButton } from '../components/RestoreButtons'
import InfoPopover from '../components/InfoPopover'
import {
  useWorkpieceStore,
  type OriginPosition,
  type Units,
  type Material,
  type MaterialKind,
  fromMM,
  toMM,
  feedFromMM,
  feedToMM,
  feedStep,
  feedUnit,
  type FeedTime,
  rapidRateMmMin,
  fmtLen,
  fmtFeed,
} from '../store/workpieceStore'
import { BUILTIN_SPINDLES, SPINDLE_INFO, isBuiltinSpindle, spindleDialTable, spindleHasDial, spindleInfo, type SpindleType } from '../store/spindle'
import { useSpindleStore } from '../store/spindleStore'
import { NumericInput } from '../components/NumericInput'
import { LengthField } from '../components/LengthField'
import { NUMERIC_HINT } from '../components/parseNumeric'
import { rigidityInfo } from '../rigidity'
import { exportSettings, pickSettingsFile } from '../io/settingsFile'
import type { SettingsFile } from '../io/settingsMerge'
import { fromMachine, nextMachineXDir, drawingAxes, type MachineXDir } from '../cam/machineFrame'
import { usePathsStore } from '../store/pathsStore'
import { useUIStore, openForm } from '../store/uiStore'
import { useMachineStore } from '../machine/machineStore'
import { AXIS_COLORS } from '../colors'
import { mapRotationFor } from '../machine/mapRotation'
import ImportSettingsDialog from '../components/ImportSettingsDialog'
import { materialGroups, materialInfo, useMaterialLibrary } from '../store/materialStore'
import { useTabStore } from '../store/tabStore'
import { openHoldDown } from '../design/openHoldDown'
import { HoldStatusList } from '../design/HoldDown'
import { openJob } from '../design/openJob'

function DimInput({
  label,
  valueMM,
  units,
  onChange,
  min = 0.1,
}: {
  label: string
  valueMM: number
  units: Units
  onChange: (mm: number) => void
  min?: number
}) {
  const rowId = useId()

  return (
    <div className="flex items-center gap-2 mb-1.5">
      <label htmlFor={rowId} className="text-tertiary text-body w-24 shrink-0">{label}</label>
      <LengthField
        id={rowId}
        valueMM={valueMM}
        units={units}
        onChangeMM={onChange}
        minMM={min}
        title={NUMERIC_HINT}
        // The stock's size regenerates the toolpaths that depend on it (a 3D Profile takes
        // seconds): commit the number the user meant, not each keystroke on the way to it.
        live={false}
        className="w-full bg-raised border border-strong rounded px-2 py-1 text-body text-primary focus:border-tint-select-fg focus:outline-none font-mono"
      />
    </div>
  )
}

// A machine-motion number: stored in mm (mm/s², mm/min, mm), shown in the display units.
// A FEED passes `feedTime` and is then shown per minute or per second as the toolbar says
// (its unit and step follow; `stepMM` is then the per-minute step in mm and `stepIn` unused).
// `blank`: the field may be emptied to mean "not set" — it then shows `blank.placeholder`,
// and `valueMM` is what the arrows step from.
function MotionInput({ label, valueMM, units, unit, stepMM, stepIn, onChange, feedTime, blank }: {
  label: string
  valueMM: number
  units: Units
  unit?: string
  stepMM: number
  stepIn?: number
  onChange: (mm: number) => void
  feedTime?: FeedTime
  blank?: { isEmpty: boolean; onEmpty: () => void; placeholder: string }
}) {
  const ft = feedTime
  const rowId = useId()
  return (
    <div className="flex items-center gap-2 mb-1.5">
      <label htmlFor={rowId} className="text-tertiary text-body w-24 shrink-0">{label}</label>
      <NumericInput
        id={rowId}
        value={ft ? feedFromMM(valueMM, units, ft) : fromMM(valueMM, units)}
        min={0}
        step={ft ? feedStep(stepMM, units, ft) : units === 'in' ? stepIn : stepMM}
        title={NUMERIC_HINT}
        unit={ft ? feedUnit(units, ft) : unit}
        onChange={(v) => onChange(ft ? feedToMM(v, units, ft) : toMM(v, units))}
        isEmpty={blank?.isEmpty}
        onEmpty={blank?.onEmpty}
        placeholder={blank?.placeholder}
        className="w-full bg-raised border border-strong rounded px-2 py-1 text-body text-primary focus:border-tint-select-fg focus:outline-none font-mono"
      />
    </div>
  )
}

const MOTION_HELP =
  "How fast your controller moves, accelerates and takes corners. Copy them from its settings — FluidNC: " +
  "max_rate_mm_per_min (X for Rapid Rate, Z for Z Max Rate), acceleration_mm_per_sec2 (X and Z), junction_deviation_mm; " +
  "Grbl: $110, $112, $120 / $122, $11. The simulator uses them to move at the speed the machine " +
  "really reaches — slower on short moves and into corners — so its clock, its chip-load " +
  "gauge and every run-time estimate match the real job. Set an acceleration to 0 to ignore " +
  "acceleration and time every move at its programmed feed."

const ORIGIN_GRID: OriginPosition[][] = [
  ['top-left', 'top-center', 'top-right'],
  ['mid-left', 'center', 'mid-right'],
  ['bottom-left', 'bottom-center', 'bottom-right'],
]

function OriginSelector({
  value,
  onChange,
}: {
  value: OriginPosition
  onChange: (o: OriginPosition) => void
}) {
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="inline-grid grid-cols-3 gap-1 p-1.5 bg-raised rounded border border-strong w-fit">
        {ORIGIN_GRID.map((row) =>
          row.map((pos) => {
            const active = value === pos
            return (
              <button
                key={pos}
                title={pos.replace(/-/g, ' ')}
                onClick={() => onChange(pos)}
                className={[
                  'w-8 h-8 rounded flex items-center justify-center transition-colors border',
                  active
                    ? 'bg-inverse border-tint-select-fg'
                    : 'bg-raised border-strong hover:bg-hover',
                ].join(' ')}
              >
                <div
                  className={[
                    'w-2 h-2 rounded-full',
                    active ? 'bg-panel' : 'bg-hover',
                  ].join(' ')}
                />
              </button>
            )
          })
        )}
      </div>
      <p className="text-body text-secondary capitalize">
        {value.replace(/-/g, ' ')}
      </p>
    </div>
  )
}

// Closed, a section lists its values (panels/sections), so the panel reads at a glance and
// every explanation waits inside. `alert` is for what must be seen either way.
function Section({ id, title, values = [], alert, defaultOpen = false, children }: {
  id: string
  title: string
  values?: SectionValue[]
  alert?: string | null
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  const [open, toggle] = useOpenSection(`setup-${id}`, defaultOpen)
  const bodyId = useId()
  return (
    <div className="border-b border-default">
      <button type="button" onClick={toggle} aria-expanded={open} aria-controls={bodyId}
        className="group w-full text-left px-3 py-2 hover:bg-hover transition-colors">
        <SectionTitle title={title} open={open} />
        {!open && values.length > 0 && <span className="block pt-1"><ValueList values={values} /></span>}
      </button>
      {alert && <p className="px-3 pb-2 text-label text-warn">{alert}</p>}
      {open && <div id={bodyId} className="px-3 pb-3 pt-1">{children}</div>}
    </div>
  )
}

const KIND_LABELS: Record<MaterialKind, string> = { wood: 'Wood', plastic: 'Plastic', metal: 'Metal' }

const settingsBtnCls = 'flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded text-body border border-strong text-secondary hover:bg-hover'

const RIGIDITY_LABELS: Record<number, string> = {
  1: 'Hobby (light gantry)',
  2: 'Light hobby',
  3: 'Prosumer',
  4: 'Heavy / industrial',
  5: 'Commercial CNC',
}

const AUTO_FEED_HELP =
  "When on, cutting feed and step-down are computed from material, tool and rigidity. " +
  "If the machine can't feed fast enough for the target chip load, the spindle speed is " +
  "lowered instead (a warning is added to the G-code — set it by hand if your machine has " +
  "no spindle control). When off, the tool's own feeds and your step-down are used."

const RIGIDITY_HELP =
  "How stiff your machine is. Higher rigidity allows faster feeds and deeper step-downs; " +
  "lower values back them off so a flexy gantry doesn't chatter or deflect. Pick the level " +
  "that matches your frame — it scales the auto feeds & speeds."

const SPINDLE_HELP =
  "Auto mode picks a spindle speed in this range — as fast as needed to reach the max feed " +
  "(shorter jobs). Set the min to your spindle's real floor (routers ≈10000) and lower the " +
  "max if a material burns at high speed. Choosing a router with a speed dial sets this range " +
  "to its dial 1 and dial 6 speeds; you can still narrow it."

const X_DIR_LABELS: Record<MachineXDir, string> = {
  right: '+X right, +Y up', up: '+X up, +Y left', left: '+X left, +Y down', down: '+X down, +Y right',
}

// The machine's axes as the canvas origin draws them, so the setting reads as a picture
// of the table rather than a word. Same colours as OriginLayer: X red, Y green.
function MachineAxes({ dir }: { dir: MachineXDir }) {
  const L = 17, C = L + 18   // arrow length, and centre: room for the label past the tip and a margin, px
  const arrow = (mx: number, my: number, color: string, text: string) => {
    const [dx, dy] = fromMachine(mx, my, dir)
    const ex = C + dx * L, ey = C - dy * L   // SVG is y-down
    const hx = -dx * 4, hy = dy * 4, px = -dy * 2.5, py = -dx * 2.5   // arrowhead: back along, then across
    return (
      <g>
        <line x1={C} y1={C} x2={ex} y2={ey} stroke={color} strokeWidth={1.5} />
        <path d={`M${ex} ${ey} L${ex + hx + px} ${ey + hy + py} L${ex + hx - px} ${ey + hy - py} Z`} fill={color} />
        <text x={C + dx * (L + 8)} y={C - dy * (L + 8)} fill={color} fontSize={12} fontWeight={600} textAnchor="middle" dominantBaseline="central">{text}</text>
      </g>
    )
  }
  return (
    <svg width={2 * C} height={2 * C} className="shrink-0 rounded border border-default bg-raised" aria-hidden>
      {arrow(1, 0, AXIS_COLORS.x, 'X')}
      {arrow(0, 1, AXIS_COLORS.y, 'Y')}
      <circle cx={C} cy={C} r={2} className="fill-secondary" />
    </svg>
  )
}
const X_DIR_HELP =
  "Which way your machine's +X axis runs on the drawing, with the stock laid out as it sits " +
  "on the table. The G-code is turned to match, and the simulator turns it back, so the " +
  "toolpaths stay on the shapes. Parts come out exactly as drawn — turned on the table, " +
  "never mirrored.\n\n" +
  "On an empty drawing, Rotate turns the whole setup: the stock's width and height, the " +
  "table size and the origin corner turn with the axes, so the machine sees the same table " +
  "and only the screen changes. Use it to lay a long-Y machine's sheet sideways on a wide " +
  "monitor. \"+X up\" draws the table as seen from the machine's left end, \"+X down\" from " +
  "its right end — pick the end you stand at. With parts already drawn, only the axes turn."


// THREE HOMES FOR WHAT SETUP HELD (issue #7). The store underneath already keeps them apart:
// the STOCK and the JOB are the project's (saved with it, undoable), the MACHINE is this
// browser's (projectLoad: "THE MACHINE IS NOT PART OF THE DOCUMENT"). Each now has its own
// panel, opened where it is used: Stock and Job in the Design step's project panel, the
// machine profile as a sheet over any step (the Machine step, the Workshop menu, the link
// under an operation's feeds).

const linkCls = 'inline text-body text-tint-select-fg hover:underline'

/** The other two homes, at the foot of each panel: where a setting that is not here went. */
function ElsewhereNote({ here }: { here: 'stock' | 'job' | 'machine' }) {
  const ui = () => useUIStore.getState()
  const links: Record<typeof here, React.ReactNode> = {
    stock: <button type="button" className={linkCls} onClick={() => ui().setSetupPanel('stock')}>Stock</button>,
    job: <button type="button" className={linkCls} onClick={() => openJob()}>Job</button>,
    machine: <button type="button" className={linkCls} onClick={() => ui().setSheet('machine')}>Machine profile</button>,
  }
  return (
    <p className="px-3 py-3 text-body text-secondary">
      {here === 'stock' && <>Safe height and Auto Feeds are in {links.job}. Limits, spindle and motion are in the {links.machine}, which stays with this browser, not the project.</>}
      {here === 'job' && <>Size, origin and material are in {links.stock}. Limits, spindle and motion are in the {links.machine}, which stays with this browser, not the project.</>}
      {here === 'machine' && <>These belong to your machine and stay in this browser: opening a project never changes them, and they are not saved in one. Stock size and material are in {links.stock}; safe height and Auto Feeds in {links.job}.</>}
    </p>
  )
}

/** THE STOCK — the document: its size, where its origin is, what it is made of. */
export function StockSettings() {
  useMaterialLibrary()
  const {
    widthMM, heightMM, thicknessMM, units, origin, zOrigin, material, machineXDir,
    setWidth, setHeight, setThickness, setOrigin, setZOrigin, setMaterial,
  } = useWorkpieceStore(useShallow((s) => ({ widthMM: s.widthMM, heightMM: s.heightMM, thicknessMM: s.thicknessMM, units: s.units, origin: s.origin, zOrigin: s.zOrigin, material: s.material, machineXDir: s.machineXDir, setWidth: s.setWidth, setHeight: s.setHeight, setThickness: s.setThickness, setOrigin: s.setOrigin, setZOrigin: s.setZOrigin, setMaterial: s.setMaterial })))
  const len = (mm: number) => fmtLen(mm, units)
  const corner = origin.replace(/-/g, ' ')
  return (
    <div className="flex flex-col">
      <Section id="stock" title="Stock Dimensions" defaultOpen values={[
        { label: 'Width', value: len(widthMM) },
        { label: 'Height', value: len(heightMM) },
        { label: 'Thickness', value: len(thicknessMM) },
      ]}>
        {/* The axis letters are the MACHINE's, as the canvas origin draws them: with +X up
            the drawing, the stock's width runs along Y. */}
        <DimInput label={`Width (${drawingAxes(machineXDir).across})`} valueMM={widthMM} units={units} onChange={setWidth} />
        <DimInput label={`Height (${drawingAxes(machineXDir).up})`} valueMM={heightMM} units={units} onChange={setHeight} />
        <DimInput label="Thickness (Z)" valueMM={thicknessMM} units={units} onChange={setThickness} />
      </Section>

      <Section id="origin" title="Work Origin" values={[
        { label: 'X0 Y0', value: corner.charAt(0).toUpperCase() + corner.slice(1) },
        { label: 'Z0', value: zOrigin === 'top' ? 'Top' : 'Bottom' },
      ]}>
        <p className="text-body text-secondary mb-2">
          Select the X=0, Y=0 reference point on the stock.
          {zOrigin === 'bottom'
            ? ' Z=0 is the bottom of the stock (top surface is at +thickness).'
            : ' Z=0 is the top surface of the stock (cuts go negative).'}
        </p>
        <OriginSelector value={origin} onChange={setOrigin} />
        <div className="mt-3">
          <div className="block text-label text-secondary uppercase tracking-wider mb-1">Z Origin</div>
          <div className="inline-grid grid-cols-2 gap-1 w-full">
            {([['top', 'Top of stock'], ['bottom', 'Bottom of stock']] as const).map(([val, label]) => {
              const active = zOrigin === val
              return (
                <button
                  key={val}
                  onClick={() => setZOrigin(val)}
                  className={[
                    'px-2 py-1.5 rounded text-body transition-colors border',
                    active
                      ? 'bg-inverse border-tint-select-fg text-on-inverse'
                      : 'bg-raised border-strong text-secondary hover:bg-hover',
                  ].join(' ')}
                >
                  {label}
                </button>
              )
            })}
          </div>
        </div>
      </Section>

      {/* One setting, and its dropdown already says everything, so there is nothing to fold. */}
      <div className="border-b border-default px-3 pt-2 pb-3">
        <label htmlFor="stock-material" className="block mb-1.5"><SectionTitle title="Material" /></label>
        <select
          id="stock-material"
          title="Used for auto feeds & speeds"
          value={material}
          onChange={(e) => setMaterial(e.target.value as Material)}
          className="w-full bg-raised border border-strong rounded px-2 py-1.5 text-body text-primary focus:border-tint-select-fg focus:outline-none"
        >
          {materialGroups().map((g) => (
            <optgroup key={g.kind} label={KIND_LABELS[g.kind]}>
              {g.materials.map((m) => (
                <option key={m} value={m}>
                  {materialInfo(m).label} (hardness {materialInfo(m).hardness.toFixed(1)})
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <button type="button" onClick={() => useUIStore.getState().openLibrary('materials')}
          className="mt-1.5 text-body text-tint-select-fg hover:underline"
          title="The material library: edit a material's numbers, or add your own">
          Manage materials…
        </button>
      </div>

      <ElsewhereNote here="stock" />
    </div>
  )
}

/** THE JOB — how this project is cut: the height it travels at, whether the feeds are worked
 *  out for it, and how its parts are held (the Hold-down panel, #6). Saved with the project. */
export function JobSettings() {
  const {
    units, safeHeightMM, autoFeedEnabled, doubleSided, tiling, bridges, setSafeHeight, setAutoFeedEnabled,
  } = useWorkpieceStore(useShallow((s) => ({ units: s.units, safeHeightMM: s.safeHeightMM, autoFeedEnabled: s.autoFeedEnabled, doubleSided: s.doubleSided, tiling: s.tiling, bridges: s.bridges, setSafeHeight: s.setSafeHeight, setAutoFeedEnabled: s.setAutoFeedEnabled })))
  const tabs = useTabStore((s) => s.tabs)
  const tabbed = new Set(tabs.map((t) => t.pathId)).size
  const strips = bridges?.lines.length ?? 0
  return (
    <div className="flex flex-col">
      <div className="border-b border-default px-3 pt-2 pb-3">
        <DimInput label="Safe Height" valueMM={safeHeightMM} units={units} onChange={setSafeHeight} min={0.1} />
        <p className="text-body text-secondary mt-1">
          How high above the stock the cutter travels between cuts.
        </p>
      </div>

      <div className="border-b border-default px-3 pt-3 pb-3">
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={autoFeedEnabled}
              onChange={(e) => setAutoFeedEnabled(e.target.checked)}
              className="accent-tint-select-fg"
            />
            <span className="text-body text-secondary">
              Auto Feeds &amp; Speeds
            </span>
          </label>
          <InfoPopover text={AUTO_FEED_HELP} />
        </div>

        <p className="text-body text-secondary mt-1">
          {autoFeedEnabled
            ? 'Feeds, speeds and step-downs are worked out from the material, the tool and your machine profile.'
            : "Every operation cuts with its tool's own feeds and the step-down you type."}
        </p>
      </div>

      <div className="border-b border-default px-3 pt-2 pb-3">
        <div className="mb-1.5"><SectionTitle title="Hold-down" /></div>
        <ValueList values={[
          { label: 'Tabs', value: tabbed > 0 ? `${tabs.length} on ${tabbed} part${tabbed !== 1 ? 's' : ''}` : 'None' },
          { label: 'Holding strips', value: strips > 0 ? `${strips}` : 'None' },
        ]} />
        <div className="mt-2 flex gap-3">
          <button type="button" onClick={() => openHoldDown('tabs')} className={linkCls}>Tabs…</button>
          <button type="button" onClick={() => openHoldDown('bridges')} className={linkCls}>Holding strips…</button>
        </div>
        {/* Every part a cut sets free, and what holds it: the one that comes loose is the line that matters. */}
        <HoldStatusList />
      </div>

      {/* How the job is laid out on the machine (the tool list's Job group). */}
      <div className="border-b border-default px-3 pt-2 pb-3">
        <div className="mb-1.5"><SectionTitle title="Double-sided and tiling" /></div>
        <ValueList values={[
          { label: 'Double-sided', value: doubleSided ? 'On' : 'Off' },
          { label: 'Tiling', value: tiling ? 'On' : 'Off' },
        ]} />
        <div className="mt-2 flex gap-3">
          <button type="button" onClick={() => openForm('doublesided')} className={linkCls}>Double-sided…</button>
          <button type="button" onClick={() => openForm('tiling')} className={linkCls}>Tiling…</button>
        </div>
      </div>
      <ElsewhereNote here="job" />
    </div>
  )
}

/** THE MACHINE PROFILE — the router on the desk: how stiff it is, its spindle, how far and
 *  how fast it moves. Kept in this browser and in .fkset files, never in a project. */
export function MachineSettings({ columns = false }: { columns?: boolean }) {
  const {
    units, tableLimitWidthMM, tableLimitHeightMM, tableLimitDepthMM,
    machineRigidity, maxFeedMmMin, minSpindleRpm, maxSpindleRpm, spindleType, customDialRpm,
    accelXYMmS2, accelZMmS2, maxRateZMmMin, junctionDeviationMM, machineXDir, setMachineXDir, feedTime,
    rapidRateXYMmMin, setRapidRateXY,
    setAccelXY, setAccelZ, setMaxRateZ, setJunctionDeviation,
    setTableLimitWidth, setTableLimitHeight, setTableLimitDepth,
    setMachineRigidity, setMaxFeed, setMinSpindleRpm, setMaxSpindleRpm, setSpindleType,
  } = useWorkpieceStore(useShallow((s) => ({ units: s.units, tableLimitWidthMM: s.tableLimitWidthMM, tableLimitHeightMM: s.tableLimitHeightMM, tableLimitDepthMM: s.tableLimitDepthMM, machineRigidity: s.machineRigidity, maxFeedMmMin: s.maxFeedMmMin, minSpindleRpm: s.minSpindleRpm, maxSpindleRpm: s.maxSpindleRpm, spindleType: s.spindleType, customDialRpm: s.customDialRpm, accelXYMmS2: s.accelXYMmS2, accelZMmS2: s.accelZMmS2, maxRateZMmMin: s.maxRateZMmMin, junctionDeviationMM: s.junctionDeviationMM, machineXDir: s.machineXDir, setMachineXDir: s.setMachineXDir, feedTime: s.feedTime, rapidRateXYMmMin: s.rapidRateXYMmMin, setRapidRateXY: s.setRapidRateXY, setAccelXY: s.setAccelXY, setAccelZ: s.setAccelZ, setMaxRateZ: s.setMaxRateZ, setJunctionDeviation: s.setJunctionDeviation, setTableLimitWidth: s.setTableLimitWidth, setTableLimitHeight: s.setTableLimitHeight, setTableLimitDepth: s.setTableLimitDepth, setMachineRigidity: s.setMachineRigidity, setMaxFeed: s.setMaxFeed, setMinSpindleRpm: s.setMinSpindleRpm, setMaxSpindleRpm: s.setMaxSpindleRpm, setSpindleType: s.setSpindleType })))
  const feedId = useId()
  const mySpindles = useSpindleStore((s) => s.spindles)
  const dialTable = spindleDialTable(spindleType, customDialRpm)
  const len = (mm: number) => fmtLen(mm, units)
  const feed = (mmMin: number) => fmtFeed(mmMin, units, feedTime)
  const accel = (mm: number) => (mm > 0 ? `${units === 'in' ? fromMM(mm, units).toFixed(1) : Math.round(mm)} ${units}/s²` : 'Ignored')
  const [importing, setImporting] = useState<SettingsFile | null>(null)

  const router = (
    <>
      <Section id="spindle" defaultOpen={columns} title="Spindle & Rigidity" values={[
        { label: 'Rigidity', value: `${machineRigidity} · ${RIGIDITY_LABELS[machineRigidity]}`, wide: true },
        { label: 'Spindle', value: spindleInfo(spindleType).label, wide: true },
        { label: 'Spindle Range', value: `${minSpindleRpm}–${maxSpindleRpm} RPM`, wide: true },
      ]}
        alert={spindleHasDial(spindleType) && !dialTable
          ? "This router's dial speeds do not rise with the setting, so no dial settings are shown." : null}>
        <div className="mb-3">
          <div className="flex items-center gap-2 mb-1">
            <label htmlFor="stock-rigidity" className="text-tertiary text-body">Machine Rigidity</label>
            <InfoPopover text={RIGIDITY_HELP} />
            {(() => {
              const rig = rigidityInfo(machineRigidity)
              return <span className="ml-auto" title={`Rigidity ${machineRigidity} · ${RIGIDITY_LABELS[machineRigidity]}`}><rig.Icon size={28} className={rig.color} /></span>
            })()}
          </div>
          <select
            id="stock-rigidity"
            value={machineRigidity}
            onChange={(e) => setMachineRigidity(parseInt(e.target.value))}
            className="w-full bg-raised border border-strong rounded px-2 py-1.5 text-body text-primary focus:border-tint-select-fg focus:outline-none"
          >
            {[1, 2, 3, 4, 5].map((r) => (
              <option key={r} value={r}>
                {r} · {RIGIDITY_LABELS[r]}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-3 mb-1">
          <label htmlFor="stock-spindle" className="block text-tertiary text-body mb-1">Spindle / Router</label>
          <select
            id="stock-spindle"
            value={spindleType}
            onChange={(e) => setSpindleType(e.target.value as SpindleType)}
            className="w-full bg-raised border border-strong rounded px-2 py-1.5 text-body text-primary focus:border-tint-select-fg focus:outline-none"
          >
            <optgroup label="Built-in">
              {BUILTIN_SPINDLES.filter((t) => t !== 'custom' || spindleType === 'custom').map((t) => (
                <option key={t} value={t}>{SPINDLE_INFO[t].label}</option>
              ))}
            </optgroup>
            {mySpindles.length > 0 && (
              <optgroup label="My spindles">
                {mySpindles.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </optgroup>
            )}
            {!isBuiltinSpindle(spindleType) && !mySpindles.some((d) => d.id === spindleType) && (
              <option value={spindleType}>Unknown spindle</option>
            )}
          </select>
          {dialTable && (
            <div className="mt-2">
              <span className="block text-tertiary text-body mb-1">Speed at each dial setting</span>
              <div className="grid grid-cols-3 gap-x-2 gap-y-1.5">
                {dialTable.map((d) => (
                  <div key={d.setting} className="flex items-center gap-1" title={`RPM at dial ${d.setting}`}>
                    <span className="text-tertiary text-body w-4 shrink-0 text-right">{d.setting}</span>
                    <span className="w-full min-w-0 border border-default rounded px-1.5 py-1 text-body text-secondary font-mono">{d.rpm}</span>
                  </div>
                ))}
              </div>
              <p className="text-body text-secondary mt-1">
                {isBuiltinSpindle(spindleType) && spindleType !== 'custom'
                  ? "The router's published chart. If yours measures differently, duplicate it in the spindle library and type its speeds."
                  : 'From your spindle library.'}
              </p>
            </div>
          )}
          {spindleHasDial(spindleType) && !dialTable && (
            <p className="text-body text-warn mt-1">
              This router's dial speeds do not rise with the setting, so no dial settings are shown. Correct them in the spindle library.
            </p>
          )}
          {dialTable && (
            <p className="text-body text-secondary mt-1">
              Spindle speeds also show the equivalent dial setting (1–{dialTable.length}) in the tool table and simulation.
            </p>
          )}
          <button type="button" onClick={() => useUIStore.getState().openLibrary('spindles')}
            className="mt-1 text-body text-tint-select-fg hover:underline"
            title="The spindle library: add your own spindle or router, with its speed range and dial">
            Manage spindles…
          </button>
        </div>

        {([
          ['Min Spindle', minSpindleRpm, setMinSpindleRpm] as const,
          ['Max Spindle', maxSpindleRpm, setMaxSpindleRpm] as const,
        ]).map(([label, value, onChange]) => (
          <div key={label} className="flex items-center gap-2 mt-3">
            <label htmlFor={`${feedId}-${label}`} className="text-tertiary text-body w-24 shrink-0">{label}</label>
            <NumericInput
              id={`${feedId}-${label}`}
              value={value}
              min={1000}
              step={1000}
              unit="RPM"
              onChange={onChange}
              className="w-full bg-raised border border-strong rounded px-2 py-1 text-body text-primary focus:border-tint-select-fg focus:outline-none font-mono"
            />
            <InfoPopover text={SPINDLE_HELP} />
          </div>
        ))}
      </Section>

      <Section id="limits" defaultOpen={columns} title="Machine Limits" values={[
        { label: 'Width', value: len(tableLimitWidthMM) },
        { label: 'Height', value: len(tableLimitHeightMM) },
        { label: 'Z Travel', value: len(tableLimitDepthMM) },
        { label: 'Machine Axes', value: X_DIR_LABELS[machineXDir], wide: true },
      ]}>
        <p className="text-body text-secondary mb-2">
          Maximum travel, checked before export.
        </p>
        <DimInput
          label={`Table Width (${drawingAxes(machineXDir).across})`}
          valueMM={tableLimitWidthMM}
          units={units}
          onChange={setTableLimitWidth}
        />
        <DimInput
          label={`Table Height (${drawingAxes(machineXDir).up})`}
          valueMM={tableLimitHeightMM}
          units={units}
          onChange={setTableLimitHeight}
        />
        <DimInput
          label="Max Z Travel"
          valueMM={tableLimitDepthMM}
          units={units}
          onChange={setTableLimitDepth}
        />
        <div className="flex items-center gap-2 mt-2">
          <span className="text-tertiary text-body w-24 shrink-0">Machine Axes</span>
          <MachineAxes dir={machineXDir} />
          <div className="flex flex-col gap-1 min-w-0">
            <button
              type="button"
              title="Turn the machine's axes a quarter turn"
              onClick={() => {
                const next = nextMachineXDir(machineXDir)
                // On an EMPTY sheet the whole setup turns — stock, origin and table limits
                // with the axes — so the machine sees the same table and only the screen
                // changes (a long-Y machine's sheet then lies down on a wide monitor). With
                // anything on the stock it is the axes alone: the parts would not turn with
                // it, and the strips, tiling or flip would be left lying across the old one.
                const wp = useWorkpieceStore.getState()
                const empty = usePathsStore.getState().paths.length === 0
                  && !wp.doubleSided && !wp.tiling && !wp.bridges
                if (empty) wp.turnSetup()
                else {
                  setMachineXDir(next)
                  useUIStore.getState().showStatus(
                    'Machine axes turned. The stock, origin and table size were left as they are because the drawing is not empty — on an empty one they turn too.',
                    'info')
                }
                // The machine panel's map turns with it, so it lies like the drawing.
                useMachineStore.setState({ mapRotation: mapRotationFor(next) })
              }}
              className="flex items-center gap-1.5 px-2 py-1 rounded border border-strong text-body text-secondary hover:bg-hover"
            >
              <RotateCcw size={ICON.sm} /> Rotate
            </button>
            <span className="text-label text-secondary">{X_DIR_LABELS[machineXDir]}</span>
          </div>
          <InfoPopover text={X_DIR_HELP} />
        </div>
      </Section>

    </>
  )
  const moves = (
    <>
      <Section id="motion" defaultOpen={columns} title="Machine Motion" values={[
        { label: 'Max Feed', value: feed(maxFeedMmMin) },
        { label: 'Accel XY', value: accel(accelXYMmS2) },
        { label: 'Rapid', value: feed(rapidRateMmMin({ rapidRateXYMmMin, maxFeedMmMin })) },
        { label: 'Accel Z', value: accel(accelZMmS2) },
        { label: 'Z Max', value: feed(maxRateZMmMin) },
        { label: 'Junction', value: units === 'in' ? `${fromMM(junctionDeviationMM, 'in').toFixed(4)}"` : `${junctionDeviationMM.toFixed(3)} mm` },
      ]}>
        <div className="flex items-center gap-2 mb-2">
          <p className="text-body text-secondary">
            From your controller's config — how fast it really moves.
          </p>
          <InfoPopover text={MOTION_HELP} />
        </div>
        <MotionInput label="Max Feed Rate" valueMM={maxFeedMmMin} units={units} feedTime={feedTime}
          stepMM={50} onChange={setMaxFeed} />
        {/* Blank = not set: rapids are then assumed to run at Max Feed Rate, as before. */}
        <MotionInput label="Rapid Rate" valueMM={rapidRateMmMin({ rapidRateXYMmMin, maxFeedMmMin })} units={units} feedTime={feedTime}
          stepMM={50} onChange={setRapidRateXY}
          blank={{ isEmpty: !(rapidRateXYMmMin > 0), onEmpty: () => setRapidRateXY(0), placeholder: 'same as Max Feed Rate' }} />
        <MotionInput label="Accel X/Y" valueMM={accelXYMmS2} units={units} unit={`${units}/s²`}
          stepMM={10} stepIn={0.5} onChange={setAccelXY} />
        <MotionInput label="Accel Z" valueMM={accelZMmS2} units={units} unit={`${units}/s²`}
          stepMM={5} stepIn={0.25} onChange={setAccelZ} />
        <MotionInput label="Z Max Rate" valueMM={maxRateZMmMin} units={units} feedTime={feedTime}
          stepMM={50} onChange={setMaxRateZ} />
        <MotionInput label="Junction Dev." valueMM={junctionDeviationMM} units={units} unit={units}
          stepMM={0.005} stepIn={0.0002} onChange={setJunctionDeviation} />
        <p className="text-body text-secondary mt-1">
          Max Feed Rate is a ceiling on every feed the program asks for, even with Auto Feeds
          off. Rapids (G0) carry no feed — they run at your controller's own X/Y max rate.
          Enter that as Rapid Rate so the run-time estimates and the simulator time them
          right; left blank, rapids are assumed to run at Max Feed Rate.
        </p>
      </Section>

      {/* Here rather than on the toolbar, which has enough import/export buttons:
          these are about the user's setup, so they sit with it. */}
      <Section id="settings-file" title="Settings File">
        {importing && <ImportSettingsDialog file={importing} onClose={() => setImporting(null)} />}
        <p className="text-body text-secondary mb-2">
          Your machine, tools, post-processors and preferences in one file — to move them to
          another browser, keep a backup, or send with a problem report.
        </p>
        <div className="flex gap-2">
          <button onClick={exportSettings} className={settingsBtnCls} title="Download every setting this browser keeps, as a .fkset file">
            <Share size={ICON.sm} /> Export…
          </button>
          <button onClick={async () => { const f = await pickSettingsFile(); if (f) setImporting(f) }} className={settingsBtnCls}
            title="Open a .fkset file and choose which of its settings to bring in">
            <Import size={ICON.sm} /> Import…
          </button>
        </div>
        <RestoreMachineButton className={`${settingsBtnCls} mt-2 w-full`}
          title="Put the machine limits, feeds & speeds, motion and spindle back to their defaults — lists every change first">
          <RotateCcw size={ICON.sm} /> Restore default machine settings…
        </RestoreMachineButton>
      </Section>
    </>
  )
  if (columns) return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <div className="grid grid-cols-2 gap-x-6 px-2">
        <div className="flex flex-col min-w-0">{router}</div>
        <div className="flex flex-col min-w-0">{moves}</div>
      </div>
      <ElsewhereNote here="machine" />
    </div>
  )
  return (
    <div className="flex flex-col">
      {router}
      {moves}
      <ElsewhereNote here="machine" />
    </div>
  )
}
