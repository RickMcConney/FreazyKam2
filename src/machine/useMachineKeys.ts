// THE MACHINE STEP'S KEYS (issue #13): the arrow keys jog in X and Y the way the jog pad's
// arrows point on the (turnable) map, Page Up / Page Down jog Z, each by the pad's current step; Esc is a feed hold while anything moves.
//
// One step per press: a held key's auto-repeat is ignored, so letting go never leaves a
// queue of jogs still to run. No jog from a text field (the console's ↑ / ↓ are its
// history), with a modifier held, or with anything open over the
// step (a sheet, a dialog, a menu — ui/layers). The controller refuses a jog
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
import { layerOpen } from '../ui/layers'
import { screenDirToWork, type MapRotation } from './mapRotation'

const MOVING = new Set(['Run', 'Jog'])

function inField(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null
  return !!el?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')
}

/** The screen direction of each arrow key: (right, up). */
const ARROW_DIR: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1],
}

/**
 * The jog a key asks for at these steps, or null for a key that is not a jog key. An arrow
 * moves the tool the way it points ON THE MAP, turned `rot`, exactly as the pad's arrow of
 * the same direction does (both go through screenDirToWork), so → and the pad's → button
 * always agree whatever the map's rotation.
 */
export function jogForKey(key: string, stepMM: number, stepZMM: number, rot: MapRotation = 0): JogMove | null {
  if (key === 'PageUp') return { z: stepZMM }
  if (key === 'PageDown') return { z: -stepZMM }
  const d = ARROW_DIR[key]
  if (!d) return null
  const w = screenDirToWork(d[0], d[1], rot)
  const move: JogMove = {}
  if (w.x) move.x = w.x * stepMM
  if (w.y) move.y = w.y * stepMM
  return move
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
      if (layerOpen()) return
      const units = useWorkpieceStore.getState().units
      const steps = JOG_STEPS_MM[units], stepsZ = JOG_STEPS_Z_MM[units]
      const move = jogForKey(e.key, steps[Math.min(m.jogStepIndex, steps.length - 1)], stepsZ[Math.min(m.jogStepIndexZ, stepsZ.length - 1)], m.mapRotation)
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
