import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown, ChevronUp,
  Shapes, Wrench, Square, Squircle, Circle, Ellipse, Hexagon,
  Star, Heart, Shield, Orbit, Grid3x3, Cog, Snail, Type, PenTool, Import, SquaresUnite,
  SquareSquare, PencilSparkles, LayoutGrid, Target, CircleDot, Layers, Box, RefreshCw, FileCode,
  X, Image as ImageIcon, Weight, Clock, VectorSquare, Group, TrainTrack,
  RulerDimensionLine, Webhook, Blocks, Package, Columns3, FlipHorizontal2, Link2,
} from 'lucide-react'
import { linkedOriginalOf } from '../tools/duplicateFollow'
import { TabsIcon, AlongPathIcon, FlutingIcon, WeldIcon } from './pathToolIcons'
import { SignIcon, SlotIcon, BoardIcon, EscapementIcon, FingerJointIcon, DovetailIcon, BowtieIcon } from './draw/shapeIcons'
import { usePathsStore, clearCorners, outerGroupOf, type ImportedPath } from '../store/pathsStore'
import { useToolpathStore, pathIdsOf, isSecondHalf, type AnyOperation } from '../store/toolpathStore'
import { useTabStore, type Tab } from '../store/tabStore'
import { useConstraintsStore } from '../store/constraintsStore'
import { constraintChains, constraintName, bodyKeyOf, type Constraint } from '../store/constraints'
import { useWorkpieceStore, fmtLen } from '../store/workpieceStore'
import { shapeDisplayName } from '../shapes/shapeGenerators'
import { useUIStore } from '../store/uiStore'
import { OP_TYPE_COLORS, PATH_COLOR } from '../colors'
import { InlayIcon } from './MachinePanel'
import { regenerateAffectedMany } from '../cam/regenerate'
import { isTilePinPath } from '../canvas/selectionUtils'
import type { DoubleSided } from '../cam/doubleSided'
import type { Tiling } from '../cam/tiling'
import { removeTiling } from '../tools/tilingRun'
import { removeBridges } from '../tools/bridgesRun'
import { forgetNest } from '../tools/nestRun'
import type { BridgeSet } from '../cam/bridges'
import { makeSingleSided } from '../tools/doubleSidedRun'

// The object strip docked under the 2D canvas: ONE CHIP PER THING IN THE
// DOCUMENT — every path (a group counts once), every clock, every operation —
// derived from the stores rather than from the event log.
//
// It used to be a history: one chip per recorded event, with a cursor to scrub.
// In practice a few paths get drawn and then moved and rearranged as they are
// cut, so the strip filled with Move chips and the objects were lost among
// them; and an edit to a gear regenerated its pinion, which the strip then
// showed as yet another entry rather than as the same pinion. Derived from the
// objects, an edit changes a chip instead of adding one, and a thing that has
// been deleted has no chip at all.
//
// The chips are a click target for editing, not a record of what happened, so
// nothing here moves the undo cursor — see the click handler.

type ChipIcon = React.ComponentType<{ size?: number; style?: React.CSSProperties }>

// Same icons as the shape panel (ShapePanel SHAPES) …
const SHAPE_ICONS: Record<string, ChipIcon> = {
  rectangle: Square, roundrect: Squircle, inroundrect: SignIcon, circle: Circle,
  ellipse: Ellipse, polygon: Hexagon, star: Star, heart: Heart, slot: SlotIcon,
  shield: Shield, spirograph: Orbit, maze: Grid3x3, board: BoardIcon, gear: Cog,
  cam: Snail, ratchet: Webhook, escapement: EscapementIcon, pendulum: Weight, track: TrainTrack, text: Type,
  box: Package, fingerjoint: FingerJointIcon, dovetail: DovetailIcon, bowtie: BowtieIcon,
}

// … and the CAM operations menu (MachinePanel AddOperationMenu)
const OP_ICONS: Record<string, ChipIcon> = {
  profile: Circle, trochoidal: RefreshCw, pocket: Target, drill: CircleDot,
  surface: Layers, vcarve: Star, inlay: InlayIcon, profile3d: Box, gcode: FileCode,
  photovcarve: ImageIcon, fluting: FlutingIcon,
}

// What a BATCH of operations is called. One operation carries its own name, which
// names the path it cuts; a batch cut several, so it is named for the kind of cut.
const OP_TYPE_NAMES: Record<string, string> = {
  profile: 'Profile', trochoidal: 'Trochoidal', pocket: 'Pocket', drill: 'Drill',
  surface: 'Surface', vcarve: 'V-Carve', inlay: 'Inlay', profile3d: '3D Profile',
  gcode: 'G-code', photovcarve: 'Photo V-Carve', fluting: 'Fluting',
}

const FAMILY_STYLE: Record<ObjectChip['family'], string> = {
  path: 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/40',
  clock: 'bg-teal-500/15 text-teal-600 dark:text-teal-400 border-teal-500/40',
  // Tabs and corner treatments belong TO a path — they follow it in the strip
  // and share a colour, so they read as attached rather than as things of their
  // own. They are still chips, because each carries parameters worth reopening.
  attached: 'bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-500/40',
  // Never seen in practice: every operation chip carries its type's colour, which wins
  // (see `chipTint`). Neutral rather than amber — amber is the tabs.
  op: 'bg-gray-500/15 text-gray-700 dark:text-neutral-300 border-gray-500/40',
}

