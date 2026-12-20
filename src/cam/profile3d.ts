import type { MotionSegment } from '../store/toolpathStore'
import { pushAll, maxCutRadiusMM, toolProfileHeightMM, ringsBBox, cornerRadiusMM } from './geom'
import type { Pt2 } from './pathFlattener'
import { inflatePathsD, unionD, FillRule, JoinType, EndType } from 'clipper2-ts'
import { perfLog } from '../debug'
import { ballDropCutter, flatDropCutter } from './dropCutter'
import { generateWaterline } from './waterline'
import { flatWaterlineSlicer } from './waterlineSlice'
import { stlToCnc } from './stlMapping'
import { tabStrips, raiseGridForTabs, meshWithTabs, type Profile3dTab } from './profile3dTabs'
import type { Tool, PassDirection } from '../store/toolStore'
import type { StlModelBounds } from '../importers/svgImporter'
import type { BBox } from '../canvas/selectionUtils'


/**
 * The depth a 3D Profile actually cuts to: its max depth, but never past the stock's bottom
 * — cut past it, the whole floor went into the table. No skin is left unasked: a smaller
 * max depth is how to ask for one.
 */
export function profile3dDepthMM(maxDepthMM: number, stockThicknessMM: number): number {
  return stockThicknessMM > 0 ? Math.min(maxDepthMM, stockThicknessMM) : maxDepthMM
}

/**
 * How the 3D view's model preview is placed so it shows what is CUT: its top sunk
 * `topMM` below the stock top as the cut sinks it (stlToCnc's `zOffsetMM`), and nothing
 * drawn below `depthMM`, where the cut stops — a model deeper than the cut otherwise poked
 * out through the bottom of the stock, and on a double-sided board through the carve on
 * the other face. Read from the first 3D Profile on that model; none, and the model is
 * shown whole with its top at the stock top.
 */
export function modelPreviewTrim(
  ops: readonly { type: string; visible?: boolean; pathId?: string; maxDepthMM?: number; modelTopMM?: number }[],
  pathId: string, stockThicknessMM: number,
): { topMM: number; depthMM: number } | null {
  const op = ops.find((o) => o.type === 'profile3d' && o.visible !== false && o.pathId === pathId)
  if (!op || op.maxDepthMM == null) return null
  return { topMM: op.modelTopMM ?? 0, depthMM: profile3dDepthMM(op.maxDepthMM, stockThicknessMM) }
}

/**
 * Whether a model sunk `modelTopMM` below the stock top lies wholly below a cut `depthMM`
 * deep. Then nothing of it is reached: the raster cuts one flat at the depth and the
 * waterline cuts nothing, so the job is refused rather than run.
 */
export function modelBelowCut(modelTopMM: number | undefined, depthMM: number): boolean {
  return (modelTopMM ?? 0) >= depthMM
}

export const MODEL_BELOW_CUT_MSG = 'Model Top Below Stock is at or below the depth cut — nothing of the model would be cut'

export interface Profile3dParams {
  stepoverPercent: number   // % of finishing tool diameter — spacing between passes
  /** How the finish is cut: scanlines, or constant-Z rings round the model. Unset: raster. */
  finishStrategy?: 'raster' | 'waterline'
  /** A flat end mill's waterline rings sliced off the mesh (default) or, false, traced on
   *  the sampled tip surface. */
  waterlineSlicer?: boolean
  rasterAngleDeg: number    // scan direction (raster only)
  maxDepthMM: number        // max cut depth below workpiece surface (positive value)
  roughingRadiusMM?: number        // set → generate roughing pass then rest-machining finish (the rougher's radius, ball or flat)
  roughingFlat?: boolean             // the rougher is a flat end mill, not a ball nose
  roughingCornerRadiusMM?: number    // the rougher is a bull nose with this corner radius
  roughingStepoverPercent?: number   // stepover % for roughing pass (XY spacing)
  roughingStepDownMM?: number        // axial depth per roughing pass
  roughingStockAllowanceMM?: number  // how much material to leave for finishing (default 0.3)
  roughingRasterAngleDeg?: number    // scan angle for roughing (defaults to rasterAngleDeg + 90)
  roughingToolId?: string            // toolId used in the toolChange segment marker
  finishingToolId?: string           // toolId used in the toolChange segment marker
  safeHeightMM?: number
  /** Machine rapid rate and the roughing tool's feeds — they price riding the surface from
   *  one run to the next against lifting over. Unset: 5000 mm/min, the finishing tool's. */
  rapidMmMin?: number
  /** The machine's Z rate, which every lift and drop is held to — on a hobby machine a
   *  tenth of the X/Y rate or less (400 against 4000 mm/min on an MPCNC), so a lift costs
   *  far more than its distance at the X/Y rapid. Unset: the X/Y rapid, as before. */
  rapidZMmMin?: number
  roughingXyFeedMmMin?: number
  roughingZFeedMmMin?: number
  /** How far below the stock top the model's highest point sits. Unset: at the top. */
  modelTopMM?: number
  /** Where the cut may go: closed rings in CNC mm, holes as further rings (even–odd). The
   *  tool's edge stays inside, and inside it the ground the model does not cover is a floor
   *  at the model's lowest point. Unset: the model's own box, and only the model. */
  boundaryRings?: Pt2[][]
  /** The boundary is the stock's own edge: nothing stands beyond it, so the tool may run
   *  past it by its radius and clear right to it, leaving no wall. */
  boundaryOpen?: boolean
  /** `boundaryRings` is the MODEL's own outline (a turned model's), not a drawn limit: each
   *  tool's centre may run its own radius past it, as past the box when there are no rings. */
  boundaryIsModel?: boolean
  /** The hand of the finish and of the roughing (`passHand`). Unset: 'mixed', the zigzag. */
  finishDirection?: PassDirection
  roughingDirection?: PassDirection
  /** The spindle turns anticlockwise seen from above (M4), which swaps climb and conventional. */
  spindleReverse?: boolean
  /** Ground whose tip height is within this of the stock top (Z0) counts as finished and is
   *  not cut, by either pass — a mesh's flat top is rarely flat to the micron. Unset or 0:
   *  only a tip at or above the stock top is skipped. */
  skipFlatTolMM?: number
  /** Enter stock on a slope along the cut that follows instead of straight down
   *  (`PassEmitter.rampEntries`), in the finish. Unset: plunge, as before this existed. */
  rampIn?: boolean
  /** The same for the roughing — a thin taper plunges happily where the rougher does not.
   *  Unset: as `rampIn`, which once set both, so an older op regenerates as it was. */
  roughingRampIn?: boolean
  /** Holding tabs on the model's outline (cam/profile3dTabs): added to the model, so every
   *  pass leaves them. */
  tabs?: Profile3dTab[]
}

/**
 * Which side of the feed a pass must keep the uncut stock on — the one rule the 2D profile
 * and pocket already follow (`profile.ts`: climb inside is CCW, climb outside is CW). With a
 * clockwise spindle (M3), CLIMB keeps the stock on the RIGHT of the feed and conventional on
 * the left; M4 swaps them. Null for 'mixed', which keeps no hand: the raster zigzags.
 *
 * Returns whether the stock goes on the right.
 */
export function passHand(dir: PassDirection | undefined, spindleReverse = false): boolean | null {
  if (!dir || dir === 'mixed') return null
  return (dir === 'climb') !== spindleReverse
}

// ─── Height map ───────────────────────────────────────────────────────────────
//
// The height map stores, for each grid cell (ix, iy), the maximum CNC Z of the STL
// surface ANYWHERE WITHIN THE CELL — the square of one cell's size centred on the node —
// not the height at the node itself. CNC Z = 0 at the workpiece top surface; negative
// values go into the material.
//
// The maximum over the cell, rather than a point sample, is what makes the finish
// gouge-free. A point sample under-reads any surface that rises between two nodes: at the
// foot of a steep wall the node sees the floor while the wall stands half a cell away, and
// the tool, told the wall is not there, cut 0.7 mm into it (6 mm ball, 30% stepover), and
// 0.1 mm into a 45° wall. Reading high instead can only lift the tool — it leaves at most
// about slope × half a cell of stock on a slope, and none on a flat.
//
// STL model space → CNC space: `stlToCnc` (stlMapping.ts), shared with the drop-cutter.

type P3 = [number, number, number]

// Clip a polygon to the half-space `sign·(p[axis] − bound) ≤ 0`, interpolating Z (and the
// other coordinate) along each cut edge — Sutherland–Hodgman, one plane.
function clipPlane(poly: P3[], axis: 0 | 1, bound: number, sign: 1 | -1): P3[] {
  const out: P3[] = []
  const n = poly.length
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n]
    const da = sign * (a[axis] - bound), db = sign * (b[axis] - bound)
    if (da <= 0) out.push(a)
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db)
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t])
    }
  }
  return out
}

export function buildHeightMap(
  positions: Float32Array,
  indices: Uint32Array | null,
  bounds: StlModelBounds,
  bbox: BBox,
  nx: number,
  ny: number,
  /** The grid's own extent when it is not the model's box, the depth of the model's top
   *  below the stock top, and what a cell no triangle covers reads as. */
  opts: { gridBox?: BBox; zOffsetMM?: number; fill?: number } = {},
): Float32Array {
  const G = opts.gridBox ?? bbox
  const map = stlToCnc(bounds, bbox, opts.zOffsetMM ?? 0)

  const cellX = G.width  / (nx - 1)
  const cellY = G.height / (ny - 1)
  const hx = cellX / 2, hy = cellY / 2

  const grid = new Float32Array(nx * ny).fill(-Infinity)

  function vertXYZ(idx: number): P3 {
    return [map.x(positions[idx * 3]), map.y(positions[idx * 3 + 1]), map.z(positions[idx * 3 + 2])]
  }

  const triCount = indices ? indices.length / 3 : positions.length / 9

  for (let t = 0; t < triCount; t++) {
    const i0 = indices ? indices[t * 3]     : t * 3
    const i1 = indices ? indices[t * 3 + 1] : t * 3 + 1
    const i2 = indices ? indices[t * 3 + 2] : t * 3 + 2
    const tri: P3[] = [vertXYZ(i0), vertXYZ(i1), vertXYZ(i2)]

    const tMinX = Math.min(tri[0][0], tri[1][0], tri[2][0])
    const tMaxX = Math.max(tri[0][0], tri[1][0], tri[2][0])
    const tMinY = Math.min(tri[0][1], tri[1][1], tri[2][1])
    const tMaxY = Math.max(tri[0][1], tri[1][1], tri[2][1])
    const tMaxZ = Math.max(tri[0][2], tri[1][2], tri[2][2])

    // Every node whose cell the triangle's footprint can touch.
    const ix0 = Math.max(0, Math.ceil((tMinX - hx - G.minX) / cellX))
    const ix1 = Math.min(nx - 1, Math.floor((tMaxX + hx - G.minX) / cellX))
    const iy0 = Math.max(0, Math.ceil((tMinY - hy - G.minY) / cellY))
    const iy1 = Math.min(ny - 1, Math.floor((tMaxY + hy - G.minY) / cellY))

    for (let iy = iy0; iy <= iy1; iy++) {
      const py = G.minY + iy * cellY
      // Clip to the cell's row once; each cell in the row then only clips in X.
      let row = clipPlane(tri, 1, py - hy, -1)
      if (row.length) row = clipPlane(row, 1, py + hy, 1)
      if (!row.length) continue
      for (let ix = ix0; ix <= ix1; ix++) {
        const idx = iy * nx + ix
        if (grid[idx] >= tMaxZ) continue   // nothing in this triangle can raise the cell
        const px = G.minX + ix * cellX
        let cellPoly = clipPlane(row, 0, px - hx, -1)
        if (cellPoly.length) cellPoly = clipPlane(cellPoly, 0, px + hx, 1)
        let z = -Infinity
        for (const p of cellPoly) if (p[2] > z) z = p[2]
        if (z > grid[idx]) grid[idx] = z
      }
    }
  }

  if (opts.fill !== undefined) for (let k = 0; k < grid.length; k++) if (grid[k] === -Infinity) grid[k] = opts.fill
  return grid
}

function clampNear(f: number, max: number): number {
  return f < 0 && f > -1e-9 ? 0 : f > max && f < max + 1e-9 ? max : f
}

// Bilinear interpolation. Returns null when outside the grid. The grids it reads are built
// with a `fill` (see generateProfile3d), so every node holds a height.
function sampleGrid(
  x: number, y: number,
  grid: Float32Array, nx: number, ny: number,
  minX: number, minY: number, cellX: number, cellY: number,
): number | null {
  // A point ON the box edge can come back a few ulps outside it from the raster's
  // rotation (a 90° raster's edge line is at x = −2e-15); that is the edge, not outside.
  const fx = clampNear((x - minX) / cellX, nx - 1)
  const fy = clampNear((y - minY) / cellY, ny - 1)
  if (fx < 0 || fx > nx - 1 || fy < 0 || fy > ny - 1) return null

  const ix = Math.min(Math.floor(fx), nx - 2)
  const iy = Math.min(Math.floor(fy), ny - 2)
  const tx = fx - ix, ty = fy - iy

  const h00 = grid[iy * nx + ix]
  const h10 = grid[iy * nx + (ix + 1)]
  const h01 = grid[(iy + 1) * nx + ix]
  const h11 = grid[(iy + 1) * nx + (ix + 1)]

  return h00 * (1 - tx) * (1 - ty) + h10 * tx * (1 - ty) +
         h01 * (1 - tx) * ty       + h11 * tx * ty
}

