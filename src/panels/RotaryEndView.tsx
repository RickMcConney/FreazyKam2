// THE BAR FROM ITS END, beside the go-to map, in the Z bar's place on rotary stock: the bar in its
// chuck, turning as A does, and the tool over it at its height. Seen from the TAIL, looking at the
// chuck, which is the side one stands to see the work: the simulator's A+ is clockwise from there, so
// a real rotary that turns the other way from this picture is wired or configured backwards.
import { useLayoutEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { rotaryFrame, rotarySurfaceZMM, rotarySweptRadiusMM, type RotaryStock } from '../cam/rotary'
import { AXIS_A_COLOR } from '../colors'
import { useMachineStore, safeWorkZ } from '../machine/machineStore'
import { probeToolZ } from '../machine/probeTool'
import { useMaterialColors } from '../store/materialStore'
import { useUIStore } from '../store/uiStore'
import { lenValue, useWorkpieceStore } from '../store/workpieceStore'
import type { StockBox } from './GoToMap'

/** The chuck's body and its jaws' outer end, as multiples of the radius the bar sweeps. */
const CHUCK = 1.45, JAW = 1.36
const TOOL_PX = 14, TIP_PX = 8, SHANK_PX = 96
const MARGIN_PX = 18

export default function RotaryEndView({ r, stockBox }: { r: RotaryStock; stockBox: StockBox | null }) {
  const ref = useRef<HTMLDivElement>(null)
  // `top`: where this box is on screen, to stand level with the bar on the map.
  const [size, setSize] = useState({ w: 0, h: 0, top: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight, top: el.getBoundingClientRect().top })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [stockBox])

  const p = useMachineStore((s) => s.position)
  const connected = useMachineStore((s) => s.link === 'connected')
  const zeroed = useMachineStore((s) => s.zeroed)
  const job = useMachineStore((s) => s.job)
  const view = useMachineStore((s) => s.probeView)
  const plateMM = useMachineStore((s) => s.probePlateMM)
  const { material, units, machineXDir } = useWorkpieceStore(useShallow((s) => ({ material: s.material, units: s.units, machineXDir: s.machineXDir, safe: s.safeHeightMM })))
  const darkMode = useUIStore((s) => s.darkMode)
  const stockFill = useMaterialColors(material)[darkMode ? 'dark' : 'light']
  const fmt = (mm: number) => lenValue(mm, units, 1)

  // Heights in work Z, and the centreline's.
  const swept = rotarySweptRadiusMM(r), half = r.sizeMM / 2
  const surface = rotarySurfaceZMM(r), centre = surface - half
  const safe = job?.preview.safeZ ?? safeWorkZ()
  const deepest = job?.preview.deepestZ ?? null
  const plateTop = surface + plateMM
  const probe = view && probeToolZ(view, plateTop, { mZ: p.mpos[2], wZ: p.wpos[2], zeroed: zeroed.z })
  const toolZ = probe ? probe.toolZ : connected && zeroed.z ? p.wpos[2] : null
  const touching = !!probe && toolZ !== null && toolZ <= plateTop + 0.01

  // The chuck fills the width, or the whole height from under it to over the safe height is in view.
  const zTop = Math.max(safe, view ? plateTop : -Infinity, centre + swept) + swept * 0.7
  const zLow = centre - swept * CHUCK
  const scale = Math.max(0, Math.min((size.w - 8) / (2 * CHUCK * swept), (size.h - 2 * MARGIN_PX) / (zTop - zLow)))
  // Its centre level with the bar's on the map, as far as there is room above and below.
  const level = stockBox ? (stockBox.top + stockBox.bottom) / 2 - size.top : size.h / 2
  const cx = size.w / 2
  const over = Math.max(MARGIN_PX, Math.min(size.h - MARGIN_PX - (zTop - zLow) * scale, level - (zTop - centre) * scale))
  const y = (z: number) => over + (zTop - z) * scale
  const cy = y(centre), R = swept * scale, H = half * scale
  const tip = toolZ === null ? null : Math.max(TIP_PX + 6, Math.min(size.h - 2, y(toolZ)))

  const shank = tip === null ? 0 : Math.max(0, tip - SHANK_PX)

  // SVG turns clockwise. A counts back where the machine's axis runs from the tail to the chuck.
  const workA = p.wpos[3] ?? 0
  const turn = workA * rotaryFrame(r, machineXDir).aSign
  const jaws = r.shape === 'square' ? 4 : 3
  const line = 'text-[10px] tabular-nums'
  return (
    // In from the edge, clear of the probe light in the corner under it.
    <div className="w-[244px] pl-12 pr-2 flex-shrink-0 flex flex-col text-secondary">
      <div ref={ref} className="relative flex-1 min-h-0 overflow-hidden">
        {scale > 0 && (
          <svg width={size.w} height={size.h} className="absolute inset-0" role="img"
            aria-label={`The bar from its tail end, turned to A ${workA.toFixed(1)} degrees`}>
            <title>{`A ${workA.toFixed(2)}°. A+ turns the bar this way seen from the tail end: check that yours does`}</title>
            <g transform={`translate(${cx} ${cy})`}>
              {/* A new zero names the same angle anew and turns nothing: a fresh group, so the picture
                  does not swing round to it. Between reports it runs on, or it would step. */}
              <g key={p.wco[3] ?? 0} data-turn={turn} style={{ transform: `rotate(${turn}deg)`, transition: 'transform 220ms linear' }}>
                <circle r={CHUCK * R} className="fill-hover stroke-strong" />
                {Array.from({ length: jaws }, (_, i) => (
                  <rect key={i} x={-0.2 * R} y={-JAW * R} width={0.4 * R} height={JAW * R - (r.shape === 'square' ? H : R) + 1}
                    transform={`rotate(${(360 / jaws) * i})`} className="fill-icon stroke-strong" rx={2} />
                ))}
                {r.shape === 'square'
                  ? <rect x={-H} y={-H} width={2 * H} height={2 * H} style={{ fill: stockFill }} className="stroke-strong" />
                  : <circle r={R} style={{ fill: stockFill }} className="stroke-strong" />}
                {/* A0: the side that is on top when A is zero. */}
                <g style={{ color: AXIS_A_COLOR }} opacity={zeroed.a ? 1 : 0.55}>
                  <line y1={0} y2={-H} stroke="currentColor" strokeWidth={2} strokeDasharray={zeroed.a ? undefined : '3 3'} />
                  <circle cy={-H} r={3.5} fill="currentColor" />
                </g>
              </g>
              <circle r={2} className="fill-primary" />
              {deepest !== null && deepest > centre && (
                <circle r={(deepest - centre) * scale} fill="none" strokeDasharray="4 3" className="stroke-tint-select-fg">
                  <title>{`Deepest cut: Z${fmt(deepest)} ${units}`}</title>
                </circle>
              )}
            </g>
            <text x={cx} y={Math.min(size.h - 3, cy + CHUCK * R + 15)} textAnchor="middle" className={view ? 'text-[10px] font-semibold uppercase fill-warn' : 'text-[10px] fill-tertiary'}>
              {view ? 'Probing' : 'From the tail end'}
            </text>
            <line x1={4} x2={size.w - 4} y1={y(safe)} y2={y(safe)} strokeDasharray="4 3" className="stroke-ok" />
            <text x={4} y={y(safe) - 4} className={`${line} fill-ok`}>Safe {fmt(safe)}</text>
            {view && <>
              <rect x={cx - 16} width={32} y={y(plateTop)} height={Math.max(2, plateMM * scale)} className="fill-hover stroke-strong" />
              <text x={cx + 20} y={y(surface + plateMM / 2) + 3} className={`${line} fill-secondary`}>Plate</text>
            </>}
            {tip !== null && toolZ !== null && (
              <g className={!probe ? 'fill-inverse' : touching ? 'fill-ok' : 'fill-info'}>
                <path d={`M${cx - TOOL_PX / 2} ${shank}V${tip - TIP_PX}L${cx} ${tip}L${cx + TOOL_PX / 2} ${tip - TIP_PX}V${shank}Z`} className="stroke-app" />
                <text x={cx + TOOL_PX / 2 + 5} y={Math.max(10, tip - TIP_PX)} className={line}>{touching ? 'touch' : `Z ${fmt(toolZ)}`}</text>
              </g>
            )}
            {probe && toolZ === null && (
              <text x={cx} y={Math.max(12, y(plateTop) - 34)} textAnchor="middle" className={`${line} italic fill-tint-select-fg`}>
                {probe.zeroOff ? 'tool ↓ searching (Z0 was off)' : 'tool ↓ searching'}
              </text>
            )}
          </svg>
        )}
      </div>
    </div>
  )
}