/**
 * A CHIP IS TINTED WITH THE COLOUR ITS THING HAS ON THE CANVAS — the same rule as the
 * icons (colors.ts). A chip with a colour (a toolpath, tabs, a double-sided or tiled job)
 * takes its background and border from it; the TEXT stays neutral, because a yellow inlay
 * or a pale tab colour as text on a tinted ground does not read. A chip without one keeps
 * its family's style: a path chip is blue like the paths. Every toolpath chip used to be
 * amber with only its little icon in the toolpath's colour, so a pocket and a profile
 * looked alike and both looked like tabs.
 */
function chipTint(color: string | undefined): React.CSSProperties | undefined {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return undefined
  return { backgroundColor: `${color}26`, borderColor: `${color}73` }   // 15% and 45% alpha
}

interface ObjectChip {
  key: string
  label: string
  Icon: ChipIcon
  color?: string
  family: 'path' | 'clock' | 'attached' | 'op'
  /** Paths this chip stands for — a whole group, or one loose path. */
  pathIds: string[]
  /** Operations this chip stands for — a whole batch, or one lone operation. */
  opIds?: string[]
  clockId?: string
  /**
   * Which machine form this chip reopens: Tabs or Corners for the ones attached to a
   * path, or the Double-Sided / Tiling form for a job's chip.
   */
  form?: 'tabs' | 'nodeedit' | 'doublesided' | 'tiling' | 'nest'
  /** The nest this chip stands for (ImportedPath.nest) — what its × forgets. */
  nestId?: string
  /** The constraints this chip stands for — a whole CHAIN of them. */
  constraintIds?: string[]
  /** The generated path whose form this chip reopens, if it has one. */
  editPathId?: string
  /** What its × deletes when that is more than `pathIds`: a copied boolean's hidden
   *  operands, which have no chip of their own and must not be left behind. */
  deleteIds?: string[]
  /** The tooltip, when it should say more than the label. */
  title?: string
}