// ─── Gouge-free tool surface (morphological dilation) ────────────────────────
//
// For each grid cell (jx, jy) the raw height h gives the surface Z directly below
// the tool, but the tool can also collide with NEIGHBORING surface points if they
// are within its cutting radius.  The tool-TIP Z at (jx, jy) must therefore satisfy
//     tipZ >= h_neighbor − f(dist)     for every neighbor within reach,
// where f is the tool's own profile — how far above its tip the tool's surface sits
// at radial distance d (see the tool-profile note in geom.ts). For a ball nose that
// is R − √(R²−d²); a taper is its tip ball blended into its cone, which is why the
// same dilation carves either one.
//
// This is the 2D morphological dilation of the height map by the tool profile. The
// result is the "effective surface" — the gouge-free tool-TIP height. The pipeline
// is tip-referenced, so the emitted Z is just this effective surface (+ stock allowance);
// there is no extra ball-radius term (adding one would float the tool R above the stock).
//
// Computed on a downsampled grid (≤DILATE_MAX cells) for speed.

// The dilation kernel. `termAtDistSq` is added to a neighbour's height and the reach
// then subtracted — `eff = h + term − reach` — which is the shape `reach − f(d)`, i.e.
// the tool's tip when its flank rests on that neighbour. It is split that way rather
// than folded into one `−f(d)` term so the ball-nose case stays the exact expression
// (`h + √(R²−d²) − R`) this function computed before it took a profile at all; a
// re-association would be a sub-ULP change, but not a provably empty one.
export interface ToolKernel {
  reachMM: number
  termAtDistSq: (d2: number) => number
  /** A flat end mill: level across its whole radius, and a vertical wall at its rim. */
  flat?: boolean
}

export function ballKernel(radius: number): ToolKernel {
  const r2 = radius * radius
  return { reachMM: radius, termAtDistSq: (d2) => Math.sqrt(r2 - d2) }
}

/** A bull nose: flat out to `radius − corner`, then the corner's quarter-round. */
export function bullKernel(radius: number, corner: number): ToolKernel {
  const flat = radius - corner
  const c2 = corner * corner
  return {
    reachMM: radius,
    termAtDistSq: (d2) => {
      const e = Math.sqrt(d2) - flat
      return e <= 0 ? radius : radius - corner + Math.sqrt(Math.max(0, c2 - e * e))
    },
  }
}

/** A flat end mill of radius `radius`: its tip is its whole bottom, out to its rim. */
export function flatKernel(radius: number): ToolKernel {
  return { reachMM: radius, termAtDistSq: () => radius, flat: true }
}

function toolKernel(tool: Tool): ToolKernel {
  if (tool.type === 'ballnose') return ballKernel(tool.diameterMM / 2)
  if (tool.type === 'endmill') return flatKernel(tool.diameterMM / 2)
  const reachMM = maxCutRadiusMM(tool)
  return { reachMM, termAtDistSq: (d2) => reachMM - toolProfileHeightMM(tool, Math.sqrt(d2)) }
}

/**
 * The kernel, read as if every node's surface could be up to `lean` mm NEARER the tool
 * than the node — where that matters.
 *
 * A node holds the highest point in its cell (`buildHeightMap`), and that point can sit
 * anywhere in the cell: up to half a cell diagonal from the node. Where the tool's profile
 * is gentle that hardly moves the answer, and leaning on it everywhere DOUBLED the stock
 * left on every slope, so it was not done. But beside a near-vertical wall the tool
 * touches with the side of its ball (or the flank of a taper's cone), where its profile
 * is nearly vertical: half a cell sideways is most of a millimetre of height. A real
 * relief with a stepped ledge was cut 0.21 mm into the ledge's edge. So the lean is
 * applied by how steep the tool is at that distance — none up to 45°, all of it from
 * 63° (slope 2) on, in proportion between — which leaves the slopes the old trade-off
 * was about alone and keeps the surface continuous.
 */
function leanKernel(kernel: ToolKernel, lean: number): ToolKernel {
  if (!(lean > 0)) return kernel
  const reach = kernel.reachMM
  const f = (d: number) => reach - kernel.termAtDistSq(d * d)
  const step = Math.min(1e-3, reach / 1000)
  return {
    reachMM: reach,
    termAtDistSq: (d2) => {
      const d = Math.sqrt(d2)
      if (d < step) return kernel.termAtDistSq(d2)
      const slope = (f(d) - f(d - step)) / step
      if (!(slope > 1)) return kernel.termAtDistSq(d2)
      const dd = Math.max(0, d - lean * Math.min(1, slope - 1))
      return kernel.termAtDistSq(dd * dd)
    },
  }
}

/**
 * The grid a tool's surface is computed on, and its LEAN: how much wider than it is a tool
 * reads where its profile is steep — beside a vertical wall, by that much it never gets.
 */
function surfaceGrid(bbox: BBox, srcNX: number, srcNY: number, maxCells: number) {
  const scale = Math.max(1, Math.ceil(Math.max(srcNX, srcNY) / maxCells))
  const nx    = Math.ceil(srcNX / scale)
  const ny    = Math.ceil(srcNY / scale)
  const cellX = bbox.width  / Math.max(1, nx - 1)
  const cellY = bbox.height / Math.max(1, ny - 1)
  const srcCellX = bbox.width  / Math.max(1, srcNX - 1)
  const srcCellY = bbox.height / Math.max(1, srcNY - 1)
  // How far a coarse node's highest point can be from it: half its own cell, plus half a
  // source cell for the source node it came from.
  const lean = Math.hypot((cellX + (scale > 1 ? srcCellX : 0)) / 2, (cellY + (scale > 1 ? srcCellY : 0)) / 2)
    // …and how far the TOOL can be from the nodes it is read between: the surface is
    // interpolated in straight lines, and where the tool's rim drops off a vertical edge the
    // gouge-free surface has a cliff of its own, which a line across one cell passes under.
    + Math.hypot(cellX, cellY) / 2
  return { nx, ny, cellX, cellY, srcCellX, srcCellY, lean }
}

/** `srcGrid` must hold a height at every node — a `buildHeightMap` built with `fill`. */
function computeToolSurface(
  srcGrid: Float32Array, srcNX: number, srcNY: number,
  bbox: BBox, kernel: ToolKernel,
  maxCells = 750,  // cap grid resolution for speed; roughing uses 350, finishing uses 750
): ToolSurface {
  const { nx, ny, cellX, cellY, srcCellX, srcCellY, lean } = surfaceGrid(bbox, srcNX, srcNY, maxCells)
  const src = downsampleMax(srcGrid, srcNX, srcNY, srcCellX, srcCellY, nx, ny, cellX, cellY)
  const table = kernelTable(kernel, lean, cellX, cellY)
  const grid = dilate(src, nx, ny, table, kernel.reachMM)
  if (!kernel.flat) return { grid, nx, ny, cellX, cellY }
  return { grid, nx, ny, cellX, cellY, low: lowUnderTool(src, nx, ny, table) }
}

/**
 * The source grid downsampled to nx × ny, keeping each coarse node's MAX so no surface
 * peak is missed. Each source node goes to the coarse node nearest its POSITION: the two
 * grids both span the box edge to edge, so their spacings differ unless (srcN − 1) happens
 * to divide by the scale, and `round(ix / scale)` then drifts — up to half a source cell by
 * the far edge, which moved a steep wall under the tool and gouged a dome's foot 0.1 mm.
 */
function downsampleMax(
  srcGrid: Float32Array, srcNX: number, srcNY: number, srcCellX: number, srcCellY: number,
  nx: number, ny: number, cellX: number, cellY: number,
): Float32Array {
  const src = new Float32Array(nx * ny).fill(-Infinity)
  for (let iy = 0; iy < srcNY; iy++) {
    for (let ix = 0; ix < srcNX; ix++) {
      const v = srcGrid[iy * srcNX + ix]
      const di = Math.min(Math.round((ix * srcCellX) / cellX), nx - 1)
      const dj = Math.min(Math.round((iy * srcCellY) / cellY), ny - 1)
      const idx = dj * nx + di
      if (v > src[idx]) src[idx] = v
    }
  }
  return src
}

/** The tool's profile at every grid offset within its reach (NaN beyond), `kw` wide and
 *  centred on (rcX, rcY). */
interface KernelTable { kern: Float64Array; kw: number; rcX: number; rcY: number }

/**
 * The kernel depends only on the offset, so evaluate the profile ONCE per offset rather
 * than once per (cell, offset) pair — and the dilation's inner loop loses its sqrt. A flat
 * end mill's rim is a vertical wall: a high point just outside the rim's reach of its node,
 * but inside the rim of the cutter, would hit its side. So it reaches `lean` further — the
 * flat-tool form of `leanKernel`, which tilts nothing on a level profile.
 */
function kernelTable(kernel: ToolKernel, lean: number, cellX: number, cellY: number): KernelTable {
  // Every tool reaches `lean` past its rim, read there AS at its rim: a ball's equator and a
  // bull nose's rim are as vertical as an end mill's. Without it a bull nose run round the
  // outside of a box cut 1.25 mm into the box's top corner (src/cam/CLAUDE.md).
  const reachCut = kernel.reachMM + lean
  const r2  = reachCut * reachCut
  const rim2 = kernel.reachMM * kernel.reachMM
  const rcX = Math.ceil(reachCut / cellX) + 1
  const rcY = Math.ceil(reachCut / cellY) + 1
  const leaned = leanKernel(kernel, lean)
  const term = (d2: number) => leaned.termAtDistSq(Math.min(d2, rim2))
  const kw = 2 * rcX + 1
  const kern = new Float64Array(kw * (2 * rcY + 1))
  for (let dj = -rcY; dj <= rcY; dj++) {
    const dy = dj * cellY, dy2 = dy * dy
    for (let di = -rcX; di <= rcX; di++) {
      const dx = di * cellX
      const d2 = dx * dx + dy2
      kern[(dj + rcY) * kw + (di + rcX)] = d2 > r2 ? NaN : term(d2)
    }
  }
  return { kern, kw, rcX, rcY }
}

/** The dilation: for each surface node, push its minimum-required tip Z into the nodes
 *  within the tool's reach. */
function dilate(src: Float32Array, nx: number, ny: number, { kern, kw, rcX, rcY }: KernelTable, radius: number): Float32Array {
  const result = new Float32Array(nx * ny).fill(-Infinity)
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      const h = src[iy * nx + ix]
      const jxMin = Math.max(0, ix - rcX), jxMax = Math.min(nx - 1, ix + rcX)
      const jyMin = Math.max(0, iy - rcY), jyMax = Math.min(ny - 1, iy + rcY)
      for (let jy = jyMin; jy <= jyMax; jy++) {
        const kRow = (jy - iy + rcY) * kw + rcX - ix
        for (let jx = jxMin; jx <= jxMax; jx++) {
          // effective surface = the tool's tip when its flank rests on this neighbour
          const k = kern[kRow + jx]
          if (Number.isNaN(k)) continue   // outside the tool's reach
          const eff = h + k - radius
          const idx = jy * nx + jx
          if (eff > result[idx]) result[idx] = eff
        }
      }
    }
  }
  return result
}

/** The LOWEST surface under a flat end mill's bottom at each node: where that is level with
 *  the highest, the tool stands on a flat and its bottom finishes it. */
function lowUnderTool(src: Float32Array, nx: number, ny: number, { kern, kw, rcX, rcY }: KernelTable): Float32Array {
  const low = new Float32Array(nx * ny)
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      let m = Infinity
      const jxMin = Math.max(0, ix - rcX), jxMax = Math.min(nx - 1, ix + rcX)
      const jyMin = Math.max(0, iy - rcY), jyMax = Math.min(ny - 1, iy + rcY)
      for (let jy = jyMin; jy <= jyMax; jy++) {
        const kRow = (jy - iy + rcY) * kw + rcX - ix
        for (let jx = jxMin; jx <= jxMax; jx++) {
          if (Number.isNaN(kern[kRow + jx])) continue
          const h = src[jy * nx + jx]
          if (h < m) m = h
        }
      }
      low[iy * nx + ix] = m
    }
  }
  return low
}

// ─── The stock that is left ───────────────────────────────────────────────────
//
// An entry has to come down from safe height somewhere, and the only question is how far
// it may RAPID before it has to feed. Feeding all the way from safe height is always safe
// and was most of the run time — on a 15 mm relief, about 20 mm of every entry went down
// through air at plunge feed. So the passes that have already run are carved into a
// height map of the stock, and an entry rapids to just above what they left.
//
// The carve has to be an UPPER bound on the material everywhere, not just at its nodes,
// since a rapid into stock is a crash. Two things make it one. Every emitted cutting point
// q bounds the material by `tip(q) + f(|x − q|)`, because the tool stood there — so the
// minimum over the points it cut is a bound, and the straight moves between those points
// only remove more. And a node stands for every point within `e` (half a cell diagonal)
// of it, so each node takes the bound at the FARTHEST of those points: the tool is
// carved as if it were `e` narrower than it is. An entry then asks the same question in
// reverse with the entering tool, again leaning `e` the safe way.

/** How far above the stock the carve says is left an entry stops rapiding. */
const ENTRY_CLEARANCE_MM = 1
/** The steepest a ramped entry descends, and how often it may run its leg up and down to
 *  keep to that on a run too short for one pass. */
