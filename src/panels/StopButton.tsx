import { OctagonX } from 'lucide-react'
import { useMachineStore } from '../machine/machineStore'

// ONE WAY TO STOP THAT ALWAYS WORKS, whatever is moving and whatever started it: a go-to or
// Safe-Z move is a jog, which the job box's Stop never covered, and the jog pad's cancel
// ignores programs and homing. It sits at the top of the Machine screen's right column, full
// width, right under the jog pad the hand is already on. It needs the link: it is no
// substitute for the machine's own E-stop. The same deep red in both themes: it is the one
// control that must look the same wherever it is met.
export default function StopButton({ className = '', wide = false }: { className?: string; wide?: boolean }) {
  const stopMotion = useMachineStore((s) => s.stopMotion)
  const connected = useMachineStore((s) => s.link === 'connected')
  const homing = useMachineStore((s) => s.position.state === 'Home')
  return (
    <button
      onClick={(e) => { e.stopPropagation(); stopMotion() }}
      disabled={!connected}
      title={!connected
        ? 'Not connected — use the machine\'s own E-stop or power switch'
        : homing
          ? 'Stop homing (soft reset — the machine will alarm)'
          : 'Stop all motion now (Esc): jogs and go-to moves cancel, a running job pauses (then Resume or Cancel)'}
      className={wide
        ? `w-full h-14 flex items-center justify-center gap-2.5 rounded-xl bg-[rgb(220_38_38)] hover:brightness-110 active:brightness-95 text-white text-[15px] font-bold tracking-wider disabled:opacity-40 disabled:hover:brightness-100 ${className}`
        : `w-16 h-16 flex flex-col items-center justify-center gap-0.5 rounded-xl shadow-lg bg-[rgb(220_38_38)] hover:brightness-110 text-white text-body font-bold tracking-wider disabled:opacity-40 ${className}`}>
      <OctagonX size={wide ? 22 : 24} />
      {wide
        ? <span className="flex flex-col items-start leading-tight">STOP<span className="text-[11px] font-medium tracking-normal opacity-80">Feed hold · Esc</span></span>
        : 'STOP'}
    </button>
  )
}