// How a path is drawn and named in the strip, matching how the same thing is
// drawn elsewhere in the app.
function pathVisual(p: ImportedPath): { label: string; Icon: ChipIcon; color?: string } {
  const def = p.definition
  if (def) {
    // NO TINT: what a generator leaves is an ordinary path, and a chip's colour is the
    // colour its thing has on the canvas — the icon says what made it.
    if (def.kind === 'boolean') return { label: 'Boolean', Icon: SquaresUnite }
    if (def.kind === 'offset') return { label: 'Offset', Icon: SquareSquare }
    if (def.kind === 'pattern') return { label: 'Pattern', Icon: LayoutGrid }
    if (def.kind === 'trace') return { label: 'Trace', Icon: PencilSparkles }
    if (def.kind === 'along') return { label: 'Text on Path', Icon: AlongPathIcon }
    if (def.kind === 'fill') return { label: 'Nest', Icon: Blocks }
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

// One chip per object, in document order, then one per operation in PROGRAM
// order. A group — a multi-part shape, an SVG import — is ONE chip: it is one
// thing to the user, and its parts are what the paths list is for.
export function buildChips(
  paths: ImportedPath[],
  ops: AnyOperation[],
  tabs: Tab[] = [],
  constraints: Constraint[] = [],
  units: 'mm' | 'in' = 'mm',
  // A double-sided or tiled job (cam/doubleSided, cam/tiling).
  jobs: { doubleSided?: DoubleSided | null; tiling?: Tiling | null; bridges?: BridgeSet | null } = {},
): ObjectChip[] {
  const out: ObjectChip[] = []
  const tabChips = tabChipIndex(tabs)

  // THE JOB COMES FIRST: one chip per double-sided or tiled job, which reopens its form
  // (where it is ended) and whose × ends it. Its holes AND their drilling are part of it —
  // both follow its settings and neither is edited on its own — so they are on its chip,
  // not chips of their own.
  const jobPathIds = new Set<string>()
  if (jobs.doubleSided) {
    const holes = paths.filter((p) => p.id === jobs.doubleSided!.dowelPathId || p.registration === 'dowel')
    for (const p of holes) jobPathIds.add(p.id)
    out.push({
      key: 'job:doublesided', label: 'Double-Sided', Icon: FlipHorizontal2, color: OP_TYPE_COLORS.doublesided,
      family: 'path', pathIds: holes.map((p) => p.id), form: 'doublesided',
    })
  }
  if (jobs.tiling) {
    const pins = paths.filter((p) => (jobs.tiling!.pinPathIds ?? []).includes(p.id) || isTilePinPath(p))
    for (const p of pins) jobPathIds.add(p.id)
    const n = jobs.tiling.seamsMM.length + 1
    out.push({
      key: 'job:tiling', label: `Tiling \u00d7${n}`, Icon: Columns3, color: OP_TYPE_COLORS.tiling,
      family: 'path', pathIds: pins.map((p) => p.id), form: 'tiling',
    })
  }

  // The sheet's HOLDING STRIPS (cam/bridges): one setting with parameters, so one chip. It selects
  // the parts they were placed through and reopens Tabs; its × takes them all away.
  if (jobs.bridges) {
    const on = new Set(paths.map((p) => p.id))
    const n = jobs.bridges.lines.length
    out.push({
      key: 'job:bridges', label: n === 1 ? 'Holding Strip' : `Strips \u00d7${n}`, Icon: TabsIcon,
      color: OP_TYPE_COLORS.tabs, family: 'attached',
      pathIds: jobs.bridges.pathIds.filter((id) => on.has(id)), form: 'tabs',
    })
  }

  // A NEST (ImportedPath.nest) is a setting over the SHEET, as the strips are — it arranged
  // a whole set of parts — so its chip stands with them at the head of the strip, not among
  // the parts it moved: after the first of them it read as something done to that one part.
  // One per nest, in the order their first parts come; it reopens the Nest form on those
  // parts with the settings it was run with, and its × forgets the nest.
  const nests = new Map<string, string[]>()
  for (const p of paths) {
    if (!p.nest) continue
    const m = nests.get(p.nest.id)
    if (m) m.push(p.id); else nests.set(p.nest.id, [p.id])
  }
  for (const [nest, ids] of nests) {
    out.push({
      key: `nest:${nest}`, label: `Nest \u00d7${ids.length}`, Icon: Blocks,
      family: 'attached', pathIds: ids, form: 'nest', nestId: nest,
    })
  }

  const seenGroup = new Set<string>()
  const seenClock = new Set<string>()
  const seenDef = new Set<string>()
  const seenUserGroup = new Set<string>()

  // A PATTERN'S ORIGINAL IS PART OF THE PATTERN. An 8-hole bolt circle is the
  // original and 7 copies, and the chip said "x7" and selected only the copies —
  // the hole the user drew stood apart as a chip of its own, as though it were
  // not one of the eight. So a pattern's chip carries its sources, counts them,
  // and stands where the original does. Only a LOOSE original folds in: one that
  // is already a thing of its own — inside a user group, a part of a multi-part
  // shape, the result of another generator, one of a multi-copy duplicate — keeps
  // its chip, and is still on the pattern's (selected and counted with it).
  const live = new Map(paths.map((p) => [p.id, p]))
  const patternSources = new Map<string, string[]>()
  const foldedInto = new Map<string, string>()
  for (const p of paths) {
    const def = p.definition
    if (def?.kind !== 'pattern' || patternSources.has(def.id)) continue
    const srcs = def.sourceIds.filter((id) => live.has(id) && !jobPathIds.has(id))
    patternSources.set(def.id, srcs)
    for (const id of srcs) {
      const s = live.get(id)!
      const loose = !outerGroupOf(s) && !s.groupId && !s.copyBatch && !s.definition
      if (loose && !foldedInto.has(id)) foldedInto.set(id, def.id)
    }
  }

  for (const p of paths) {
    if (jobPathIds.has(p.id)) continue
    // A FILL IS ONE CHIP however its copies are made up. Each copy is a part in
    // its own right — a multi-part shape with its own groupId, or a user group —
    // and either of those would otherwise give every copy a chip, thirty chips
    // all reopening the same fill. So the fill is asked about FIRST. The chip
    // stands for the original too: re-running the fill moves it as well.
    if (p.definition?.kind === 'fill') {
      const def = p.definition
      if (seenDef.has(def.id)) continue
      seenDef.add(def.id)
      const members = paths.filter((q) => q.definition?.id === def.id)
      // PARTS, not paths or objects: a part is often several of either (a plate
      // and the text inside it), so each copy's paths carry its copy number and
      // the count is of those. Copies made before the number existed fall back
      // to one per object. The original counts while it is still there.
      const copies = new Set(members.map((m) => (m.definition?.kind === 'fill' && m.definition.copy)
        || outerGroupOf(m) || m.groupId || m.id)).size
      const original = def.sourceIds.some((id) => paths.some((q) => q.id === id)) ? 1 : 0
      out.push({
        key: `def:${def.id}`, ...pathVisual(p),
        label: `Nest \u00d7${copies + original}`,
        family: 'path',
        pathIds: [...def.sourceIds.filter((id) => paths.some((q) => q.id === id)), ...members.map((m) => m.id)],
        editPathId: p.id,
      })
      // No tab or corner chips for the copies: they are the original's, copied
      // by the fill, and thirty of them would bury the strip. The original's own
      // chips stay with the original.
      continue
    }
    // A clock gets a chip of its own, at the position of its first part, which
    // reopens the designer on the spec every part carries. Its wheels keep
    // their own chips too — each is a separately editable shape.
    if (p.clockId && !seenClock.has(p.clockId)) {
      seenClock.add(p.clockId)
      out.push({ key: `clock:${p.clockId}`, label: 'Clock', Icon: Clock, family: 'clock', pathIds: [], clockId: p.clockId })
    }
    // A TILED JOB'S PIN HOLES ARE ONE CHIP (cam/tiling): a path per station, because each
    // is drilled by a different tile, but one set of holes kept in step with one setting.
    if (isTilePinPath(p)) {
      if (seenDef.has('tile-pins')) continue
      seenDef.add('tile-pins')
      const members = paths.filter(isTilePinPath)
      out.push({
        key: 'tile-pins', label: members.length === 1 ? 'Tile Pins' : `Tile Pins \u00d7${members.length}`,
        Icon: Columns3, color: OP_TYPE_COLORS.tiling, family: 'path', pathIds: members.map((m) => m.id),
      })
      continue
    }
    // ONE CHIP PER DUPLICATE CLICK (ImportedPath.copyBatch). Stamping a selection of
    // three shapes made three chips per click, and a few clicks buried the strip in
    // copies that were each one decision. So a click that copied SEVERAL things is one
    // chip standing for all of them; a click that copied ONE thing falls through to
    // that thing's own chip, so a stamped gear still reopens as a gear. Asked before
    // the user group and the shape group, which would otherwise split it.
    if (p.copyBatch) {
      const batch = p.copyBatch
      const members = paths.filter((q) => q.copyBatch === batch && !jobPathIds.has(q.id))
      // Counted over what is ON SCREEN: a copied boolean brings its hidden operands along,
      // and one boolean with two operands is still one thing copied.
      const things = new Set(members.filter((m) => !m.hidden).map((m) => outerGroupOf(m) ?? m.groupId ?? m.id))
      // Those hidden operands are the copy's machinery (they keep it a re-editable boolean),
      // not things the user made, so they get NO chip of their own — they belong to the
      // chip of what was copied, whose × takes them with it (`deleteIds`, below). The
      // ORIGINAL's operands keep their chips: the user drew those.
      if (p.hidden && things.size > 0) continue
      if (things.size > 1) {
        if (seenDef.has(`copy:${batch}`)) continue
        seenDef.add(`copy:${batch}`)
        out.push({
          key: `copy:${batch}`, ...pathVisual(p), label: `Copy ×${things.size}`,
          family: 'path', pathIds: members.map((m) => m.id),
        })
        for (const m of members) out.push(...attachedChips(m, tabChips, paths))
        continue
      }
    }
    // A user group is ONE thing — that is what grouping means — so it is one
    // chip standing for every member, at the position of the first. Its members'
    // own chips go while it lasts and come back when it is ungrouped.
    const ugroup = outerGroupOf(p)
    if (ugroup) {
      if (seenUserGroup.has(ugroup)) continue
      seenUserGroup.add(ugroup)
      // The OUTERMOST group only: an inner one is not a thing on its own until
      // the outer is ungrouped, at which point its chip appears.
      const members = paths.filter((q) => outerGroupOf(q) === ugroup)
      out.push({
        // The name the user gave the group (ImportedPath.groupLabels), else what it is.
        key: `ugroup:${ugroup}`, label: p.groupLabels?.[ugroup] ?? `Group \u00d7${members.length}`, Icon: Group,
        family: 'path', pathIds: members.map((m) => m.id),
      })
      for (const m of members) out.push(...attachedChips(m, tabChips, paths))
      continue
    }
    // ONE CHIP PER WELD, however many shapes it closed (ImportedPath.weldBatch). A shape
    // since grouped, or folded into a pattern as its original, is on that chip instead.
    if (p.weldBatch && !p.groupId && !defGroupId(p) && !foldedInto.has(p.id)) {
      const key = `weld:${p.weldBatch}`
      if (seenDef.has(key)) continue
      const members = paths.filter((q) => q.weldBatch === p.weldBatch && !q.groupId && !defGroupId(q)
        && !foldedInto.has(q.id) && !outerGroupOf(q) && !q.copyBatch && !jobPathIds.has(q.id))
      if (members.length > 1) {
        seenDef.add(key)
        out.push({ key, ...pathVisual(p), label: `Weld ×${members.length}`, family: 'path', pathIds: members.map((m) => m.id) })
        for (const m of members) out.push(...attachedChips(m, tabChips, paths))
        continue
      }
    }
    if (p.groupId) {
      if (seenGroup.has(p.groupId)) continue
      seenGroup.add(p.groupId)
      const members = paths.filter((q) => q.groupId === p.groupId)
      const editable = members.find((m) => m.definition && m.definition.kind !== 'duplicate')
      out.push({ key: p.groupId, ...pathVisual(p), family: 'path', pathIds: members.map((m) => m.id), editPathId: editable?.id })
      for (const m of members) out.push(...attachedChips(m, tabChips, paths))
    } else if (defGroupId(p) || foldedInto.has(p.id)) {
      // ONE CHIP PER GENERATOR CLICK, for the same reason a batch of operations
      // gets one: a pattern of six copies, or an offset of four selected paths,
      // is ONE set of parameters to go back and change — and the form edits the
      // whole set through the definition id every copy shares. Six chips said
      // there were six patterns to edit. A DUPLICATE is deliberately not grouped
      // (`defGroupId` excludes it): a copy is its own object from the moment it
      // is made, with no form behind it.
      const defId = defGroupId(p) ?? foldedInto.get(p.id)!
      if (seenDef.has(defId)) continue
      seenDef.add(defId)
      const made = paths.filter((q) => defGroupId(q) === defId)
      // A pattern's chip leads with its originals — see `foldedInto` above.
      const sources = patternSources.get(defId) ?? []
      const members = [...sources.map((id) => live.get(id)!), ...made]
      // What the chip LOOKS like is the generator's (a copy carries the definition;
      // an original folded in is just a circle), and a copy is what reopens the form.
      const lead = made[0] ?? p
      const vis = pathVisual(lead)
      out.push({
        key: `def:${defId}`, ...vis,
        // One path the user named goes by that name; a set keeps its kind and count.
        label: members.length === 1 ? (lead.nameIsCustom ? lead.name : vis.label) : `${vis.label} \u00d7${members.length}`,
        family: 'path', pathIds: members.map((m) => m.id), editPathId: lead.id,
      })
      // Tab and corner chips for what is ON this chip only — an original that kept
      // a chip of its own keeps them there.
      for (const m of members) if (foldedInto.get(m.id) === defId || defGroupId(m) === defId) out.push(...attachedChips(m, tabChips, paths))
    } else {
      out.push({
        key: p.id, ...pathVisual(p), ...(p.nameIsCustom ? { label: p.name } : {}), family: 'path', pathIds: [p.id],
        editPathId: undefined,
      })
      out.push(...attachedChips(p, tabChips, paths))
    }
  }

  // A copy's hidden operands go with the chip of the copy they belong to: deleting it
  // must not strand invisible paths that no longer have a chip to reach them by.
  const hiddenOfBatch = new Map<string, string[]>()
  for (const p of paths) {
    if (p.hidden && p.copyBatch && !jobPathIds.has(p.id)) {
      const l = hiddenOfBatch.get(p.copyBatch)
      if (l) l.push(p.id); else hiddenOfBatch.set(p.copyBatch, [p.id])
    }
  }
  if (hiddenOfBatch.size > 0) {
    const byId = new Map(paths.map((p) => [p.id, p]))
    for (const chip of out) {
      if (chip.family !== 'path') continue
      const extra = new Set<string>()
      for (const id of chip.pathIds) {
        const b = byId.get(id)?.copyBatch
        if (b && !byId.get(id)!.hidden) for (const h of hiddenOfBatch.get(b) ?? []) extra.add(h)
      }
      for (const id of chip.pathIds) extra.delete(id)
      if (extra.size > 0) chip.deleteIds = [...chip.pathIds, ...extra]
    }
  }

  // ONE CHIP PER CHAIN OF CONSTRAINTS, not one per constraint. A chain is what
  // the user built — a row of holes placed off a plate is one decision, however
  // many links it took — and one chip per link filled the strip with things that
  // all looked alike and all opened the same chain. Keyed by the chain's
  // smallest body key (see constraintChains), so the chip keeps its identity as
  // links are added to it rather than reading as a new object every time.
  for (const chain of constraintChains(paths, constraints)) {
    const live = chain.constraints.filter((c) => bodyOfChip(paths, c).length > 0)
    if (live.length === 0) continue
    out.push({
      key: `chain:${chain.key}`,
      label: live.length === 1 ? constraintLabel(live[0], units) : `Constraints ×${live.length}`,
      Icon: RulerDimensionLine, family: 'attached',
      pathIds: paths.filter((p) => chain.bodies.includes(bodyKeyOf(p, paths))).map((p) => p.id),
      constraintIds: live.map((c) => c.id),
    })
  }

  // ONE CHIP PER GENERATE CLICK, not per operation. Profiling five selected paths
  // makes five operations — the program has to say so, since each is its own run of
  // the tool — but it was ONE decision, and the forms already edit the whole batch
  // through `batchOf`. Five chips said otherwise: they read as five things to go and
  // change the depth on. Grouped exactly as `batchOf` groups (batchId AND type, so a
  // chip never spans two kinds of form), and drawn at the first member's position.
  const seenBatch = new Set<string>()
  for (const op of ops) {
    // A job's hole drilling is part of the job (tools/registrationOps keeps it in step),
    // so it is on the job's chip — edited in the job's form, not on a chip of its own.
    if (op.type === 'drill' && jobPathIds.has((op as { pathId?: string }).pathId ?? '')) continue
    const batchKey = op.batchId ? `${op.batchId}:${op.type}` : null
    if (!batchKey) {
      out.push({
        key: op.id, label: op.name, Icon: OP_ICONS[op.type] ?? Wrench,
        color: OP_TYPE_COLORS[op.type], family: 'op', pathIds: [], opIds: [op.id],
      })
      continue
    }
    if (seenBatch.has(batchKey)) continue
    seenBatch.add(batchKey)
    const members = ops.filter((o) => o.batchId === op.batchId && o.type === op.type)
    // A two-tool cut is two operations and one thing: two pockets, finished, are "Pocket ×2".
    const cuts = members.filter((o) => !isSecondHalf(o))
    out.push({
      key: `batch:${batchKey}`,
      label: cuts.length <= 1 ? (cuts[0] ?? op).name : `${OP_TYPE_NAMES[op.type] ?? op.type} ×${cuts.length}`,
      Icon: OP_ICONS[op.type] ?? Wrench,
      color: OP_TYPE_COLORS[op.type], family: 'op', pathIds: [],
      opIds: members.map((o) => o.id),
    })
  }

  // A LINKED COPY WEARS THE LINK ICON in place of its shape's (tools/duplicateFollow): it
  // changes when something ELSE is edited, and the strip is where that has to be visible
  // without selecting anything. The label stays what it is a copy of, and the shape's
  // icon comes back the moment it is unlinked or no longer matches its original. A chip
  // takes it only when EVERY shape on it is a linked copy — a group with one loose part
  // in it is not "a copy".
  for (const chip of out) {
    if (chip.family !== 'path' || chip.form || chip.nestId || chip.pathIds.length === 0) continue
    const members = chip.pathIds.flatMap((id) => { const p = live.get(id); return p && !p.hidden ? [p] : [] })
    if (members.length === 0) continue
    const origs = members.map((m) => linkedOriginalOf(paths, m))
    if (origs.some((o) => !o)) continue
    const names = [...new Set(origs.map((o) => o!.groupName ?? o!.name))]
    chip.Icon = Link2
    chip.title = `${chip.label} — linked to ${names.length === 1 ? names[0] : `${names.length} originals`}: changes when that is reshaped`
  }
  return out
}

// The paths ONE generator call produced share their definition's id (see
// ImportedPath.definition), which is exactly what a form's edit mode re-runs
// over — so they are one chip. A duplicate is excluded: it carries a definition
// only to record where it came from, and has no form to reopen.
function defGroupId(p: ImportedPath): string | null {
  const def = p.definition
  return def && def.kind !== 'duplicate' ? def.id : null
}

// The tabs, read once per build: how many each path has, and which BATCH it is in. One
// Apply over several paths is one chip, as one Generate is (`Tab.batchId`) — it was a chip
// per path, so tabbing a sheet of parts put hundreds in the strip. Counted up front: a
// filter per path was paths × tabs on every render.
interface TabChipIndex {
  count: Map<string, number>
  batchOf: Map<string, string>
  members: Map<string, string[]>
  drawn: Set<string>
}
function tabChipIndex(tabs: Tab[]): TabChipIndex {
  const count = new Map<string, number>()
  const batchOf = new Map<string, string>()
  const members = new Map<string, string[]>()
  for (const t of tabs) {
    count.set(t.pathId, (count.get(t.pathId) ?? 0) + 1)
    if (!t.batchId || batchOf.has(t.pathId)) continue
    batchOf.set(t.pathId, t.batchId)
    const m = members.get(t.batchId)
    if (m) m.push(t.pathId); else members.set(t.batchId, [t.pathId])
  }
  return { count, batchOf, members, drawn: new Set() }
}

// What is attached to one path: its holding tabs, its corner treatments. Each
// sits straight after the path it belongs to, so the strip reads as the thing
// and then what has been done to it. A batch of tabs sits after the FIRST of its
// paths in the strip, as a batch of operations is drawn at its first member.
function attachedChips(p: ImportedPath, tabs: TabChipIndex, paths: readonly ImportedPath[]): ObjectChip[] {
  const out: ObjectChip[] = []
  const n = tabs.count.get(p.id) ?? 0
  const batch = tabs.batchOf.get(p.id)
  const members = batch ? tabs.members.get(batch)! : []
  if (n > 0 && members.length > 1) {
    if (!tabs.drawn.has(batch!)) {
      tabs.drawn.add(batch!)
      out.push({
        key: `tabs:${batch}`, label: `Tabs on ${members.length} paths`, Icon: TabsIcon,
        color: OP_TYPE_COLORS.tabs, family: 'attached', pathIds: members, form: 'tabs',
      })
    }
  } else if (n > 0) out.push({
    key: `tabs:${p.id}`, label: n === 1 ? 'Tab' : `Tabs ×${n}`, Icon: TabsIcon,
    color: OP_TYPE_COLORS.tabs, family: 'attached', pathIds: [p.id], form: 'tabs',
  })
  // A LINKED COPY'S CORNERS ARE ITS ORIGINAL'S: Duplicate copied the recipe and the copy
  // follows every change to it, so they are edited on the original and the chip is the
  // original's. A chip per copy said there were that many treatments to change. Unlinked,
  // the copy's corners are its own again and so is the chip.
  const t = p.corners?.treatments.length ?? 0
  if (t > 0 && !linkedOriginalOf(paths, p)) out.push({
    // PATH_COLOR, as the Corners button wears (colors.ts): a treatment leaves an ordinary
    // path. The 'attached' family's purple matched nothing on the canvas.
    key: `corners:${p.id}`, label: t === 1 ? 'Corner' : `Corners ×${t}`, Icon: VectorSquare,
    color: PATH_COLOR, family: 'attached', pathIds: [p.id], form: 'nodeedit',
  })
  return out
}

function Chip({ chip, selected, compact, onDelete }: {
  chip: ObjectChip
  selected: boolean
  compact: boolean
  onDelete: (() => void) | null
}) {
  const { Icon, color } = chip
  // A toolpath chip lights its source paths up on the canvas while hovered, as a row of
  // the Toolpaths list does (`uiStore.hoverOpIds`, HoverHighlightLayer). The ref clears it
  // if the chip goes while the pointer is on it — a deleted op, a folded strip — since no
  // mouseleave comes then.
  const hovered = useRef(false)
  // A path chip lights its own paths the same way (`hoverPathIds`).
  const hover = (on: boolean) => {
    const ui = useUIStore.getState()
    if (chip.opIds) ui.setHoverOpIds(on ? chip.opIds : [])
    else if (chip.pathIds.length > 0) ui.setHoverPathIds(on ? chip.pathIds : [])
    else return
    hovered.current = on
  }
  useEffect(() => () => {
    if (!hovered.current) return
    useUIStore.getState().setHoverOpIds([])
    useUIStore.getState().setHoverPathIds([])
  }, [])
  return (
    <div
      data-key={chip.key}
      title={chip.title ?? chip.label}
      onMouseEnter={() => hover(true)}
      onMouseLeave={() => hover(false)}
      className={[
        'group relative flex items-center gap-1 px-1.5 h-6 rounded border text-[13px] whitespace-nowrap flex-shrink-0',
        chipTint(color) ? 'text-gray-700 dark:text-neutral-200' : FAMILY_STYLE[chip.family],
        selected ? 'ring-2 ring-blue-500' : '',
      ].join(' ')}
      style={chipTint(color)}
    >
      <Icon size={12} style={color ? { color } : undefined} />
      {!compact && <span className="max-w-[110px] truncate">{chip.label}</span>}
      {/* Deleting a chip now means deleting the THING — coherent in a way that
          removing one event from a history never was. Overlays the chip's right
          edge on hover so the layout never shifts. */}
      {onDelete && <button
        title={`Delete ${chip.label}`}
        onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); onDelete() }}
        className="absolute -top-1.5 -right-1.5 z-10 hidden group-hover:flex items-center justify-center w-4 h-4 rounded-full shadow-sm border border-gray-400 dark:border-neutral-400 bg-white dark:bg-neutral-800 text-gray-800 dark:text-neutral-100 hover:text-white hover:bg-red-500 hover:border-red-500"
      >
        <X size={10} />
      </button>}
    </div>
  )
}