const ENTRY_RAMP_MAX_DEG = 10
const ENTRY_RAMP_MAX_TRIPS = 20
/** An entry taking less than this into stock is a plunge too small to ramp, and a run
 *  shorter than this has no length to ramp along. */
const ENTRY_RAMP_MIN_BITE_MM = 0.2
const ENTRY_RAMP_MIN_RUN_MM = 0.2
/** A ramp keeps to ground no steeper than this per mm across where it can: past it the cut is
 *  going down (or up) a wall of the model, and the ramp sinks as fast as the wall does. */
const ENTRY_RAMP_MAX_SLOPE = 1
/** The inner share of the tool whose stock an entry is judged to come down on. */
const ENTRY_RAMP_UNDER = 0.75
/** A ramp's feed, as a share of the cutting feed — the 2D operations' (`emitRampDescent`). */
const ENTRY_RAMP_FEED = 0.5
/** The longest ride over cleared ground, in tool radii, before a link lifts instead. A ride
 *  goes out as a G0 (`linksAsRapids`) at the cutting height with no clearance, following
 *  every rise and fall of the surface: across a whole relief that was a 249 mm rapid with
 *  hundreds of Z reversals, and a machine that drops a few Z steps on the way cuts straight
 *  through the part with it. Lifting is the move a hobby machine forgives. */
const MAX_TRAVEL_RIDE_RADII = 8
/** A ride whose height varies by no more than this is level, and may be as long as it likes. */
const LEVEL_RIDE_TOL_MM = 0.05

export class StockModel {
  readonly z: Float32Array
  readonly nx: number
  readonly ny: number
  readonly minX: number
  readonly minY: number
  readonly cell: number
  private readonly e: number
  /** Set by `countWorkInside`: 1 where a node is stock the cut is responsible for. */
  private work: Uint8Array | null = null

  constructor(bbox: BBox, marginMM: number) {
    // Matches the roughing surface's resolution — the bound is no finer than that anyway.
    this.cell = Math.max(0.2, Math.max(bbox.width, bbox.height) / 350)
    this.minX = bbox.minX - marginMM
    this.minY = bbox.minY - marginMM
    this.nx = Math.ceil((bbox.width + 2 * marginMM) / this.cell) + 1
    this.ny = Math.ceil((bbox.height + 2 * marginMM) / this.cell) + 1
    this.z = new Float32Array(this.nx * this.ny)   // Z = 0: the top of the stock
    this.e = this.cell * Math.SQRT1_2
  }

  /**
   * Mark everything outside `rings` (the stock's own outline) as air. The model starts as
   * solid stock over its whole box and margin, but past the stock's edge there never was
   * any — and an open boundary lets each tool run past that edge by its radius, the finish
   * a different distance from the roughing. The ball reached a sliver of that margin no
   * roughing carve had touched, read it as stock, and cut a few points of air past the edge
   * on EVERY raster row: each row then travelled across the cleared floor out to the
   * border and back instead of turning round where the model ended. A node counts as air
   * only when it is more than `e` outside, so the stock's edge itself stays stock.
   */
  clearOutside(rings: Pt2[][]): void {
    const grown = inflatePathsD(
      unionD(rings.filter((r) => r.length >= 3).map((r) => r.map(([x, y]) => ({ x, y }))), FillRule.EvenOdd),
      this.e, JoinType.Round, EndType.Polygon, 2, 4, 0.01,
    ).map((r) => r.map((p) => [p.x, p.y] as Pt2))
    if (!grown.length) return
    const inside = ringContainment(grown, 0.5)
    const { z, nx, ny, minX, minY, cell } = this
    for (let j = 0; j < ny; j++) {
      const y = minY + j * cell
      for (let i = 0; i < nx; i++) if (!inside(minX + i * cell, y)) z[j * nx + i] = -Infinity
    }
  }

  /**
   * Limit `stockAbove` — "is there still work here?" — to nodes more than `bandMM` (and at
   * least `e`) inside the boundary `rings`. Nodes at a boundary always answered yes,
   * whatever the roughing did. Beyond the line is the wall's own stock (or, past an open
   * stock edge, stock that never existed), which a node read `e` nearer than it stands
   * puts in the way of a ball whose edge only grazes the line. And just inside it the
   * roughing's carve stops short of the line its tool cut to — by `e`, which keeps it an
   * upper bound, and on a curve by the limit's arc tolerance and chords too. Every
   * finishing row that reached the boundary therefore found a point or two to cut there,
   * and rode across the cleared floor to it and back instead of turning round where the
   * model's work ended.
   *
   * At a WALL the band is the finishing tool's whole reach. No finishing centre may come
   * nearer the line than that, so for a node in the band the nearest any of them can get
   * is on the limit itself — which is exactly where the finish's lap of the boundary runs,
   * every time (`wallInto`, `always`). A row reaching in to it could only repeat the lap.
   * At an OPEN edge there is no lap — the ball runs past the edge instead — so the band is
   * only `e`. `clearTipZ` still reads every node: an entry must clear the wall.
   */
  countWorkInside(rings: Pt2[][], bandMM = 0): void {
    const inset = inflatePathsD(
      unionD(rings.filter((r) => r.length >= 3).map((r) => r.map(([x, y]) => ({ x, y }))), FillRule.EvenOdd),
      -Math.max(this.e, bandMM), JoinType.Round, EndType.Polygon, 2, 4, 0.01,
    ).map((r) => r.map((p) => [p.x, p.y] as Pt2))
    if (!inset.length) return
    const inside = ringContainment(inset, 0.5)
    const { nx, ny, minX, minY, cell } = this
    const work = new Uint8Array(nx * ny)
    for (let j = 0; j < ny; j++) {
      const y = minY + j * cell
      for (let i = 0; i < nx; i++) if (inside(minX + i * cell, y)) work[j * nx + i] = 1
    }
    this.work = work
  }

  /**
   * Lower the stock by every cutting point of `segs`, cut with `tool`: at each node the
   * tool's surface over it, `tip + reach − term(d²)` — narrowed by `e`, so the carve stays
   * an upper bound between the nodes. A flat end mill takes everything under its bottom
   * down to its tip exactly (its term is its reach, and `z + R − R` need not be `z`).
   */
  carve(segs: MotionSegment[], tool: ToolKernel): void {
    const { z, nx, ny, minX, minY, cell, e } = this
    const R = tool.reachMM
    const reach = R - e
    if (reach <= 0) return
    const rc = Math.ceil(reach / cell)
    for (const s of segs) {
      if (s.rapid) continue
      const cx = (s.x - minX) / cell, cy = (s.y - minY) / cell
      const i0 = Math.max(0, Math.ceil(cx - rc)), i1 = Math.min(nx - 1, Math.floor(cx + rc))
      const j0 = Math.max(0, Math.ceil(cy - rc)), j1 = Math.min(ny - 1, Math.floor(cy + rc))
      for (let j = j0; j <= j1; j++) {
        const dy = (j - cy) * cell
        for (let i = i0; i <= i1; i++) {
          const dx = (i - cx) * cell
          const d = Math.sqrt(dx * dx + dy * dy) + e
          if (d >= R) continue
          const top = tool.flat ? s.z : s.z + R - tool.termAtDistSq(d * d)
          const k = j * nx + i
          if (top < z[k]) z[k] = top
        }
      }
    }
  }

  /** Whether `tool` at (x, y) with its tip at `level` would touch stock left — that is,
   *  `clearTipZ(x, y, tool) > level` — answered at the first node that says so. */
  stockAbove(x: number, y: number, tool: ToolKernel, level: number): boolean {
    return this.highestNeed(x, y, tool, level, true) > level
  }

  /** The lowest tip height at (x, y) that `tool` is clear of every bit of stock left. */
  clearTipZ(x: number, y: number, tool: ToolKernel): number {
    return this.highestNeed(x, y, tool, Infinity)
  }

  /** `clearTipZ` over the inner part of the tool only (`share` of its reach): how high the
   *  stock it would come down ON stands, leaving out what it only passes beside. The whole
   *  tool reads a wall it stands next to, whose nodes lean toward it, as stock under it. */
  stockUnderZ(x: number, y: number, tool: ToolKernel, share: number): number {
    // `highestNeed` reads every node within `e` beyond the reach it is given (a node stands
    // for the ground that near it), so the reach is taken `e` short: the inner share stays
    // the inner share. Given in full it was the inner 93% of a 6 mm end mill on the gnome's
    // 0.78 mm cells, which took in a wall the tool stood beside and started the ramp at
    // the stock top over ground cut 7 mm down: twenty trips through the air.
    return this.highestNeed(x, y, tool, Infinity, false, Math.max(0, share * tool.reachMM - this.e))
  }

  /** The highest tip height any stock node under `tool` at (x, y) asks for — or the first
   *  one found above `stopAbove`, which settles a yes/no question as soon as it can. */
  private highestNeed(x: number, y: number, tool: ToolKernel, stopAbove: number, workOnly = false, reach = tool.reachMM): number {
    const { z, nx, ny, minX, minY, cell, e } = this
    const work = workOnly ? this.work : null
    const rc = Math.ceil((reach + e) / cell)
    const cx = (x - minX) / cell, cy = (y - minY) / cell
    const i0 = Math.max(0, Math.ceil(cx - rc)), i1 = Math.min(nx - 1, Math.floor(cx + rc))
    const j0 = Math.max(0, Math.ceil(cy - rc)), j1 = Math.min(ny - 1, Math.floor(cy + rc))
    let need = -Infinity
    for (let j = j0; j <= j1; j++) {
      const dy = (j - cy) * cell
      for (let i = i0; i <= i1; i++) {
        const dx = (i - cx) * cell
        const d = Math.max(0, Math.sqrt(dx * dx + dy * dy) - e)
        if (d > reach) continue
        if (work && !work[j * nx + i]) continue
        // The tool's surface sits `reach − term` above its tip at distance d.
        const v = z[j * nx + i] - (tool.reachMM - tool.termAtDistSq(d * d))
        if (v > need) { need = v; if (need > stopAbove) return need }
      }
    }
    return need
  }
}

// ─── Step-down roughing ───────────────────────────────────────────────────────
//
// Runs the raster algorithm at increasing depth limits (stepDownMM per pass).
// Each pass follows the 3D surface, clamped at the current maximum depth.

function roughLevels(
  rough: RoughPlan,
  pass: PassSetup,
  maxDepthMM: number,
  /** The model's depth read off the raw height map, not the dilated surface — dilation
   *  artefacts would count as extra passes. */
  rawMaxDepthMM: number,
  stock: StockModel,
  /** A level's emitter, cutting to `depthMM` and entering onto `stock`. */
  emitter: (pass: PassSetup, depthMM: number, allowanceMM: number, motion: RasterMotion) => PassEmitter,
  motion: Omit<RasterMotion, 'stock' | 'enter' | 'xyFeedMmMin' | 'zFeedMmMin'>,
): MotionSegment[] {
  const effectiveMaxDepth = Math.min(rawMaxDepthMM, maxDepthMM)
  // Floored like `zPasses`: a step of 0 made this Infinity and the loop below unbounded.
  const stepDownMM = rough.stepDownMM >= 0.01 ? rough.stepDownMM : 0.01
  const numPasses = Math.ceil(effectiveMaxDepth / stepDownMM)

  perfLog(`[profile3d] roughing: ${numPasses} passes, effectiveMaxDepth=${effectiveMaxDepth.toFixed(2)}mm, stepDown=${stepDownMM}mm, stock=${rough.stockMM}mm`)

  const levelMotion: RasterMotion = { ...motion, xyFeedMmMin: rough.xyFeedMmMin, zFeedMmMin: rough.zFeedMmMin, enter: rough.kernel, stock }
  const segs: MotionSegment[] = []
  for (let n = 1; n <= numPasses; n++) {
    const passDepth   = Math.min(n * stepDownMM, effectiveMaxDepth)
    const prevDepthMM = (n - 1) * stepDownMM   // skip areas already cut in previous pass
    const em = emitter(pass, passDepth, rough.stockMM, levelMotion)
    if (rough.kernel.flat) em.flatFloorDepthMM = maxDepthMM
    rasterInto(em, rough.stepMM, rough.angleDeg, prevDepthMM, rough.hand)
    wallInto(em, pass.area.wall ?? [], prevDepthMM, false, rough.hand)
    const level = em.done()
    // Carved after the level, never during it: an entry is judged against the stock
    // before its own level started, which can only read high.
    stock.carve(level, rough.kernel)
    pushAll(segs, level)
  }

  return segs
}

// ─── Moving between cuts ──────────────────────────────────────────────────────
//
// A raster is a set of runs laid onto the gouge-free grid; this is how it gets from one
// run to the next.
//
// LINKING. The gouge-free grid holds the lowest safe tip height at EVERY point, not just
// on the runs — so a move between two runs that follows that grid is gouge-free by the
// same construction as the cut itself. Each run is therefore joined to the next by
// riding the surface whenever that is quicker than lifting to safe height, crossing, and
// coming back down; the comparison is in seconds, like `travelBeatsLift` in the 2D
// router. A ride over ground an earlier roughing level cleared is marked `travel` — the
// tool runs in the groove that level cut. It never rides out of the boundary: that is
// lifted over. (Ground the model does not cover, holes through it included, is a floor at
// its lowest point, ridden like any other surface.)
//
// ENTRIES rapid down to just above the stock earlier passes left (`StockModel`) and feed
// only the rest of the way.

interface ToolSurface {
  grid: Float32Array; nx: number; ny: number; cellX: number; cellY: number
  /** A flat end mill's: the lowest surface under its bottom at each node. */
  low?: Float32Array
}

