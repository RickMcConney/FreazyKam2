// Where the work zero goes, in the words of the Machine step's checklist and its Zero buttons.
import { rotaryZeroMM, type RotaryStock } from '../cam/rotary'
import type { OriginPosition } from '../cam/machineFrame'
import { fmtLen, type Units, type ZOrigin } from '../store/workpieceStore'

export function workZeroText(origin: OriginPosition, zOrigin: ZOrigin, rotary: RotaryStock | null, units: Units): { xy: string; z: string } {
  if (!rotary) return { xy: `${origin.replace('-', ' ')} of stock`, z: zOrigin === 'bottom' ? 'on the table, the stock bottom' : 'on the stock top' }
  const along = rotary.axis.toUpperCase(), cross = rotary.axis === 'x' ? 'Y' : 'X'
  return {
    xy: `${cross} on the centreline, ${along} ${fmtLen(rotaryZeroMM(rotary), units)} from the chuck end of the bar`,
    z: rotary.zZero === 'centre' ? 'on the centreline of the rotary' : 'on the surface of the bar',
  }
}