export default function TimelinePanel() {
  const paths = usePathsStore((s) => s.paths)
  const selectedIds = usePathsStore((s) => s.selectedIds)
  const operations = useToolpathStore((s) => s.operations)
  const tabs = useTabStore((s) => s.tabs)
  const constraints = useConstraintsStore((s) => s.constraints)
  const units = useWorkpieceStore((s) => s.units)
  const doubleSided = useWorkpieceStore((s) => s.doubleSided)
  const tiling = useWorkpieceStore((s) => s.tiling)
  const bridges = useWorkpieceStore((s) => s.bridges)
  const timelineOpen = useUIStore((s) => s.timelineOpen)
  const setTimelineOpen = useUIStore((s) => s.setTimelineOpen)

  const chips = useMemo(
    () => buildChips(paths, operations, tabs, constraints, units, { doubleSided, tiling, bridges }),
    [paths, operations, tabs, constraints, units, doubleSided, tiling, bridges])

  const stripRef = useRef<HTMLDivElement>(null)
  const [stripW, setStripW] = useState(0)

  // Track the strip's width so chips can drop their labels before overflowing
  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const ro = new ResizeObserver(() => setStripW(strip.clientWidth))
    ro.observe(strip)
    setStripW(strip.clientWidth)
    return () => ro.disconnect()
  }, [timelineOpen])

  // Estimate the width of fully-labeled chips; when they wouldn't fit, ALL chips
  // collapse to icon-only (labels stay in the tooltips). Estimation (13px font ≈
  // 6.8px/char, labels truncate at 110px) rather than measurement keeps this
  // deterministic — no render-measure-rerender loop, no flip-flop at the boundary.
  const labeledW = chips.reduce((w, c) => w + 34 + Math.min(110, c.label.length * 6.8), 8)
  const compact = stripW > 0 && labeledW > stripW

  // Keep the newest chip in view as objects are added
  useEffect(() => {
    const strip = stripRef.current
    if (strip) strip.scrollLeft = strip.scrollWidth
  }, [chips.length])

  const chipAtX = (clientX: number): ObjectChip | null => {
    const strip = stripRef.current
    if (!strip) return null
    let best: string | null = null
    let bestDist = Infinity
    for (const el of strip.querySelectorAll<HTMLElement>('[data-key]')) {
      const r = el.getBoundingClientRect()
      if (clientX >= r.left && clientX <= r.right) { best = el.dataset.key!; bestDist = 0; break }
      const d = clientX < r.left ? r.left - clientX : clientX - r.right
      if (d < bestDist) { bestDist = d; best = el.dataset.key! }
    }
    return chips.find((c) => c.key === best) ?? null
  }

  // True when the pointer is over the strip's horizontal scrollbar (the area
  // below clientHeight) — those clicks must scroll, not select.
  const onScrollbar = (e: React.MouseEvent): boolean => {
    const strip = stripRef.current
    if (!strip) return false
    return e.clientY - strip.getBoundingClientRect().top > strip.clientHeight
  }

  // Clicking a chip selects the thing and opens the editor that made it. It does
  // NOT move the undo cursor: when adjusting an earlier object you want the
  // later ones still on screen as reference, and rewinding hid exactly those.
  const onStripMouseDown = (e: React.MouseEvent) => {
    if (onScrollbar(e)) return
    e.preventDefault()
    const chip = chipAtX(e.clientX)
    if (!chip) return
    const ui = useUIStore.getState()
    // Clear the draw tab first, whatever the chip turns out to be — then exactly
    // one branch below opens what that chip edits. Closing them one at a time at
    // each branch is what let the clock designer stay open over another chip.
    ui.closeDrawPanels()
    ui.setSidebarTab('draw')

    if (chip.opIds) {
      // Any member opens the form; it edits the whole batch through `batchOf`.
      // Select what that form edits — the paths of every member — for the same two
      // reasons the program strip does: the canvas shows which geometry the chip cuts,
      // and ProfileForm and DrillForm read their path list back out of the selection.
      const ops = useToolpathStore.getState().operations.filter((o) => chip.opIds!.includes(o.id))
      const live = new Set(usePathsStore.getState().paths.map((p) => p.id))
      const ids = [...new Set(ops.flatMap(pathIdsOf))].filter((id) => live.has(id))
      if (ids.length > 0) usePathsStore.getState().setSelectedIds(ids)
      ui.setRequestEditOpId(chip.opIds[0])
      return
    }
    if (chip.clockId) {
      // Reopens the designer on the spec the clock's parts carry, so a different
      // beat or tooth count can be tried on the SAME clock.
      ui.setClockEdit(chip.clockId)
      ui.setClockPanelOpen(true)
      return
    }
    if (chip.constraintIds) {
      // A constraint chip opens the CONSTRAIN TOOL, the way an operation chip
      // opens its form: the chip stands for a chain, and what you want on
      // reaching it is to see that chain drawn and to add to it or edit it.
      // The tool clears the selection itself (handles over a part swallow the
      // clicks it needs) and draws every constraint while it is on, so the whole
      // chain is on screen without anything being selected.
      // Which chain, so the panel lists it — the tool leaves the selection
      // empty, so `focusConstraintId` is how the section is told what to show.
      ui.setFocusConstraint(chip.constraintIds[0])
      ui.setActiveTool('constrain')
      ui.flashProperties()
      return
    }
    usePathsStore.getState().setSelectedIds(chip.pathIds)
    if (chip.form) {
      // Tabs and Corners edit the SELECTION, which the line above just set. A job's form
      // edits the job, and the selection shows its holes.
      // The Tabs form opens on the kind the chip stands for, not on whichever it was left on.
      if (chip.form === 'tabs') ui.setRequestTabsMode(chip.key === 'job:bridges' ? 'bridges' : 'tabs')
      ui.setRequestMachineForm(chip.form)
      return
    }
    if (chip.editPathId) {
      // A generated path (offset/pattern/boolean) reopens its generator form in
      // edit mode — change the parameters and the result is reworked in place.
      ui.setRequestEditPathId(chip.editPathId)
      return
    }
    // Everything else is edited in the properties panel — flash it so it is easy
    // to find.
    ui.flashProperties()
  }

  const deleterFor = (chip: ObjectChip): (() => void) | null => {
    // Deleting a batch chip deletes the whole batch — it is the one thing the chip
    // stands for, and one Generate click is what put all of it there.
    if (chip.opIds) return () => useToolpathStore.getState().deleteOperations(chip.opIds!)
    // A clock is five separate shapes; deleting it from one chip would be a much
    // bigger action than the chip looks, so it is left to the parts.
    if (chip.clockId) return null
    // Deleting an attached chip removes what it stands for, not the path: the
    // tabs go, or the corner treatments are undone back to the sharp outline.
    // Both change what the machine would cut, so both regenerate — the tabs
    // here, the corners inside the path edit clearCorners makes.
    if (chip.key === 'job:bridges') return removeBridges
    if (chip.form === 'tabs') return () => {
      useTabStore.getState().deleteTabsOf(chip.pathIds)
      regenerateAffectedMany(chip.pathIds)
    }
    if (chip.form === 'nodeedit') return () => clearCorners(chip.pathIds[0])
    // A nest's chip forgets the nest: the parts stay exactly where it put them.
    if (chip.nestId) return () => forgetNest(chip.nestId!)
    // A job's chip ENDS the job: its holes and their drilling go with it, the parts stay.
    if (chip.form === 'doublesided') return () => {
      const ds = useWorkpieceStore.getState().doubleSided
      if (ds) makeSingleSided(ds)
    }
    if (chip.form === 'tiling') return () => {
      const t = useWorkpieceStore.getState().tiling
      if (t) removeTiling(t)
    }
    // Deleting the chip releases the whole chain and leaves every part exactly
    // where it stands — nothing is cut differently, so nothing regenerates.
    if (chip.constraintIds) return () => useConstraintsStore.getState().deleteConstraints(chip.constraintIds!)
    return () => usePathsStore.getState().applyPathEdit({ deleteIds: chip.deleteIds ?? chip.pathIds, label: `Delete ${chip.label}` })
  }

  // Plain vertical wheel scrolls the strip horizontally — no need to aim for
  // the scrollbar at all (trackpad horizontal pans keep working natively).
  const onStripWheel = (e: React.WheelEvent) => {
    const strip = stripRef.current
    if (!strip) return
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) strip.scrollLeft += e.deltaY
  }

  if (!timelineOpen) {
    return (
      <div className="border-t border-gray-300 dark:border-neutral-700 bg-gray-200 dark:bg-neutral-800 flex-shrink-0 select-none">
        <button
          className="flex items-center gap-1 px-2 h-7 text-[13px] text-gray-600 dark:text-neutral-400 hover:text-gray-800 dark:hover:text-neutral-200"
          onClick={() => setTimelineOpen(true)}
          title="Show objects"
        >
          <ChevronUp size={13} />
          Objects{chips.length > 0 ? ` · ${chips.length}` : ''}
        </button>
      </div>
    )
  }

  const btnCls = 'p-1 rounded text-gray-600 dark:text-neutral-400 hover:text-gray-800 dark:hover:text-neutral-200 hover:bg-gray-300 dark:hover:bg-neutral-700 disabled:opacity-30 disabled:pointer-events-none'
  const selSet = new Set(selectedIds)

  return (
    <div className="border-t border-gray-300 dark:border-neutral-700 bg-gray-200 dark:bg-neutral-800 flex-shrink-0 select-none">
      <div className="flex items-center h-14 px-2 gap-1">
        {/* Mouse handling lives on the container so any point over the strip's
            full height targets the chip at that x position */}
        <div
          ref={stripRef}
          onMouseDown={onStripMouseDown}
          onWheel={onStripWheel}
          className="timeline-strip flex-1 flex items-center gap-1 overflow-x-auto px-1 min-w-0 h-full cursor-pointer"
        >
          {chips.length === 0 && (
            <span className="ml-1.5 text-[13px] text-gray-600 dark:text-neutral-400">
              Nothing yet — draw or import a path and it appears here.
            </span>
          )}
          {chips.map((chip) => (
            <Chip
              key={chip.key}
              chip={chip}
              selected={chip.pathIds.length > 0 && chip.pathIds.every((id) => selSet.has(id))}
              compact={compact}
              onDelete={deleterFor(chip)}
            />
          ))}
        </div>

        <span className="text-[13px] text-gray-600 dark:text-neutral-400 font-mono px-1 flex-shrink-0">
          {chips.length}
        </span>
        <button className={btnCls} title="Hide objects" onClick={() => setTimelineOpen(false)}>
          <ChevronDown size={14} />
        </button>
      </div>
    </div>
  )
}