/** Where the tool centre may go, when that is not simply the surface's own box. */
interface CutArea {
  box: BBox
  inside: (x: number, y: number) => boolean
  /** The limit itself, where it stands against a wall of stock — outers anticlockwise. */
  wall?: Pt2[][]
  /** The limit, always — where the tool centre may go. */
  limit: Pt2[][]
}

interface RasterMotion {
  safeZ: number
  /** Feeds that price a link against a lift. */
  xyFeedMmMin: number
  zFeedMmMin: number
  rapidMmMin: number
  /** Z's own rate, for the up and down of a lift. */
  rapidZMmMin: number
  /** The tool coming down at an entry, and what earlier passes left for it to come down
   *  onto — null when nothing has cut yet (the stock top, Z = 0). */
  enter: ToolKernel
  stock: StockModel | null
  /** How far along the cut a ramped entry runs out before it comes back; unset, plunge. */
  rampLegMM?: number
}

const TRAVEL_FEED_FACTOR = 2.5   // as gcode.ts writes a `travel` move
/** How far above a feed move's straight line the surface may stand at its middle before
 *  the move is bent up over it (`PassEmitter.chordGuard`), and how many times a move is
 *  halved looking for where it is clear. */
const CHORD_GUARD_TOL_MM = 0.002
const CHORD_GUARD_DEPTH = 6
/** A feed move rising or falling more than this per mm across is taken as a cliff and made
 *  a step (`PassEmitter.emit`). */
const CHORD_GUARD_STEEP = 2
/** How far apart the highest and lowest surface under a flat end mill may be for it to be
 *  standing on a flat. */
const FLAT_FLOOR_TOL_MM = 0.01
/** A finishing cut that would take less than this off the stock the roughing left is
 *  not made. */
const REST_TOL_MM = 0.01
const MAX_LINK_GAP_CELLS = 2
/** How much further than its radius a tool read exactly may run past a model's box (boundary
 *  "model"), so it comes down beside a vertical side the model runs out to. The limit's
 *  corners are chords, 0.03 mm inside the arc at most; 0.05 keeps them clear of the box's
 *  corner. A tool read off the grid gets its grid's `lean` on top. */
const MODEL_LEAD_MM = 0.05
/** The most lead any tool gets: the bound the grids are laid out on before their lean is
 *  known. Past it a grid tool stops short of a vertical side — stock left, never cut. */
const MAX_MODEL_LEAD_MM = 2

/** `path` without the points a straight stretch does not need: a row is sampled every
 *  fraction of a cell, and a ramp runs over it at least twice. */
function straightened<P extends { x: number; y: number; z: number }>(path: P[]): P[] {
  const out = [path[0]]
  for (let i = 1; i < path.length - 1; i++) {
    const a = out[out.length - 1], b = path[i], c = path[i + 1]
    const ux = c.x - a.x, uy = c.y - a.y, uz = c.z - a.z, vx = b.x - a.x, vy = b.y - a.y, vz = b.z - a.z
    const L2 = ux * ux + uy * uy + uz * uz
    const t = L2 > 0 ? (ux * vx + uy * vy + uz * vz) / L2 : -1
    if (t < 0 || t > 1 || Math.hypot(vx - t * ux, vy - t * uy, vz - t * uz) > 1e-5) out.push(b)
  }
  out.push(path[path.length - 1])
  return out
}

/** One pass's motion: its cuts, the links between them, and the entries where a link
 *  does not pay. */
class PassEmitter {
  readonly segs: MotionSegment[] = []
  /** The tool's position while it is down; null = up at safe height. */
  at: { x: number; y: number; z: number } | null = null
  /** Spacing of the samples a cut or a link takes of the grid. */
  readonly sampleStep: number
  readonly surf: ToolSurface
  readonly bbox: BBox
  /** The box the raster scans, and whether the tool centre may stand at a point. */
  readonly scanBox: BBox
  readonly inside: (x: number, y: number) => boolean
  /** The tool-centre limit, where the boundary has one: a link the straight line would take
   *  out of the boundary may walk along it instead (`walkPath`). */
  private readonly limit: Pt2[][]

  constructor(
    surf: ToolSurface, bbox: BBox,
    private readonly maxDepthMM: number,
    private readonly stockAllowanceMM: number,
    private readonly motion: RasterMotion,
    /** Where set, cuts and links read the surface exactly (`ballDropCutter`). */
    private readonly exact?: (x: number, y: number) => number | null,
    area?: CutArea,
  ) {
    this.surf = surf
    this.bbox = bbox
    this.scanBox = area?.box ?? bbox
    this.inside = area?.inside ?? (() => true)
    this.limit = area?.limit ?? []
    this.sampleStep = Math.min(surf.cellX, surf.cellY) * 0.5
  }

  // How the surface is read. Two sources — the gouge-free grid, and the exact surface where
  // the pass has one — each either inside the boundary only or anywhere, all turned into a
  // tip height by the one rule in `tip`.

  /** The grid's surface height at (x, y), boundary or not; null off the grid. */
  private gridZ(x: number, y: number): number | null {
    const { grid, nx, ny, cellX, cellY } = this.surf
    return sampleGrid(x, y, grid, nx, ny, this.bbox.minX, this.bbox.minY, cellX, cellY)
  }

  /** The best surface height the pass has at (x, y): exact where given, else the grid. */
  bestZ(x: number, y: number): number | null {
    return this.exact ? this.exact(x, y) : this.gridZ(x, y)
  }

  /** The tip height over surface `h`: no deeper than the max depth, plus the allowance. */
  private tip(x: number, y: number, h: number | null): number | null {
    return h === null ? null : Math.max(h, -this.maxDepthMM) + this.allowanceAt(x, y, h)
  }

  /** The grid's surface height under (x, y) — null outside the boundary. */
  surfaceZ(x: number, y: number): number | null {
    return this.inside(x, y) ? this.gridZ(x, y) : null
  }

  /** The tip height a cut at (x, y) follows, read off the grid; null outside the boundary. */
  tipZ(x: number, y: number): number | null {
    return this.tip(x, y, this.surfaceZ(x, y))
  }

  /** The stock top (Z0), less `skipFlatTolMM`. A tip at or above it takes nothing, so the
   *  raster, the wall lap and the waterline treat it as a gap — as they treat ground an
   *  earlier level cleared — and the link lifts and rapids over it when that is quicker.
   *  Null: no check. */
  airAboveZ: number | null = null

  /** Whether a tip at `z` is in the air above the stock (`airAboveZ`). */
  inAir(z: number): boolean {
    return this.airAboveZ !== null && z >= this.airAboveZ - 1e-6
  }

  /** The model's final depth — set for a flat end mill's roughing, which then leaves no
   *  allowance on a flat: its bottom is the best finish a level surface can have. */
  flatFloorDepthMM: number | null = null

  /** The stock allowance at (x, y), where the surface under the tool is `h` — exact where
   *  the pass has it, against the grid's `low`. */
  private allowanceAt(x: number, y: number, h: number): number {
    const low = this.surf.low
    if (!low || this.flatFloorDepthMM === null) return this.stockAllowanceMM
    const { nx, ny, cellX, cellY } = this.surf
    const l = sampleGrid(x, y, low, nx, ny, this.bbox.minX, this.bbox.minY, cellX, cellY)
    if (l === null) return this.stockAllowanceMM
    const D = -this.flatFloorDepthMM
    return Math.max(h, D) - Math.max(l, D) <= FLAT_FLOOR_TOL_MM ? 0 : this.stockAllowanceMM
  }

  /** Set for a finish after roughing: the stock the roughing left, and the finishing tool. */
  rest: { stock: StockModel; tool: ToolKernel } | null = null

  /** Whether a cut at (x, y, z) takes anything — false where the roughing already left the
   *  stock there within REST_TOL_MM of it (a flat an end mill finished). */
  needsCut(x: number, y: number, z: number): boolean {
    return !this.rest || this.rest.stock.stockAbove(x, y, this.rest.tool, z + REST_TOL_MM)
  }

  /** `tipZ`, read exactly where the pass was given an exact surface. */
  exactTipZ(x: number, y: number): number | null {
    return this.inside(x, y) ? this.tip(x, y, this.bestZ(x, y)) : null
  }

  get allowanceMM(): number { return this.stockAllowanceMM }

  /** The radius of the tool this pass cuts with. */
  get toolReachMM(): number { return this.motion.enter.reachMM }

  /** `exactTipZ` on the limit itself, which a containment test may read either way. */
  edgeTipZ(x: number, y: number): number | null {
    return this.tip(x, y, this.bestZ(x, y))
  }

  // How low an entry at (x, y, z) may rapid before it feeds.
  /**
   * Bend every feed move up over the surface wherever it stands above the move's straight
   * line. Set for a FLAT END MILL read exactly: its surface is a cliff at every wall (the
   * rim is over the wall's top or it is not), so a move between two points that are each
   * clear — a step down from one waterline ring to the next, a ride over the top, a lap —
   * could still cut the corner off the cliff between them: up to 0.1 mm into the side of
   * the rosette's petals, 1.2 mm deep. A ball's surface is continuous, and its moves are
   * left as they are.
   *
   * Each move's middle is read; where the surface stands above it a point is put there, at
   * the surface, and both halves are checked again. Where a cliff is still between two
   * points after CHORD_GUARD_DEPTH halvings, the last little chord becomes a step — up at
   * the low end, across at the higher height (and down) — so nothing is left to chance at
   * the wall. Points are only ever ADDED, and only above the move: never a gouge, and
   * never deeper into stock.
   *
   * The middle alone cannot find a cliff near one END: a raster row climbing a 6 mm wall in
   * one 0.15 mm step read the floor at its middle, found the move above it, and cut into
   * the wall over the last eighth. So a move steeper than CHORD_GUARD_STEEP is a step from
   * the start — straight up and then across, or across and then straight down — and only
   * its level part is checked for anything standing higher. On a steep but smooth surface
   * that leaves at most a sliver one sample wide, never a cut.
   */
  chordGuard = false

  /** Push a move, bent over the surface first when `chordGuard` asks. */
  private emit(seg: MotionSegment): void {
    const p = this.segs[this.segs.length - 1]
    if (this.chordGuard && p && !seg.rapid) {
      const travel = !!seg.travel
      const dz = seg.z - p.z
      if (Math.abs(dz) > CHORD_GUARD_STEEP * Math.hypot(seg.x - p.x, seg.y - p.y)) {
        const put = (x: number, y: number, z: number) =>
          this.segs.push(travel ? { x, y, z, rapid: false, travel: true } : { x, y, z, rapid: false })
        if (dz > 0) {
          if (seg.x !== p.x || seg.y !== p.y) { put(p.x, p.y, seg.z); this.bend(p.x, p.y, seg.z, seg.x, seg.y, seg.z, travel, 0) }
        } else {
          this.bend(p.x, p.y, p.z, seg.x, seg.y, p.z, travel, 0)
          if (seg.x !== p.x || seg.y !== p.y) put(seg.x, seg.y, p.z)
        }
      } else {
        this.bend(p.x, p.y, p.z, seg.x, seg.y, seg.z, travel, 0)
      }
    }
    this.segs.push(seg)
  }

  private bend(ax: number, ay: number, az: number, bx: number, by: number, bz: number, travel: boolean, depth: number): void {
    if (ax === bx && ay === by) return
    const mx = (ax + bx) / 2, my = (ay + by) / 2
    const s = this.edgeTipZ(mx, my)
    if (s === null || !(s > (az + bz) / 2 + CHORD_GUARD_TOL_MM)) return
    const put = (x: number, y: number, z: number) =>
      this.segs.push(travel ? { x, y, z, rapid: false, travel: true } : { x, y, z, rapid: false })
    if (depth >= CHORD_GUARD_DEPTH) {
      const h = Math.max(az, bz, s)
      if (h > az) put(ax, ay, h)
      if (h > bz) put(bx, by, h)
      return
    }
    this.bend(ax, ay, az, mx, my, s, travel, depth + 1)
    put(mx, my, s)
    this.bend(mx, my, s, bx, by, bz, travel, depth + 1)
  }

  private entryZ(x: number, y: number, z: number): number {
    const { safeZ, stock, enter } = this.motion
    const clear = stock ? stock.clearTipZ(x, y, enter) : 0
    return Math.min(safeZ, Math.max(z, clear + ENTRY_CLEARANCE_MM))
  }

  private enter(x: number, y: number, z: number): void {
    const { safeZ } = this.motion
    if (this.at) this.segs.push({ x: this.at.x, y: this.at.y, z: safeZ, rapid: true })
    this.segs.push({ x, y, z: safeZ, rapid: true })
    const e = this.entryZ(x, y, z)
    if (e < safeZ) this.segs.push({ x, y, z: e, rapid: true })
    if (z < e) {
      this.emit({ x, y, z, rapid: false })
      const { stock, enter } = this.motion
      this.drops.push({ at: this.segs.length - 1, under: stock ? stock.stockUnderZ(x, y, enter, ENTRY_RAMP_UNDER) : 0 })
    }
    this.at = { x, y, z }
  }

