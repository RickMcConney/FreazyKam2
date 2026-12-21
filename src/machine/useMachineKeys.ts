// THE MACHINE STEP'S KEYS (issue #13): the arrow keys jog X and Y, Page Up / Page Down jog
// Z, each by the jog pad's current step; Esc is a feed hold while anything moves.
//
// One step per press: a held key's auto-repeat is ignored, so letting go never leaves a
// queue of jogs still to run. No jog from a text field (the console's ↑ / ↓ are its
// history), with a modifier held, or with a dialog open. The controller refuses a jog
// outside Idle and Jog anyway; the pad's `canJog` rule is applied here too.
//
// Esc while the machine moves (a job, a jog, a go-to, a probe) is STOP, the feed hold, and
// wins over Esc's everyday job of closing things: it is listened for first and goes no
// further. Homing is left alone — it ignores a hold, and STOP's soft reset there would
// alarm, which a key pressed out of habit should not do.
import { useEffect } from 'react'
import { useMachineStore } from './machineStore'
import { JOG_STEPS_MM, JOG_STEPS_Z_MM, type JogMove } from './fluidnc/jog'
import { useWorkpieceStore } from '../store/workpieceStore'

const MOVING = new Set(['Run', 'Jog'])

function inField(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null
  return !!el?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')
}

/** The jog a key asks for at these steps, or null for a key that is not a jog key. */
export function jogForKey(key: string, stepMM: number, stepZMM: number): JogMove | null {
  switch (key) {
    case 'ArrowLeft': return { x: -stepMM }
    case 'ArrowRight': return { x: stepMM }
    case 'ArrowUp': return { y: stepMM }
    case 'ArrowDown': return { y: -stepMM }
    case 'PageUp': return { z: stepZMM }
    case 'PageDown': return { z: -stepZMM }
  }
  return null
}

export function useMachineKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const m = useMachineStore.getState()
      if (m.link !== 'connected') return
      const state = m.position.state
      if (e.key === 'Escape') {
        if (MOVING.has(state) || m.probing || m.macroRunning !== null) {
          e.preventDefault()
          e.stopImmediatePropagation()
          m.stopMotion()
        }
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || inField(e.target)) return
      if (document.querySelector('[role="dialog"], [role="menu"]')) return
      const units = useWorkpieceStore.getState().units
      const steps = JOG_STEPS_MM[units], stepsZ = JOG_STEPS_Z_MM[units]
      const move = jogForKey(e.key, steps[Math.min(m.jogStepIndex, steps.length - 1)], stepsZ[Math.min(m.jogStepIndexZ, stepsZ.length - 1)])
      if (!move) return
      e.preventDefault()
      if (e.repeat || !(state === 'Idle' || state === 'Jog')) return
      m.jog(move)
    }
    // Capture, so Esc's hold comes before any panel's or dialog's own Esc.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}
