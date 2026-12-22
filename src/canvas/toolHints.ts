// WHAT A CLICK DOES WITH A DRAWING TOOL, for the hint at the top of the canvas
// (canvas/CanvasHints): the one place it is said.
import { SCALE_LOCKED_SHAPES, type ShapeType } from '../shapes/shapeGenerators'

export function drawingHint(tool: string, fromCentre: boolean, penCurve?: string): string[] {
  if (tool === 'pen') return ['Click to add points', ...(penCurve === 'bezier' ? ['drag for a curve'] : []),
    'Shift: straight segment', 'click the first point to close', 'Esc to finish open']
  const size = fromCentre ? 'drag from the centre' : 'drag to size'
  if (tool === 'text') return [`Click where the text goes, or ${size}`, 'Esc to finish']
  if (SCALE_LOCKED_SHAPES.has(tool as ShapeType)) return ['Click to place at its size', 'Esc to finish']
  return [`Click to place, or ${size}`, 'Shift keeps proportions', 'Esc to finish']
}