  // Ride the surface from where the tool is to (x, y, z), if that beats lifting.
  private link(x: number, y: number, z: number, overCleared: boolean, maxClimbMM = Infinity): boolean {
    const at = this.at
    if (!at) return false
    let ride = this.ridePath(at, x, y, z, maxClimbMM)
    if (!ride) {
      // Next to each other, but the straight line between crosses a notch of the boundary:
      // round the notch along the limit. What the caller knew about the straight gap says
      // nothing about this path, so cleared or not is asked afresh below.
      ride = this.walkPath(at, x, y, z, maxClimbMM, overCleared)
      if (!ride) return false
      overCleared = false
    }
    // A ride over ground the roughing already finished takes nothing either: travel. (Its
    // last point is where the next cut starts, which of course has stock to take.)
    if (!overCleared && this.rest && ride.pts.slice(0, -1).every(([qx, qy, qz]) => !this.needsCut(qx, qy, qz))) overCleared = true
    const { motion } = this
    if (overCleared && Math.hypot(x - at.x, y - at.y) > MAX_TRAVEL_RIDE_RADII * motion.enter.reachMM) {
      // A level ride makes no Z move to lose a step on: only one that follows the surface.
      let lo = Math.min(at.z, z), hi = Math.max(at.z, z)
      for (const q of ride.pts) { if (q[2] < lo) lo = q[2]; if (q[2] > hi) hi = q[2] }
      // Too long to follow the surface at G0: it rides at the cutting feed instead, which
      // is no risk, and is still priced against the lift below.
      if (hi - lo > LEVEL_RIDE_TOL_MM) overCleared = false
    }
    const rideS = ride.len / (motion.xyFeedMmMin * (overCleared ? TRAVEL_FEED_FACTOR : 1))
    if (!(rideS < this.liftSeconds(at, x, y, z))) return false
    // The last step lands where the next cut starts, which has stock to take, so it is a
    // CUT even at the end of a travel ride. Marked travel with the rest, it went out as a
    // G0 (`linksAsRapids`) into that stock: on a 3D roughing it was the drop from riding
    // the level above down onto the next level, 3 mm into it at rapid speed, and on a
    // finish a shave of the allowance (sim/rapidGouge.ts). Steeper than 45° it is taken as
    // a level move over to above the start and a drop straight down, so the writer feeds
    // the descent at the plunge rate, not the XY rate a nearly vertical move would get.
    //
    // And a ride called cleared is held to it. The caller's test is the model surface under
    // the tool CENTRE against the level above, while the ride follows the tool's tip height,
    // which dips below that on a slope — on rosett.fkam, 0.2–0.5 mm into the level being cut,
    // at G0. Each travel point is lifted to where the stock model (what earlier passes left,
    // an upper bound) says the tool is clear: higher than the gouge-free height, so no gouge,
    // and still travel.
    // With no stock model (a finish with no roughing) the stock is its top, Z0.
    //
    // And the FIRST step is held to the same rule as the last: it leaves a cut, and where the
    // tool there stands below the stock beside it — ground skipped as in the air has stock
    // right up to the top — the climb out sweeps through it. That step is a cut too.
    const last = ride.pts.length - 1
    const stock = motion.stock
    for (let i = 0; i < last; i++) {
      const [qx, qy] = ride.pts[i]
      const clear = overCleared ? (stock ? stock.clearTipZ(qx, qy, motion.enter) : 0) : -Infinity
      const qz = Math.max(ride.pts[i][2], clear)
      ride.pts[i][2] = qz
      const travel = overCleared && (i > 0 || at.z >= clear - 1e-9)
      this.emit(travel ? { x: qx, y: qy, z: qz, rapid: false, travel: true } : { x: qx, y: qy, z: qz, rapid: false })
    }
    const [px, py, pz] = last > 0 ? ride.pts[last - 1] : [at.x, at.y, at.z]
    if (overCleared && pz - z > Math.hypot(x - px, y - py)) {
      this.emit({ x, y, z: pz, rapid: false, travel: true })
      this.emit({ x, y, z, rapid: false })
      this.drops.push({ at: this.segs.length - 1, under: stock ? stock.stockUnderZ(x, y, motion.enter, ENTRY_RAMP_UNDER) : 0 })
    } else {
      this.emit({ x, y, z, rapid: false })
    }
    this.at = { x, y, z }
    return true
  }

  /**
   * The points of a ride along the surface from `at` to (x, y, z), sampled every
   * `sampleStep`, and its 3D length — or null where there is no such ride: it leaves the
   * boundary, crosses a gap too wide to bridge, or climbs more than `maxClimbMM` above
   * both ends.
   */
  private ridePath(
    at: { x: number; y: number; z: number }, x: number, y: number, z: number, maxClimbMM: number,
  ): { pts: [number, number, number][]; len: number } | null {
    const dx = x - at.x, dy = y - at.y
    const hop = Math.hypot(dx, dy)
    const n = Math.max(1, Math.ceil(hop / this.sampleStep))
    // Outside the boundary is not a gap to bridge: the tool's edge would leave it. Checked
    // before the surface is read (`exactTipZ` is a drop-cutter query per point).
    for (let i = 1; i < n; i++) if (!this.inside(at.x + dx * i / n, at.y + dy * i / n)) return null
    const zs: (number | null)[] = []
    for (let i = 1; i <= n; i++) {
      const t = i / n
      zs.push(i === n ? z : this.exactTipZ(at.x + dx * t, at.y + dy * t))
    }
    // A stretch with no surface under it. Every surface is filled to a floor wherever the
    // model does not reach, so this is only the grid's edge read a hair outside — bridged
    // at the higher of the heights either side when no longer than MAX_LINK_GAP_CELLS,
    // lifted over otherwise.
    const step = hop / n
    const maxGap = MAX_LINK_GAP_CELLS * Math.max(this.surf.cellX, this.surf.cellY)
    for (let i = 0; i < n; i++) {
      if (zs[i] !== null) continue
      let j = i
      while (zs[j] === null) j++   // zs[n − 1] is the endpoint, never null
      if ((j - i) * step > maxGap) return null
      const fill = Math.max(i > 0 ? zs[i - 1]! : at.z, zs[j]!)
      for (let k = i; k < j; k++) zs[k] = fill
      i = j
    }
    // A link that would ride up and over something between its ends — a waterline moving
    // from one floor ring to the next across the foot of a wall — lifts instead: it is a
    // jerk up and down the machine has no reason to make.
    if (maxClimbMM < Infinity) {
      const top = Math.max(at.z, z) + maxClimbMM
      for (const q of zs) if (q! > top) return null
    }
    const pts: [number, number, number][] = []
    let len = 0, px = at.x, py = at.y, pz = at.z
    for (let i = 1; i <= n; i++) {
      const t = i / n
      const qx = at.x + dx * t, qy = at.y + dy * t, qz = zs[i - 1]!
      len += Math.hypot(qx - px, qy - py, qz - pz)
      pts.push([qx, qy, qz]); px = qx; py = qy; pz = qz
    }
    return { pts, len }
  }

  /**
   * A ride from `at` to (x, y, z) ALONG THE LIMIT, for two places that both stand on it
   * (within a couple of samples — where a row or a lap meets the boundary) when the straight
   * line between them leaves the boundary: across the mouth of a notch, between two lobes.
   * The limit is where the tool centre may go, and the wall lap runs on it anyway; each
   * point follows the gouge-free tip height as a straight ride does. The shorter way round
   * is taken, and only when it could beat the lift at all, since every point is a surface
   * query. Null when there is no such walk.
   */
  private walkPath(
    at: { x: number; y: number; z: number }, x: number, y: number, z: number, maxClimbMM: number, overCleared: boolean,
  ): { pts: [number, number, number][]; len: number } | null {
    if (!this.limit.length) return null
    const near = 2 * this.sampleStep + 0.05
    const { motion } = this
    // The longest ride that could still be quicker than lifting, at the fastest it is fed.
    const maxLen = this.liftSeconds(at, x, y, z) * motion.xyFeedMmMin * (overCleared || this.rest ? TRAVEL_FEED_FACTOR : 1)
    let best: Pt2[] | null = null, bestLen = Infinity
    for (const ring of this.limit) {
      const n = ring.length
      if (n < 3) continue
      const a = projectOnRing(ring, at.x, at.y), b = projectOnRing(ring, x, y)
      if (a.d > near || b.d > near) continue
      // Arc length round the ring to each projection.
      const cum = [0]
      for (let i = 0; i < n; i++) { const p = ring[i], q = ring[(i + 1) % n]; cum.push(cum[i] + Math.hypot(q[0] - p[0], q[1] - p[1])) }
      const total = cum[n]
      const sA = cum[a.i] + a.t * (cum[a.i + 1] - cum[a.i]), sB = cum[b.i] + b.t * (cum[b.i + 1] - cum[b.i])
      const fwd = ((sB - sA) % total + total) % total
      const way = fwd <= total - fwd ? 1 : -1
      const arc = Math.min(fwd, total - fwd)
      const len = a.d + arc + b.d
      if (len >= bestLen || len > maxLen) continue
      const path: Pt2[] = [[at.x, at.y], [a.x, a.y]]
      // The vertices passed going from a to b the chosen way.
      if (a.i !== b.i || (way === 1 ? a.t > b.t : a.t < b.t)) {
        let i = way === 1 ? (a.i + 1) % n : a.i
        const stop = way === 1 ? (b.i + 1) % n : b.i
        for (let k = 0; k <= n && i !== stop; k++) { path.push(ring[i]); i = way === 1 ? (i + 1) % n : (i - 1 + n) % n }
      }
      path.push([b.x, b.y], [x, y])
      best = path; bestLen = len
    }
    if (!best) return null
    const pts: [number, number, number][] = []
    let len = 0, px = at.x, py = at.y, pz = at.z
    const top = maxClimbMM < Infinity ? Math.max(at.z, z) + maxClimbMM : Infinity
    for (let k = 1; k < best.length; k++) {
      const [ax, ay] = best[k - 1], [bx, by] = best[k]
      const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / this.sampleStep))
      for (let i = 1; i <= m; i++) {
        const last = k === best.length - 1 && i === m
        const qx = ax + (bx - ax) * i / m, qy = ay + (by - ay) * i / m
        const qz = last ? z : this.edgeTipZ(qx, qy)
        if (qz === null || qz > top) return null
        len += Math.hypot(qx - px, qy - py, qz - pz)
        pts.push([qx, qy, qz]); px = qx; py = qy; pz = qz
      }
    }
    return { pts, len }
  }

  /** Seconds to lift from `at` to safe height, rapid across, rapid down to the entry
   *  height above (x, y) and feed the rest of the way to z. */
  private liftSeconds(at: { x: number; y: number; z: number }, x: number, y: number, z: number): number {
    const { motion } = this
    const hop = Math.hypot(x - at.x, y - at.y)
    const e = this.entryZ(x, y, z)
    return (2 * motion.safeZ - at.z - e) / motion.rapidZMmMin + hop / motion.rapidMmMin + (e - z) / motion.zFeedMmMin
  }

  /** Get to (x, y, z) over the top — lift, rapid across, rapid down to just above the stock
   *  and feed in — never along the surface. What a one-hand raster does at the start of each
   *  row: riding back along it would be a feed the wrong way. */
  enterOverTop(x: number, y: number, z: number): void {
    this.enter(x, y, z)
  }

  /** Get to (x, y, z) to start a run: along the surface if that pays, else over the top. */
  arrive(x: number, y: number, z: number, overCleared = false, maxClimbMM = Infinity): void {
    if (!this.link(x, y, z, overCleared, maxClimbMM)) this.enter(x, y, z)
  }

  /** Cut to (x, y, z); `clear`, the move is known clear of the surface (`chordGuard`). */
  cut(x: number, y: number, z: number, clear = false): void {
    if (clear) this.segs.push({ x, y, z, rapid: false })
    else this.emit({ x, y, z, rapid: false })
    this.at = { x, y, z }
  }

  /** Every straight descent into a cut: the index of its move, and the tip height at which
   *  the tool meets the stock under it. */
  private readonly drops: { at: number; under: number }[] = []

  /**
   * Every drop into stock as a RAMP: out along the start of the cut it leads to and back,
   * sinking all the way, so the tool arrives where it would have plunged with the slot
   * already open. A ball's tip does not cut — its speed there is nothing — so a plunge
   * pushes through the stock rather than cutting it.
   *
   * GOUGE-FREE BY CONSTRUCTION, with no surface to read: the ramp is the cut's own path
   * raised by an offset that shrinks to nothing, and a path that clears the model clears it
   * raised. The offset is linear in the distance run, so that holds between the points too.
   * It is also why the entries are rewritten at the end of the pass rather than as they are
   * made: the cut that follows is not known until then.
   *
   * The last of the air above the stock is still fed straight down; only the bite is ramped,
   * over no more of the cut than ENTRY_RAMP_MAX_DEG needs — at half feed, hundreds of entries
   * at the full leg added a third to a relief's run time.
   */
  private rampEntries(legMM: number): MotionSegment[] {
    const { segs } = this
    const out: MotionSegment[] = []
    let from = 0
    const slope = Math.tan((ENTRY_RAMP_MAX_DEG * Math.PI) / 180)
    for (const { at, under } of this.drops) {
      const p = segs[at]
      const top = Math.min(segs[at - 1].z, under)
      const bite = top - p.z
      if (bite < ENTRY_RAMP_MIN_BITE_MM) continue
      // The cut ahead: as much as the slope needs, out and back, up to one leg.
      const want = Math.min(legMM, Math.max(legMM / 4, bite / slope / 2))
      const path = [{ x: p.x, y: p.y, z: p.z, s: 0 }]
      let overWall = false
      for (let i = at + 1; i < segs.length && !segs[i].rapid && !segs[i].travel; i++) {
        const a = path[path.length - 1], q = segs[i]
        const d = Math.hypot(q.x - a.x, q.y - a.y)
        // Enough gentle ground to ramp on: stop short of the wall. With less, run on over it —
        // raised, it is as clear as the cut, and better than dropping straight down.
        const steep = Math.abs(q.z - a.z) > ENTRY_RAMP_MAX_SLOPE * d
        if (a.s >= legMM / 8 && steep) break
        if (steep) overWall = true
        const t = a.s + d > want ? (want - a.s) / d : 1
        path.push({ x: a.x + (q.x - a.x) * t, y: a.y + (q.y - a.y) * t, z: a.z + (q.z - a.z) * t, s: a.s + d * t })
        if (t < 1) break
      }
      const leg = path[path.length - 1].s
      if (leg < ENTRY_RAMP_MIN_RUN_MM) continue
      // A ramp run on over a wall climbs it once, out and back, steeper than the slope if it
      // must: trip after trip it was a peck up the wall and down, twenty times on the gnome.
      const trips = overWall ? 1 : Math.min(ENTRY_RAMP_MAX_TRIPS, Math.max(1, Math.ceil(bite / slope / (2 * leg) - 1e-9)))
      const pts = straightened(path)
      for (; from < at; from++) out.push(segs[from])
      if (segs[at - 1].z > top) out.push({ x: p.x, y: p.y, z: top, rapid: false })
      const run = 2 * leg * trips
      const put = (q: { x: number; y: number; z: number; s: number }, gone: number) =>
        out.push({ x: q.x, y: q.y, z: q.z + bite * Math.max(0, 1 - gone / run), rapid: false, feedScale: ENTRY_RAMP_FEED })
      for (let k = 0; k < trips; k++) {
        const done = 2 * leg * k
        for (let i = 1; i < pts.length; i++) put(pts[i], done + pts[i].s)
        for (let i = pts.length - 2; i >= 0; i--) put(pts[i], done + 2 * leg - pts[i].s)
      }
      from = at + 1   // the last point of the ramp IS the drop's
    }
    for (; from < segs.length; from++) out.push(segs[from])
    return out
  }

  /** Where the pass stands now, to try one way of cutting and go back (`restore`). */
  mark(): { segs: number; drops: number; at: { x: number; y: number; z: number } | null } {
    return { segs: this.segs.length, drops: this.drops.length, at: this.at }
  }

  /** Back to `m`, and the motion made since it, to put back with `replay`. */
  restore(m: ReturnType<PassEmitter['mark']>): { segs: MotionSegment[]; drops: { at: number; under: number }[]; at: { x: number; y: number; z: number } | null } {
    const made = { segs: this.segs.slice(m.segs), drops: this.drops.slice(m.drops), at: this.at }
    this.segs.length = m.segs; this.drops.length = m.drops; this.at = m.at
    return made
  }

  /** Put back motion `restore` took off at the same mark (drops index the whole pass). */
  replay(made: ReturnType<PassEmitter['restore']>): void {
    pushAll(this.segs, made.segs)
    for (const d of made.drops) this.drops.push(d)
    this.at = made.at
  }

  /** Estimated seconds of the moves since `m`: rapids at the rapid rate, plunges at the
   *  plunge rate, travel as the writer feeds it, the rest at the cutting feed. */
  secondsSince(m: ReturnType<PassEmitter['mark']>): number {
    const { motion, segs } = this
    let sec = 0
    for (let i = Math.max(1, m.segs); i < segs.length; i++) {
      const a = segs[i - 1], b = segs[i]
      const xy = Math.hypot(b.x - a.x, b.y - a.y), dz = Math.abs(b.z - a.z)
      const len = Math.hypot(xy, dz)
      // A rapid is held to the slower axis; a descent steeper than 45° goes out at the
      // plunge rate, as the writer feeds it.
      if (b.rapid) { sec += Math.max(xy / motion.rapidMmMin, dz / motion.rapidZMmMin); continue }
      const plunge = a.z - b.z > xy
      sec += len / (plunge ? motion.zFeedMmMin
        : motion.xyFeedMmMin * (b.travel ? TRAVEL_FEED_FACTOR : (b.feedScale ?? 1)))
    }
    return sec
  }

  /** Lift off at the end of the pass and hand back its motion. */
  done(): MotionSegment[] {
    if (this.at) this.segs.push({ x: this.at.x, y: this.at.y, z: this.motion.safeZ, rapid: true })
    this.at = null
    return this.motion.rampLegMM ? this.rampEntries(this.motion.rampLegMM) : this.segs
  }
}