/** The paths a constraint names, for dropping chains whose parts have gone. */
function bodyOfChip(paths: ImportedPath[], c: Constraint): string[] {
  return [c.from, c.to].flatMap((r) => r.kind === 'stock' ? [] : (paths.some((p) => p.id === r.id) ? [r.id] : []))
}

/**
 * A lone constraint's numbers, for the chip that stands for it.
 *
 * The numbers rather than a name, because a strip of chips all reading
 * "Constraint" is a strip of identical things to click — and the distance is
 * what the user is looking for anyway. Display units, like every other number
 * on screen.
 */
function constraintLabel(c: Constraint, units: 'mm' | 'in'): string {
  // Trailing zeros dropped in mm ("12 mm", not "12.0 mm") — a chip is short on room.
  const len = (mm: number) => units === 'in' ? fmtLen(mm, units) : `${+mm.toFixed(1)} mm`
  const bits: string[] = []
  if (c.mode === 'xy') {
    if (c.offsetXMM !== undefined) bits.push(`X${+c.offsetXMM.toFixed(1)}`)
    if (c.offsetYMM !== undefined) bits.push(`Y${+c.offsetYMM.toFixed(1)}`)
  } else {
    if (c.distanceMM !== undefined) bits.push(len(c.distanceMM))
    if (c.angleDeg !== undefined) bits.push(`${+c.angleDeg.toFixed(0)}\u00b0`)
  }
  return bits.length > 0 ? bits.join(' ') : constraintName(c)
}
