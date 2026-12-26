import {
  Shapes, Square, Squircle, Circle, Ellipse, Hexagon, Star, Heart, Shield, Orbit, Grid3x3, Cog, Snail,
  Type, PenTool, Import, SquaresUnite, LayoutGrid, Image as ImageIcon, Weight, TrainTrack, Webhook, Package,
} from 'lucide-react'
import { AlongPathIcon, WeldIcon } from './pathToolIcons'
import { SignIcon, SlotIcon, BoardIcon, EscapementIcon, FingerJointIcon, DovetailIcon, BowtieIcon } from './draw/shapeIcons'
import type { ImportedPath } from '../store/pathsStore'
import { shapeDisplayName } from '../shapes/shapeGenerators'
import { PATH_TOOL_ICONS } from '../icons/registry'

export type ChipIcon = React.ComponentType<{ size?: number; style?: React.CSSProperties }>

// Same icons as the shape panel (ShapePanel SHAPES).
const SHAPE_ICONS: Record<string, ChipIcon> = {
  rectangle: Square, roundrect: Squircle, inroundrect: SignIcon, circle: Circle,
  ellipse: Ellipse, polygon: Hexagon, star: Star, heart: Heart, slot: SlotIcon,
  shield: Shield, spirograph: Orbit, maze: Grid3x3, board: BoardIcon, gear: Cog,
  cam: Snail, ratchet: Webhook, escapement: EscapementIcon, pendulum: Weight, track: TrainTrack, text: Type,
  box: Package, fingerjoint: FingerJointIcon, dovetail: DovetailIcon, bowtie: BowtieIcon,
}

// How a path is drawn and named wherever the app names one: the Objects list, the
// selection bar, the menus, the command palette.
export function pathVisual(p: ImportedPath): { label: string; Icon: ChipIcon; color?: string } {
  const def = p.definition
  if (def) {
    // NO TINT: what a generator leaves is an ordinary path, and a chip's colour is the
    // colour its thing has on the canvas — the icon says what made it.
    if (def.kind === 'boolean') return { label: 'Boolean', Icon: SquaresUnite }
    if (def.kind === 'offset') return { label: 'Offset', Icon: PATH_TOOL_ICONS.offset }
    if (def.kind === 'pattern') return { label: 'Pattern', Icon: LayoutGrid }
    if (def.kind === 'revolve') return { label: p.name, Icon: PATH_TOOL_ICONS.revolve }
    if (def.kind === 'trace') return { label: 'Trace', Icon: PATH_TOOL_ICONS.trace }
    if (def.kind === 'along') return { label: 'Text on Path', Icon: AlongPathIcon }
    if (def.kind === 'fill') return { label: 'Nest', Icon: PATH_TOOL_ICONS.nest }
    // A DUPLICATE reads as what it is a copy OF — a copied circle is a Circle, as a copied
    // boolean is a Boolean — so it falls through to the shape's own icon and name. The
    // definition is history (where it was copied from), not a kind of object.
  }
  if (p.shapeParams) {
    return {
      label: p.groupName ?? shapeDisplayName(p.shapeParams.type),
      Icon: SHAPE_ICONS[p.shapeParams.type] ?? Shapes,
    }
  }
  if (p.imageSrc) return { label: p.name, Icon: ImageIcon }
  if (p.weldBatch) return { label: p.name, Icon: WeldIcon }
  if (p.groupName) return { label: p.groupName, Icon: Import }
  if (p.id.startsWith('pen')) return { label: p.name, Icon: PenTool }
  return { label: p.name, Icon: Shapes }
}
