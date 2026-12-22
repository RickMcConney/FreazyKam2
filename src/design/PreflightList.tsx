// THE CHECKS, as a list in Simulate's panel: the same warnings the export check shows before
// the file is written (cam/exportPreflight), which Design's preflight line and Export G-code
// open, so the two never disagree about what is wrong.
import { CircleCheck, Info, Loader2, TriangleAlert } from 'lucide-react'
import type { PreflightState } from './usePreflight'

export function PreflightList({ pre }: { pre: PreflightState }) {
  if (pre.state === 'empty') return <Line icon={<Info size={14} className="text-icon" />} text="No toolpaths yet" />
  if (pre.state === 'checking') return <Line icon={<Loader2 size={14} className="text-icon animate-spin" />} text="Checking the program…" />
  const { warnings } = pre.report
  if (warnings.length === 0) return <Line icon={<CircleCheck size={14} className="text-ok" />} text="No problems found" />
  // Warnings first, then the notes: what needs doing before what is only worth knowing.
  const sorted = [...warnings.filter((w) => w.level === 'warn'), ...warnings.filter((w) => w.level !== 'warn')]
  return (
    <div className="space-y-1.5">
      {sorted.map((w, i) => (
        <Line key={i} text={w.text}
          icon={w.level === 'warn' ? <TriangleAlert size={14} className="text-warn" /> : <Info size={14} className="text-icon" />} />
      ))}
    </div>
  )
}

function Line({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="flex items-start gap-2 text-label text-secondary">
      <span className="flex-shrink-0 mt-px">{icon}</span>
      <span>{text}</span>
    </div>
  )
}
