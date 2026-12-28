// What a machine looks like, to tell one from another at a glance: a drawing chosen in the
// machine profile. Drawn as the lucide icons beside them are, 24 square with a 2 px line.
import type { ReactNode } from 'react'
import type { MachineLook } from '../store/machineLibraryStore'

export const MACHINE_LOOK_LABEL: Record<MachineLook, string> = {
  gantry: 'Gantry router', desktop: 'Desktop router', mill: 'Column mill', rotary: 'Rotary',
}

const SHAPES: Record<MachineLook, ReactNode> = {
  gantry: <><path d="M2 21h20M5 21V7h4M15 7h4v14" /><rect x="9" y="3" width="6" height="8" rx="1" /><path d="M12 11v5" /></>,
  desktop: <><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 8h7M14 8h7M7 17.5h10" /><rect x="10" y="6" width="4" height="5" rx=".5" /><path d="M12 11v3" /></>,
  mill: <><path d="M3 21h18M18 21V5h-5M3 17h11" /><rect x="6" y="3" width="7" height="7" rx="1" /><path d="M9.5 10v4" /></>,
  rotary: <><rect x="2" y="10" width="4" height="10" rx="1" /><path d="M6 12h11v6H6M17 15h4M21 10v10" /><rect x="9" y="2" width="5" height="4" rx=".5" /><path d="M11.5 6v3" /></>,
}

export function MachineIcon({ look, size = 16, className }: { look: MachineLook; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
      strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>{SHAPES[look]}</svg>
  )
}