// ─── Raster strategy ──────────────────────────────────────────────────────────
//
// Scanlines parallel to rasterAngleDeg, stepped by stepoverMM.
// The tool follows the 3D surface: the emitted Z is the tool-TIP position
// (gcode and the simulator are both tip-referenced — see gcode.ts / SimulationLayer).
// `grid` already holds the gouge-free tip height (computeToolSurface solves the ball
// collision and returns tip = surface raised by the ball geometry), so the tip Z is
// simply surfaceZ + stockAllowance — no ball-radius term.
//
// When prevPassDepthMM is set, points the previous roughing level already cut to their
// final height are skipped, and so are points outside the model (no surface under them).
// Either one splits a scanline into RUNS, which the emitter links.

/** Scanline offsets: stepped by the stepover, with the last one ON the far edge (see
 *  `scanlineRYs` in surfacing.ts — stopping a step short of it left a strip uncut). */
function scanlineOffsets(min: number, max: number, step: number): number[] {
  const out: number[] = []
  for (let r = min; r < max - 1e-9; r += step) out.push(r)
  out.push(max)
  return out
}

function rasterInto(
  em: PassEmitter,
  stepoverMM: number, rasterAngleDeg: number,
  prevPassDepthMM: number,   // skip points already cut at this depth in a prior pass
  /** `passHand`: the stock on the right of every row (true), on the left (false), or null
   *  for the zigzag. */
  hand: boolean | null = null,
  /** A finishing pass: its patches are walked in row order across a fork (`orderRuns`). */
  finishing = false,
): void {
  const { scanBox: bbox, sampleStep } = em
  const θ  = (rasterAngleDeg * Math.PI) / 180
  const cosA = Math.cos(θ),  sinA = Math.sin(θ)
  const cosB = Math.cos(-θ), sinB = Math.sin(-θ)

  const corners = [
    [bbox.minX, bbox.minY], [bbox.maxX, bbox.minY],
    [bbox.maxX, bbox.maxY], [bbox.minX, bbox.maxY],
  ]
  const raster = corners.map(([x, y]) => [x * cosB - y * sinB, x * sinB + y * cosB])
  const rsMinX = Math.min(...raster.map((c) => c[0]))
  const rsMaxX = Math.max(...raster.map((c) => c[0]))
  const rsMinY = Math.min(...raster.map((c) => c[1]))
  const rsMaxY = Math.max(...raster.map((c) => c[1]))

  // Rows are laid in rising `ry`, so the stock not yet cut is always on the +ry side: the
  // LEFT of a row run forward (+rx), the right of one run back. A one-hand raster runs every
  // row the way that puts it where `hand` says, and starts each row over the top.
  //
  // The runs are found first, every row read forward, and cut afterwards in REGION order
  // (`orderRuns`): a row broken by the boundary, by ground an earlier level cleared or by
  // the air above the stock used to be cut straight across, gap after gap, and every gap
  // the link could not ride was a lift — then the next row crossed the same gaps again. Now
  // a run is followed by one beside it on the next row (or the one before) that it overlaps,
  // so each connected patch is finished before the tool leaves it, and a lift is paid per
  // patch rather than per gap per row.
  const fixedForward = hand === null ? null : !hand
  // A short stretch with nothing to take — the surface at the stock top, or ground the
  // roughing already left within REST_TOL_MM — between two points with stock to take is cut
  // through rather than split off as a gap. A nose touching the top broke two rows into
  // halves that the patch walk cut an hour apart, and left the touch point as a patch of raw
  // stock, standing proud wherever the board is not dead flat at Z0. Only up to a tool's
  // width, so a broad top or a finished flat is still ridden or lifted over; and the stock
  // top only with no Skip finished top, whose band is the user's to leave. A finish only:
  // a roughing level's gaps leave nothing the finish will not take.
  const bridgeMM = finishing ? 2 * em.toolReachMM : 0
  const bridgeAir = em.airAboveZ === 0
  const rows: RasterRun[][] = []
  const ys = scanlineOffsets(rsMinY, rsMaxY, stepoverMM)
  const rxRange: number[] = []
  for (let rx = rsMinX; rx <= rsMaxX + 1e-6; rx += sampleStep) rxRange.push(rx)
  for (let row = 0; row < ys.length; row++) {
    const ry = ys[row]
    const runs: RasterRun[] = []
    let cur: RasterRun | null = null
    let gapCleared = true    // every point skipped since the last run was cleared ground
    let air: [number, number, number][] = []   // in-air points since the run's last cut point
    const endRun = () => { cur = null; air = [] }
    for (const rx of rxRange) {
      const cncX = rx * cosA - ry * sinA
      const cncY = rx * sinA + ry * cosA
      if (cncX < bbox.minX - 1e-3 || cncX > bbox.maxX + 1e-3 ||
          cncY < bbox.minY - 1e-3 || cncY > bbox.maxY + 1e-3) continue

      const h = em.surfaceZ(cncX, cncY)
      // Outside the boundary the tool may not go: a gap in the run, lifted over. (Ground the
      // model does not cover — round it, or a hole through it — is a floor, not a gap.)
      if (h === null) { gapCleared = false; endRun(); continue }
      // Already cleared by a previous roughing level: a gap the link may ride along. Judged
      // on the surface the cut itself follows — exact where the pass has it: read off the
      // grid, ground beside a wall that a level above could not reach looked cleared.
      if (prevPassDepthMM > 0 && (em.bestZ(cncX, cncY) ?? h) >= -prevPassDepthMM + 1e-6) { endRun(); continue }

      const toolZ = em.exactTipZ(cncX, cncY) ?? em.tipZ(cncX, cncY)!
      // Already finished by the roughing, or above the stock it is roughing: nothing to
      // take, ridden over like a cleared level (or lifted over, if that is quicker).
      const airy = em.inAir(toolZ)
      if (airy || !em.needsCut(cncX, cncY, toolZ)) {
        if (cur && (!airy || bridgeAir) && (air.length + 1) * sampleStep <= bridgeMM) air.push([cncX, cncY, toolZ])
        else endRun()
        continue
      }
      if (cur && air.length) { pushAll(cur.pts, air); air = [] }
      if (!cur) {
        // A gap within this line is cleared ground only if the boundary did not interrupt it.
        cur = { row, k: runs.length, rx0: rx, rx1: rx, pts: [], clearedBefore: runs.length > 0 && gapCleared }
        runs.push(cur)
        gapCleared = true
      }
      cur.pts.push([cncX, cncY, toolZ])
      cur.rx1 = rx
    }
    rows.push(runs)
  }

  const cutInOrder = (order: { run: RasterRun; forward: boolean }[]) => {
    let prevRun: RasterRun | null = null, prevForward = true
    for (const { run, forward } of order) {
      const pts = forward ? run.pts : run.pts.slice().reverse()
      const [x0, y0, z0] = pts[0]
      // Next along the same row, the gap between was read: ridden as cleared ground if it was.
      const sameRow = prevRun !== null && prevRun.row === run.row && prevForward === forward &&
        run.k === prevRun.k + (forward ? 1 : -1)
      const overCleared = sameRow && (forward ? run.clearedBefore : prevRun!.clearedBefore)
      // A one-hand raster never rides back to start a row: a feed the wrong way.
      if (fixedForward !== null && !sameRow) em.enterOverTop(x0, y0, z0)
      else em.arrive(x0, y0, z0, overCleared)
      for (let i = 1; i < pts.length; i++) em.cut(pts[i][0], pts[i][1], pts[i][2])
      prevRun = run; prevForward = forward
    }
  }
  // Both orders are cut and the quicker kept, as a pocket keeps the order with fewer lifts:
  // a frame of floor round the model joins every patch into one ring, and the greedy walk
  // round it can strand a piece that the plain row order would have crossed to.
  const byRegion = orderRuns(rows, em.at, fixedForward, stepoverMM, finishing)
  const byRow = rowOrder(rows, fixedForward)
  const m = em.mark()
  cutInOrder(byRegion)
  const regionS = em.secondsSince(m)
  const region = em.restore(m)
  cutInOrder(byRow)
  if (regionS < em.secondsSince(m)) { em.restore(m); em.replay(region) }
}

/** The plain raster order: row after row, each read one way (a zigzag, turning after every
 *  row that cut anything) — the order before `orderRuns`, cut exactly as it was. */
function rowOrder(rows: RasterRun[][], fixedForward: boolean | null): { run: RasterRun; forward: boolean }[] {
  const out: { run: RasterRun; forward: boolean }[] = []
  let forward = fixedForward ?? true
  for (const runs of rows) {
    if (!runs.length) continue
    for (let i = 0; i < runs.length; i++) out.push({ run: runs[forward ? i : runs.length - 1 - i], forward })
    if (fixedForward === null) forward = !forward
  }
  return out
}

/** One stretch of a raster row with stock to take, its points in +rx order. */
export interface RasterRun {
  row: number
  /** Its place along the row, from the −rx end. */
  k: number
  rx0: number
  rx1: number
  pts: [number, number, number][]
  /** The gap before it (from run k − 1) was cleared ground, not the boundary. */
  clearedBefore: boolean
}

