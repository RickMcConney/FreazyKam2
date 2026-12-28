import { useState, useId } from 'react'
import { SectionTitle, useOpenSection, ValueList, type SectionValue } from './sections'
import { useShallow } from 'zustand/react/shallow'
import { ICON } from '../theme'
import { Import, RotateCcw, Share } from 'lucide-react'
import { RestoreMachineButton } from '../components/RestoreButtons'
import InfoPopover from '../components/InfoPopover'
import { TitleField } from '../ui'
import {
  useWorkpieceStore,
  type Units,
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
import { exportMachineProfile, exportSettings, pickSettingsFile } from '../io/settingsFile'
import type { SettingsFile } from '../io/settingsMerge'
import { fromMachine, nextMachineXDir, drawingAxes, type MachineXDir } from '../cam/machineFrame'
import { usePathsStore } from '../store/pathsStore'
import { useUIStore } from '../store/uiStore'
import { useMachineStore } from '../machine/machineStore'
import { AXIS_COLORS } from '../colors'
import { mapRotationFor } from '../machine/mapRotation'
import ImportSettingsDialog from '../components/ImportSettingsDialog'
import { openProjectSettings } from '../design/openProjectSettings'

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

const settingsBtnCls = 'flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded text-body border border-strong text-secondary hover:bg-hover'

const RIGIDITY_LABELS: Record<number, string> = {
  1: 'Hobby (light gantry)',
  2: 'Light hobby',
  3: 'Prosumer',
  4: 'Heavy / industrial',
  5: 'Commercial CNC',
}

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


// TWO HOMES FOR WHAT SETUP HELD (issue #7). The store underneath already keeps them apart:
// the STOCK and the JOB are the project's (saved with it, undoable), the MACHINE is this
// browser's (projectLoad: "THE MACHINE IS NOT PART OF THE DOCUMENT"). Each is a sheet over
// any step: the project settings, Stock and Job side by side, from the project's name in the
// top bar (components/ProjectSettings); the machine profile from the Machine step, the
// Workshop menu and the link under an operation's feeds.

const linkCls = 'inline text-body text-tint-select-fg hover:underline'

/** The other home, at the foot of each sheet: where a setting that is not here went. The
 *  project's settings (stock and job, side by side) and the machine's. A narrow strip fixed
 *  under the sheet's scrolling body, always in view. */
export function ElsewhereNote({ here }: { here: 'project' | 'machine' }) {
  const ui = () => useUIStore.getState()
  return (
    <p className="flex-shrink-0 px-5 py-2 border-t border-subtle text-label text-tertiary [&>button]:text-label">
      {here === 'project' && <>Limits, spindle and motion are in the <button type="button" className={linkCls} onClick={() => ui().setSheet('machine')}>Machine profile</button>, which stays with this browser, not the project.</>}
      {here === 'machine' && <>These belong to your machine and stay in this browser: opening a project never changes them, and they are not saved in one. Stock size, material, safe height and Auto Feeds are in the <button type="button" className={linkCls} onClick={openProjectSettings}>project settings</button>.</>}
    </p>
  )
}

/** The machine's own name, in the Machine profile's title; blank leaves it unnamed. */
export function MachineNameField() {
  const name = useWorkpieceStore((s) => s.machineName)
  return <TitleField value={name} label="Machine name" placeholder="Name your machine"
    onCommit={(n) => useWorkpieceStore.getState().setMachineName(n)} />
}

/** Where Connect finds this machine: the address on the Machine step's card, set here too. */
function ControllerSection() {
  const { address, setAddress, link } = useMachineStore(useShallow((s) => ({ address: s.address, setAddress: s.setAddress, link: s.link })))
  const id = useId()
  return (
    <Section id="controller" defaultOpen title="Controller" values={[{ label: 'Address', value: address, wide: true }]}>
      <div className="flex items-center gap-2 mb-1.5">
        <label htmlFor={id} className="text-tertiary text-body w-24 shrink-0">Address</label>
        <input id={id} value={address} onChange={(e) => setAddress(e.target.value)} onBlur={() => setAddress(address.trim())}
          disabled={link !== 'disconnected'} placeholder="fluidnc.local" spellCheck={false} autoCapitalize="off"
          title={link === 'disconnected' ? 'Host name or IP address of the controller' : 'Disconnect to change the address'}
          className="w-full bg-raised border border-strong rounded px-2 py-1 text-body text-primary focus:border-tint-select-fg focus:outline-none font-mono disabled:opacity-50" />
      </div>
      <p className="text-body text-secondary">
        The FluidNC controller's host name or IP address, such as fluidnc.local or 192.168.1.50. Connect, on the Machine step, uses it.
      </p>
    </Section>
  )
}

/** THE MACHINE PROFILE — the router on the desk: how stiff it is, its spindle, how far and
 *  how fast it moves. Kept in this browser and in .fkset files, never in a project. */
export function MachineSettings() {
  const {
    units, tableLimitWidthMM, tableLimitHeightMM, tableLimitDepthMM,
    machineRigidity, maxFeedMmMin, minSpindleRpm, maxSpindleRpm, spindleType, customDialRpm,
    accelXYMmS2, accelZMmS2, maxRateZMmMin, junctionDeviationMM, machineXDir, setMachineXDir, feedTime,
    rapidRateXYMmMin, setRapidRateXY,
    setAccelXY, setAccelZ, setMaxRateZ, setJunctionDeviation,
    setTableLimitWidth, setTableLimitHeight, setTableLimitDepth,
    setMachineRigidity, setMaxFeed, setMinSpindleRpm, setMaxSpindleRpm, setSpindleType,
  } = useWorkpieceStore(useShallow((s) => ({ units: s.units, tableLimitWidthMM: s.tableLimitWidthMM, tableLimitHeightMM: s.tableLimitHeightMM, tableLimitDepthMM: s.tableLimitDepthMM, machineRigidity: s.machineRigidity, maxFeedMmMin: s.maxFeedMmMin, minSpindleRpm: s.minSpindleRpm, maxSpindleRpm: s.maxSpindleRpm, spindleType: s.spindleType, customDialRpm: s.customDialRpm, accelXYMmS2: s.accelXYMmS2, accelZMmS2: s.accelZMmS2, maxRateZMmMin: s.maxRateZMmMin, junctionDeviationMM: s.junctionDeviationMM, machineXDir: s.machineXDir, setMachineXDir: s.setMachineXDir, feedTime: s.feedTime, rapidRateXYMmMin: s.rapidRateXYMmMin, setRapidRateXY: s.setRapidRateXY, setAccelXY: s.setAccelXY, setAccelZ: s.setAccelZ, setMaxRateZ: s.setMaxRateZ, setJunctionDeviation: s.setJunctionDeviation, setTableLimitWidth: s.setTableLimitWidth, setTableLimitHeight: s.setTableLimitHeight, setTableLimitDepth: s.setTableLimitDepth, setMachineRigidity: s.setMachineRigidity, setMaxFeed: s.setMaxFeed, setMinSpindleRpm: s.setMinSpindleRpm, setMaxSpindleRpm: s.setMaxSpindleRpm, setSpindleType: s.setSpindleType })))
  const { maxRateADegMin, accelADegS2, setMaxRateA, setAccelA } = useWorkpieceStore(useShallow((s) => ({ maxRateADegMin: s.maxRateADegMin, accelADegS2: s.accelADegS2, setMaxRateA: s.setMaxRateA, setAccelA: s.setAccelA })))
  const feedId = useId()
  const mySpindles = useSpindleStore((s) => s.spindles)
  const dialTable = spindleDialTable(spindleType, customDialRpm)
  const len = (mm: number) => fmtLen(mm, units)
  const feed = (mmMin: number) => fmtFeed(mmMin, units, feedTime)
  const accel = (mm: number) => (mm > 0 ? `${units === 'in' ? fromMM(mm, units).toFixed(1) : Math.round(mm)} ${units}/s²` : 'Ignored')
  const [importing, setImporting] = useState<SettingsFile | null>(null)

  const router = (
    <>
      <Section id="spindle" defaultOpen title="Spindle & Rigidity" values={[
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

      <Section id="limits" defaultOpen title="Machine Limits" values={[
        { label: 'Width', value: len(tableLimitWidthMM) },
        { label: 'Height', value: len(tableLimitHeightMM) },
        { label: 'Z Travel', value: len(tableLimitDepthMM) },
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
      </Section>

      <ControllerSection />

    </>
  )
  const moves = (
    <>
      {/* NOT a folding section: its Rotate button is the only way to turn the axes, and inside
          Machine Motion it was gone for anyone who had folded that — a fold remembered from the
          old Setup panel included. First on this side, or a router's dial table pushes it off. */}
      <div className="px-3 py-2 border-b border-default">
        <SectionTitle title="Machine Axes" />
        <div className="flex items-center gap-2 pt-2">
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
      </div>

      <Section id="motion" defaultOpen title="Machine Motion" values={[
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
        {/* Degrees, whatever the units. Its rate is what holds the speed near the centreline. */}
        <MotionInput label="A Max Rate" valueMM={maxRateADegMin} units="mm" unit="°/min" stepMM={100} onChange={setMaxRateA} />
        <MotionInput label="Accel A" valueMM={accelADegS2} units="mm" unit="°/s²" stepMM={10} onChange={setAccelA} />
        <p className="text-body text-secondary mt-1">
          A is the rotary axis, if you have one. Its numbers are in degrees, though FluidNC names them mm.
        </p>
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
          Your machines, tools, post-processors and preferences in one file — to move them to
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
        <button onClick={exportMachineProfile} className={`${settingsBtnCls} mt-2 w-full`}
          title="Download the machine in use alone, with its spindle and post-processor, as a .fkset file — for someone with the same machine. Your tools and the controller's address stay out of it">
          <Share size={ICON.sm} /> Export machine only…
        </button>
        <RestoreMachineButton className={`${settingsBtnCls} mt-2 w-full`}
          title="Put the machine limits, feeds & speeds, motion and spindle back to their defaults — lists every change first">
          <RotateCcw size={ICON.sm} /> Restore default machine settings…
        </RestoreMachineButton>
      </Section>
    </>
  )
  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col">
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="grid grid-cols-2 gap-x-6 px-2">
          <div className="flex flex-col min-w-0">{router}</div>
          <div className="flex flex-col min-w-0">{moves}</div>
        </div>
      </div>
      <ElsewhereNote here="machine" />
    </div>
  )
}