/**
 * The order to cut a raster's runs in: each connected patch to the end before the next.
 * From where the tool stands, the next run is the nearest unvisited one that TOUCHES the
 * run just cut — on the row either side, overlapping it along the row (give or take a
 * stepover), or the next along the same row across cleared ground — entered at its nearer
 * end, so a plain patch comes out the familiar zigzag. With none left touching, the nearest
 * run anywhere starts the next patch. A one-hand raster cuts every run forward; it only
 * picks which.
 *
 * Where a patch forks round a gap and the two branches join again, the run that joins them
 * is HELD until both are cut: the walk went up one branch, on through the join and the rest
 * of the patch, and left the other branch to the very end of the job (the Santa tray: half a
 * face's width of six rows, cut an hour later — a step in Z between them would have shown as
 * a line). Now, at the join, the walk crosses to the other branch, cuts it back down, and
 * returns to the join before it carries on, so the raster still advances in row order.
 * Only a finish does this: a roughing level's order leaves nothing the finish will not take,
 * and holding there cost lifts (the rosette's flat rough 3 → 4).
 */
export function orderRuns(
  rows: RasterRun[][], from: { x: number; y: number } | null, fixedForward: boolean | null, slackMM: number,
  /** Hold a join until both branches are cut (below) — for a finish, whose order shows. */
  holdJoins = false,
): { run: RasterRun; forward: boolean }[] {
  const all = rows.flat()
  if (!all.length) return []
  const done = new Set<RasterRun>()
  const out: { run: RasterRun; forward: boolean }[] = []
  const ends = (r: RasterRun): [number, number][] => [[r.pts[0][0], r.pts[0][1]], [r.pts[r.pts.length - 1][0], r.pts[r.pts.length - 1][1]]]
  /** The nearer way in to `r` from (x, y), and how far. */
  const entry = (r: RasterRun, x: number, y: number): { forward: boolean; d: number } => {
    const [a, b] = ends(r)
    const da = Math.hypot(a[0] - x, a[1] - y), db = Math.hypot(b[0] - x, b[1] - y)
    if (fixedForward !== null) return { forward: fixedForward, d: fixedForward ? da : db }
    return da <= db ? { forward: true, d: da } : { forward: false, d: db }
  }
  const take = (r: RasterRun, forward: boolean) => { done.add(r); out.push({ run: r, forward }) }
  const overlaps = (a: RasterRun, b: RasterRun) => a.rx0 <= b.rx1 + slackMM && a.rx1 >= b.rx0 - slackMM
  /** Joins held back until the branch being cut is finished. */
  const held: RasterRun[] = []
  // The first: the nearest to the tool, or the first run of the first row read forward.
  if (from) {
    let best: RasterRun = all[0], bf = true, bd = Infinity
    for (const r of all) { const e = entry(r, from.x, from.y); if (e.d < bd) { bd = e.d; best = r; bf = e.forward } }
    take(best, bf)
  } else {
    take(all[0], fixedForward ?? true)
  }
  while (done.size < all.length) {
    const { run: last, forward } = out[out.length - 1]
    const [ex, ey] = ends(last)[forward ? 1 : 0]
    let best: RasterRun | null = null, bf = true, bd = Infinity
    const consider = (r: RasterRun | undefined) => {
      if (!r || done.has(r) || held.includes(r)) return
      const e = entry(r, ex, ey)
      if (e.d < bd) { bd = e.d; best = r; bf = e.forward }
    }
    for (const dr of [1, -1]) {
      for (const r of rows[last.row + dr] ?? []) {
        if (overlaps(r, last)) consider(r)
      }
    }
    const row = rows[last.row]
    if (row[last.k + 1]?.clearedBefore) consider(row[last.k + 1])
    if (last.clearedBefore) consider(row[last.k - 1])
    // A join on the next row that another branch, not yet cut, also reaches from this row:
    // hold it, and go and cut that branch first.
    const join = best as RasterRun | null
    if (holdJoins && join && join.row !== last.row) {
      let other: RasterRun | null = null, od = Infinity, of = true
      for (const r of rows[last.row]) {
        if (r === last || done.has(r) || held.includes(r) || !overlaps(r, join)) continue
        const e = entry(r, ex, ey)
        if (e.d < od) { od = e.d; other = r; of = e.forward }
      }
      if (other) { held.push(join); best = other; bf = of }
    }
    // Nothing touching: back to the join held most recently, if it is still to cut.
    while (!best && held.length) {
      const r = held.pop()!
      if (!done.has(r)) { const e = entry(r, ex, ey); best = r; bf = e.forward }
    }
    if (!best) {
      for (const r of all) consider(r)
    }
    take(best!, bf)
  }
  return out
}

// ─── The machining boundary ───────────────────────────────────────────────────
//
// By default a 3D Profile cuts the model's own box and nothing else. A boundary widens or
// narrows that to a drawn region: the tool's EDGE stays inside it — its centre is kept in
// by the larger of the two tools' radii, so neither the rougher nor the finisher reaches
// past the line — and inside it, wherever the model does not reach, the ground is a floor
// at the model's lowest point. A relief placed in a bigger board is then cleared down to
// its base all round, instead of standing in a box of uncut stock.

/** The nearest point of a closed ring to (x, y): on edge i (ring[i] → ring[i + 1]) at t. */
function projectOnRing(ring: Pt2[], x: number, y: number): { i: number; t: number; x: number; y: number; d: number } {
  let best = { i: 0, t: 0, x: ring[0][0], y: ring[0][1], d: Infinity }
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % ring.length]
    const ux = bx - ax, uy = by - ay, L2 = ux * ux + uy * uy
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * ux + (y - ay) * uy) / L2)) : 0
    const px = ax + ux * t, py = ay + uy * t, d = Math.hypot(x - px, y - py)
    if (d < best.d) best = { i, t, x: px, y: py, d }
  }
  return best
}

/** Even–odd containment over a set of rings, by crossings of a ray to +x — the edges kept
 *  in horizontal bands so each test looks at the few that cross its row. */
function ringContainment(rings: Pt2[][], band: number): (x: number, y: number) => boolean {
  let minY = Infinity
  for (const r of rings) for (const p of r) if (p[1] < minY) minY = p[1]
  const bands = new Map<number, number[]>()
  for (const r of rings) {
    for (let k = 0; k < r.length; k++) {
      const a = r[k], b = r[(k + 1) % r.length]
      if (a[1] === b[1]) continue
      const j0 = Math.floor((Math.min(a[1], b[1]) - minY) / band), j1 = Math.floor((Math.max(a[1], b[1]) - minY) / band)
      for (let j = j0; j <= j1; j++) {
        let list = bands.get(j)
        if (!list) bands.set(j, list = [])
        list.push(a[0], a[1], b[0], b[1])
      }
    }
  }
  return (x, y) => {
    const list = bands.get(Math.floor((y - minY) / band))
    if (!list) return false
    let inside = false
    for (let q = 0; q < list.length; q += 4) {
      const ax = list[q], ay = list[q + 1], bx = list[q + 2], by = list[q + 3]
      if ((ay > y) === (by > y)) continue
      if (ax + (y - ay) * (bx - ax) / (by - ay) > x) inside = !inside
    }
    return inside
  }
}

/** Where the tool centre may go: the boundary pulled in by `insetMM`. */
function cutArea(rings: Pt2[][], insetMM: number, open = false): CutArea {
  const region = unionD(rings.filter((r) => r.length >= 3).map((r) => r.map(([x, y]) => ({ x, y }))), FillRule.EvenOdd)
  // Round joins are chords inside their arcs by up to the arc tolerance; pulled in by that
  // much more, the chords stay a full radius clear (they cut 0.01 mm into a hole's margin).
  const ARC_TOL = 0.01
  const limit = inflatePathsD(region, open ? insetMM : -(insetMM + ARC_TOL), JoinType.Round, EndType.Polygon, 2, 4, ARC_TOL)
    .map((r) => r.map((p) => [p.x, p.y] as Pt2))
  if (!limit.length) throw new Error('The boundary is too small for the tool — no room for its edge to stay inside')
  const { minX, minY, maxX, maxY } = ringsBBox(limit)!
  const box: BBox = { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 }
  return { box, inside: ringContainment(limit, 0.5), wall: open ? undefined : limit, limit }
}

/** `rings` (even–odd) grown outward by `d`, round-joined. */
function growRings(rings: Pt2[][], d: number): Pt2[][] {
  const region = unionD(rings.filter((r) => r.length >= 3).map((r) => r.map(([x, y]) => ({ x, y }))), FillRule.EvenOdd)
  return inflatePathsD(region, d, JoinType.Round, EndType.Polygon, 2, 4, 0.01).map((r) => r.map((p) => [p.x, p.y] as Pt2))
}

const unionBox = (a: BBox, b: BBox): BBox => {
  const minX = Math.min(a.minX, b.minX), minY = Math.min(a.minY, b.minY), maxX = Math.max(a.maxX, b.maxX), maxY = Math.max(a.maxY, b.maxY)
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 }
}

/** The model's box as a wall ring, anticlockwise. */
const boxRing = (b: BBox): Pt2[] => [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]]

// ─── The wall at the edge of the cut ──────────────────────────────────────────
//
// Every raster line, and every waterline ring that runs into the boundary, ends there,
// and each end leaves a ball-shaped dent in the stock standing beyond it: a wall of
// vertical cusps all along the edge. One pass round the limit, on the surface, cuts them
// into a single clean profile — after each roughing level, and after the finish.
function wallInto(em: PassEmitter, rings: Pt2[][], prevPassDepthMM = 0,
  /** Cut the whole ring, not only where the stock model says there is stock: the finish's
   *  lap of the boundary is what cleans the band `countWorkInside` leaves out. */
  always = false,
  /** `passHand`. The rings run with the stock beyond the limit on their right (outers
   *  anticlockwise, holes clockwise) — which is climb, and what null leaves them as. */
  hand: boolean | null = null): void {
  for (const ring of rings) {
    // Dense along the ring, starting at the point nearest the tool.
    const pts: Pt2[] = []
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k], b = ring[(k + 1) % ring.length]
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / em.sampleStep))
      for (let i = 0; i < n; i++) pts.push([a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n])
    }
    if (pts.length < 2) continue
    if (hand === false) pts.reverse()
    let start = 0
    if (em.at) {
      let best = Infinity
      pts.forEach(([x, y], k) => { const d = Math.hypot(x - em.at!.x, y - em.at!.y); if (d < best) { best = d; start = k } })
    }
    let down = false
    let cleared = false   // the stretch since the tool was last down was all cleared ground
    for (let i = 0; i <= pts.length; i++) {
      const [x, y] = pts[(start + i) % pts.length]
      const z = em.edgeTipZ(x, y)
      if (z === null) { down = false; cleared = false; continue }   // no surface here: lift over it
      // An earlier roughing level already took this stretch, as the raster skips it — and,
      // as the raster does, the tool rides over it as travel when that beats lifting.
      if ((prevPassDepthMM > 0 && z - em.allowanceMM >= -prevPassDepthMM + 1e-6) || em.inAir(z) || (!always && !em.needsCut(x, y, z))) {
        if (down) cleared = true
        down = false
        continue
      }
      if (down) em.cut(x, y, z)
      else { em.arrive(x, y, z, cleared); down = true; cleared = false }
    }
  }
}

const grow = (b: BBox, d: number): BBox => ({
  minX: b.minX - d, minY: b.minY - d, maxX: b.maxX + d, maxY: b.maxY + d,
  width: b.width + 2 * d, height: b.height + 2 * d, cx: b.cx, cy: b.cy,
})

// ─── Public entry point ───────────────────────────────────────────────────────

export function generateProfile3d(
  modelPositions: Float32Array,
  modelIndices: Uint32Array | null,
  bounds: StlModelBounds,
  bbox: BBox,
  tool: Tool,
  params: Profile3dParams,
): MotionSegment[] {
  if (tool.type !== 'ballnose' && tool.type !== 'bullnose' && tool.type !== 'taper' && tool.type !== 'endmill') {
    throw new Error('3D Profile requires a ball nose, bull nose, taper or end mill tool')
  }
  if (bbox.width < 0.001 || bbox.height < 0.001) {
    throw new Error('STL path has zero dimensions')
  }

  const safeZ = params.safeHeightMM ?? 5
  const rapidMmMin = params.rapidMmMin && params.rapidMmMin > 0 ? params.rapidMmMin : 5000
  const rapidZMmMin = params.rapidZMmMin && params.rapidZMmMin > 0 ? Math.min(params.rapidZMmMin, rapidMmMin) : rapidMmMin
  const finishKernel = toolKernel(tool)
  // Stepover is set by the geometry that finishes a near-horizontal surface, which is
  // the tool's TIP — its ball for both a ball nose and a taper, the flat and its corners
  // for a bull nose. `diameterMM` is exactly that for each (a taper stores its tip), so
  // this needs no per-type branch.
  const stepoverMM = Math.max(0.01, tool.diameterMM * params.stepoverPercent / 100)

  const rough = roughPlan(params, tool)
  const skipFlatTolMM = params.skipFlatTolMM && params.skipFlatTolMM > 0 ? params.skipFlatTolMM : 0

  // The model sits `zOff` below the stock top. The surfaces span the area either tool may
  // cut plus its reach, and the floor fills what the model does not cover.
  const zOff = params.modelTopMM && params.modelTopMM > 0 ? params.modelTopMM : 0
  // Each tool's centre is kept in by its OWN radius, so both reach the boundary line: kept
  // in by the larger one, the finishing ball stopped short of the roughing and left its
  // scallops standing in a band all along the boundary.
  const reachMM = Math.max(rough ? rough.wideRadius : 0, finishKernel.reachMM)

  // Height map resolution: ≈ stepover / 3 (oversampled), capped at 1500×1500
  // A bull nose reads the grid (there is no exact drop cutter for it), and the grid is
  // interpolated in straight lines between nodes: where the tool rolls over a model edge
  // its tip follows the CORNER's arc, which a chord across one cell undercuts by up to
  // about cell²/(4·rc) — so the cell is sized off the corner, not the stepover. Measured
  // on a Ø6 / 1.5 mm corner bull nose in a 45° groove: 0.032 mm into the wall at the
  // stepover's 0.6 mm cell, 0.003 mm at 0.15. √(0.02·rc) holds that sag to 5 µm.
  const cornerCell = tool.type === 'bullnose' && cornerRadiusMM(tool) > 0 ? Math.sqrt(0.02 * cornerRadiusMM(tool)) : Infinity
  const cellSize = Math.max(0.05, Math.min(stepoverMM / 3, cornerCell))
  const floorZ = stlToCnc(bounds, bbox, zOff).z(bounds.minZ)

  // Where each tool's centre may go. Boundary "model" (no rings, or a turned model's own
  // outline) cuts the stock DOWN TO the model: each centre runs its radius and a lead past
  // the box, so it comes down beside a side the model runs out to (src/cam/CLAUDE.md). A
  // closed boundary — the stock beyond may be real — of the box grown by 2R + lead, pulled
  // back in by R. The rougher's radius there is its grown one, or it could not come down
  // beside a side the allowance off it; a drawn limit is kept to with the tool itself.
  const outset = !params.boundaryRings?.length || !!params.boundaryIsModel
  const baseRings = params.boundaryRings?.length ? params.boundaryRings : [boxRing(bbox)]
  const open = !outset && !!params.boundaryOpen
  const finishExact = tool.type === 'ballnose' || tool.type === 'endmill'
  const roughExact = !!rough && !rough.corner
  const limitFor = (r: number, lead: number): { rings: Pt2[][]; area: CutArea } => {
    const rings = outset ? growRings(baseRings, 2 * r + lead) : baseRings
    return { rings, area: cutArea(rings, r, open) }
  }
  const roughR = rough ? (outset ? rough.wideRadius : rough.radius) : 0
  // A tool read off the grid reads `lean` wider beside a wall (`surfaceGrid`), and gets that
  // much more lead; its lean is the grid's, laid out on the most lead could make.
  const leanOn = (maxCells: number) => {
    const Ge = grow(bbox, 2 * reachMM + MAX_MODEL_LEAD_MM + 1)
    const n = (w: number) => Math.min(1500, Math.max(2, Math.ceil(w / cellSize) + 1))
    return surfaceGrid(Ge, n(Ge.width), n(Ge.height), maxCells).lean
  }
  const leadFor = (exact: boolean, maxCells: number) =>
    MODEL_LEAD_MM + (exact ? 0 : Math.min(MAX_MODEL_LEAD_MM - MODEL_LEAD_MM, leanOn(maxCells)))
  const finishLimit = limitFor(finishKernel.reachMM, leadFor(finishExact, 750))
  const roughLimit = rough ? limitFor(roughR, leadFor(roughExact, 350)) : undefined
  const G = grow(roughLimit ? unionBox(finishLimit.area.box, roughLimit.area.box) : finishLimit.area.box, reachMM + 1)

  const nx = Math.min(1500, Math.max(2, Math.ceil(G.width  / cellSize) + 1))
  const ny = Math.min(1500, Math.max(2, Math.ceil(G.height / cellSize) + 1))

  const grid = buildHeightMap(modelPositions, modelIndices, bounds, bbox, nx, ny,
    // Ground the model does not cover is a floor at its lowest point — a round relief in its
    // square box has nothing in the corners, and was left standing there, lifted over as if
    // it were a hole. A hole THROUGH the model is floor too, and is cut down to it.
    { gridBox: G, zOffsetMM: zOff, fill: floorZ })

  // HOLDING TABS are added to the model itself (cam/profile3dTabs): the height map is raised
  // and the mesh gains their top faces, so the grid surfaces, the exact drop cutters and the
  // waterline slicer all read them and no pass has a way round them. With none, the mesh and
  // the map are the model's own and nothing below changes.
  const strips = params.tabs?.length ? tabStrips(params.tabs, grid, nx, ny, G, floorZ) : []
  if (strips.length > 0) raiseGridForTabs(grid, nx, ny, G, strips)
  const { positions, indices } = meshWithTabs(modelPositions, modelIndices, bounds, bbox, zOff, strips)
  // The tabs run out past the model's box, which is all the drop cutters otherwise look in.
  const dropBox = strips.length > 0 ? unionBox(G, bbox) : undefined

  // How each pass reads the model: its gouge-free grid surface, and the exact surface where
  // it has one — a ball or an end mill dropped on the triangles (`ballDropCutter` /
  // `flatDropCutter`), which the grid reads high beside every steep wall by a cell or two.
  // A taper is read at the higher of its grid surface and an exact ball of its TIP's radius,
  // which lies wholly inside it. Every exact surface rests on the floor.
  const drop = (ball: boolean, r: number) => (ball ? ballDropCutter : flatDropCutter)(positions, indices, bounds, bbox, r, zOff, dropBox)
  const onFloor = (d: (x: number, y: number) => number | null) => (x: number, y: number) => Math.max(d(x, y) ?? -Infinity, floorZ)
  const finishSurface = computeToolSurface(grid, nx, ny, G, finishKernel)
  const finishPass: PassSetup = {
    surface: finishSurface, area: finishLimit.area,
    exact: finishExact ? onFloor(drop(tool.type === 'ballnose', tool.diameterMM / 2))
      : tool.type === 'taper' ? withGridFloor(onFloor(drop(true, tool.diameterMM / 2)), finishSurface, G)
        : undefined,
  }
  const emitter = (pass: PassSetup, depthMM: number, allowanceMM: number, motion: RasterMotion): PassEmitter => {
    const em = new PassEmitter(pass.surface, G, depthMM, allowanceMM, motion, pass.exact, pass.area)
    em.airAboveZ = -skipFlatTolMM
    return em
  }

  const finish = (stock: StockModel | null): MotionSegment[] => {
    const hand = passHand(params.finishDirection, params.spindleReverse)
    const em = emitter(finishPass, params.maxDepthMM, 0, {
      safeZ, rapidMmMin, rapidZMmMin, xyFeedMmMin: tool.xyFeedMmMin, zFeedMmMin: tool.zFeedMmMin,
      enter: finishKernel, stock,
      rampLegMM: params.rampIn ? 2 * tool.diameterMM : undefined,
    })
    if (stock) em.rest = { stock, tool: finishKernel }
    em.chordGuard = tool.type === 'endmill'
    if (params.finishStrategy === 'waterline') {
      generateWaterline(em, em.scanBox, {
        stepoverMM, maxDepthMM: params.maxDepthMM, toolDiameterMM: tool.diameterMM,
        cl: (x, y) => em.edgeTipZ(x, y),
        inside: em.inside,
        limit: finishPass.area.limit,
        needsCut: (x, y, z) => !em.inAir(z) && em.needsCut(x, y, z),
        hand,
        // A flat end mill's rings are read straight off the mesh, as a slicer reads a layer.
        slice: tool.type === 'endmill' && params.waterlineSlicer !== false
          ? flatWaterlineSlicer(positions, indices, bounds, bbox, tool.diameterMM / 2, zOff) : undefined,
      })
    } else {
      rasterInto(em, stepoverMM, params.rasterAngleDeg, 0, hand, true)
    }
    wallInto(em, finishPass.area.wall ?? [], 0, !!stock, hand)
    return em.done()
  }

  if (!rough || !roughLimit) return finish(null)

  // ── Two-pass: roughing + rest-machining finish ────────────────────────────
  // The rougher follows the surface of its tool GROWN by the allowance, so the allowance
  // stands on sides as on top; the stock model and its entries are the tool itself.
  const roughSurface = computeToolSurface(grid, nx, ny, G, rough.wideKernel, 350)
  perfLog(`[profile3d] roughSurface ${roughSurface.nx}×${roughSurface.ny} R=${rough.radius}mm stock=${rough.stockMM}mm | finishSurface ${finishSurface.nx}×${finishSurface.ny} R=${finishKernel.reachMM.toFixed(3)}mm`)
  const roughPass: PassSetup = {
    surface: roughSurface, area: roughLimit.area,
    exact: roughExact ? onFloor(drop(!rough.flat, rough.wideRadius)) : undefined,
  }
  // The model's depth off the raw height map, so the pass count is the model's, not the
  // dilated surface's.
  let rawMaxDepth = 0
  for (let i = 0; i < grid.length; i++) if (-grid[i] > rawMaxDepth) rawMaxDepth = -grid[i]
  // The stock the roughing leaves, for the entries of its later levels and of the finish.
  // Its margin takes in the stock just outside the model that either tool can touch.
  const stock = new StockModel(G, Math.max(rough.wideRadius, finishKernel.reachMM) + 1)
  stock.countWorkInside(finishLimit.rings, open ? 0 : finishKernel.reachMM)
  if (open) stock.clearOutside(baseRings)
  const roughingSegs = roughLevels(rough, roughPass, params.maxDepthMM, rawMaxDepth, stock, emitter,
    { safeZ, rapidMmMin, rapidZMmMin, rampLegMM: (params.roughingRampIn ?? params.rampIn) ? 4 * rough.radius : undefined })
  return withToolChange(roughingSegs, finish(stock), safeZ, params.finishingToolId ?? tool.id)
}

/** How one pass reads the model, and where its centre may go. */
interface PassSetup {
  surface: ToolSurface
  /** The exact surface, where the pass has one. */
  exact?: (x: number, y: number) => number | null
  area: CutArea
}

/** `exact` where it is higher, the grid surface everywhere — null where the grid has none. */
function withGridFloor(exact: (x: number, y: number) => number, surf: ToolSurface, G: BBox): (x: number, y: number) => number | null {
  return (x, y) => {
    const g = sampleGrid(x, y, surf.grid, surf.nx, surf.ny, G.minX, G.minY, surf.cellX, surf.cellY)
    return g === null ? null : Math.max(g, exact(x, y))
  }
}

/** A roughing pass's settings, resolved once from the params: its tool's radius and shape
 *  (a ball, or a flat end mill), its stepover, step down, allowance, angle and feeds. */
interface RoughPlan {
  /** `passHand` of the roughing. */
  hand: boolean | null
  radius: number
  /** A flat end mill; a bull nose (a corner radius). Neither: a ball. */
  flat: boolean
  corner: boolean
  /** The tool itself — what the stock model is carved with and entries are judged by. */
  kernel: ToolKernel
  /** The tool grown by the allowance (radius + allowance): the surface the roughing follows,
   *  raised by the allowance, so it stands on a side as well as on top. */
  wideRadius: number
  wideKernel: ToolKernel
  stepMM: number
  stepDownMM: number
  stockMM: number
  angleDeg: number
  xyFeedMmMin: number
  zFeedMmMin: number
}

/** The roughing pass the params ask for — null when they ask for none. */
function roughPlan(params: Profile3dParams, tool: Tool): RoughPlan | null {
  const radius = params.roughingRadiusMM
  if (radius === undefined || !(radius > 0) || params.roughingStepoverPercent === undefined) return null
  const flat = !!params.roughingFlat
  const corner = !flat && params.roughingCornerRadiusMM !== undefined && params.roughingCornerRadiusMM < radius
  const stockMM = Math.max(0, params.roughingStockAllowanceMM ?? 0.3)
  const cornerR = Math.max(0, params.roughingCornerRadiusMM ?? 0)
  // The same shape, every surface of it moved out by the allowance.
  const shape = (r: number, grow: number) => flat ? flatKernel(r) : corner ? bullKernel(r, cornerR + grow) : ballKernel(r)
  return {
    hand: passHand(params.roughingDirection, params.spindleReverse),
    radius, flat, corner,
    kernel: shape(radius, 0),
    wideRadius: radius + stockMM,
    wideKernel: shape(radius + stockMM, stockMM),
    stepMM: Math.max(0.01, radius * 2 * params.roughingStepoverPercent / 100),
    stepDownMM: params.roughingStepDownMM && params.roughingStepDownMM > 0 ? params.roughingStepDownMM : radius * 0.75,
    stockMM,
    angleDeg: params.roughingRasterAngleDeg ?? (params.rasterAngleDeg + 90),
    xyFeedMmMin: params.roughingXyFeedMmMin ?? tool.xyFeedMmMin,
    zFeedMmMin: params.roughingZFeedMmMin ?? tool.zFeedMmMin,
  }
}

/** Roughing, then a tool-change marker where it ended, then the finish. */
function withToolChange(rough: MotionSegment[], finish: MotionSegment[], safeZ: number, finishingToolId: string): MotionSegment[] {
  const last = rough[rough.length - 1]
  const change: MotionSegment = { x: last?.x ?? 0, y: last?.y ?? 0, z: safeZ, rapid: true, toolChange: finishingToolId }
  return [...rough, change, ...finish]
}
