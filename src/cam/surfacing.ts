import { zPasses } from './geom'
import { generatePocket } from './pocket'
import type { MotionSegment } from '../store/toolpathStore'
import type { Tool, PassDirection, CuttingDirection } from '../store/toolStore'

export interface SurfaceParams {
  widthMM: number
  heightMM: number
  depthMM: number
  stepDownMM: number
  stepoverPercent: number
  passAngleDeg: number
  safeHeightMM?: number
  /** Which way every pass cuts, in M3 terms — an M4 op's arrives swapped (`forSpindle`, in
   *  opJob). Climb keeps the uncut stock on the RIGHT of the feed, as every other cut does.
   *  Unset or 'mixed': the zigzag, byte-identical to every surface made before this existed. */
  direction?: PassDirection
}

function workpieceBounds(widthMM: number, heightMM: number) {
  return { minX: 0, minY: 0, maxX: widthMM, maxY: heightMM }
}

// Clip a raster-space scanline at height ry to the CNC-space workpiece rectangle.
// Returns [startRX, endRX] of the valid raster-X range, or null if the scanline
// misses the workpiece entirely.
// CNC coords: cx = rx*cosA - ry*sinA, cy = rx*sinA + ry*cosA
function clipScanline(
  ry: number, rsMinX: number, rsMaxX: number,
  cosA: number, sinA: number,
  minX: number, maxX: number, minY: number, maxY: number,
): [number, number] | null {
  let lo = rsMinX
  let hi = rsMaxX

  if (Math.abs(cosA) > 1e-10) {
    const xc = ry * sinA
    const t1 = (minX + xc) / cosA
    const t2 = (maxX + xc) / cosA
    lo = Math.max(lo, Math.min(t1, t2))
    hi = Math.min(hi, Math.max(t1, t2))
  } else {
    const cx = -ry * sinA
    if (cx < minX - 1e-10 || cx > maxX + 1e-10) return null
  }

  if (Math.abs(sinA) > 1e-10) {
    const yc = ry * cosA
    const t1 = (minY - yc) / sinA
    const t2 = (maxY - yc) / sinA
    lo = Math.max(lo, Math.min(t1, t2))
    hi = Math.min(hi, Math.max(t1, t2))
  } else {
    const cy = ry * cosA
    if (cy < minY - 1e-10 || cy > maxY + 1e-10) return null
  }

  if (lo > hi + 1e-10) return null
  return [lo, hi]
}

export function generateSurface(tool: Tool, params: SurfaceParams): MotionSegment[] {
  if (tool.type !== 'endmill' && tool.type !== 'ballnose') {
    throw new Error('Surfacing requires an end mill or ball nose tool')
  }
  const safeZ = params.safeHeightMM ?? 5
  const stepoverMM = tool.diameterMM * (params.stepoverPercent / 100)
  if (stepoverMM < 0.001) throw new Error('Stepover too small')

  const { minX, minY, maxX, maxY } = workpieceBounds(params.widthMM, params.heightMM)

  const θ = (params.passAngleDeg * Math.PI) / 180
  const cosA = Math.cos(θ)
  const sinA = Math.sin(θ)
  const cosB = Math.cos(-θ)
  const sinB = Math.sin(-θ)

  // Rotate workpiece corners into raster space (rotate by -θ) to find scanline extents
  const corners = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]
  const raster = corners.map(([x, y]) => [x * cosB - y * sinB, x * sinB + y * cosB])
  const rsMinX = Math.min(...raster.map((c) => c[0]))
  const rsMaxX = Math.max(...raster.map((c) => c[0]))
  const rsMinY = Math.min(...raster.map((c) => c[1]))
  const rsMaxY = Math.max(...raster.map((c) => c[1]))

  // Scanline positions in raster space. Stepping to `rsMaxY` and stopping there leaves
  // the far edge up to a whole stepover from the last pass, and the cutter only reaches
  // its own RADIUS past a pass — so above 50% stepover a strip of stock was left standing
  // along that edge. The last scanline is therefore placed ON the edge: the step before
  // it is short, which only overlaps, and every stepover setting now clears the stock.
  const scanlineRYs: number[] = []
  for (let ry = rsMinY; ry < rsMaxY - 1e-9; ry += stepoverMM) scanlineRYs.push(ry)
  scanlineRYs.push(rsMaxY)

  const zLevels = zPasses(params.depthMM, params.stepDownMM)
  const segs: MotionSegment[] = []
  segs.push({ x: minX, y: minY, z: safeZ, rapid: true })

  // ONE HAND: the scanlines step toward +ry, so the uncut stock lies on the +ry side of every
  // row — the LEFT of a row run toward +rx. Climb keeps it on the right, so climb runs every
  // row toward -rx, conventional toward +rx. Mixed (or unset) zigzags.
  const oneHand = params.direction === 'climb' || params.direction === 'conventional'
  const forward = params.direction === 'conventional'

  for (let level = 0; level < zLevels.length; level++) {
    const zDepth = zLevels[level]
    // A one-hand pass ends at the far edge, so it lifts and goes back for the next row. Over a
    // level below the first it rides 1 mm over the face the level above left, which is flat
    // and known; over the first it goes to safe height — a slab is surfaced BECAUSE its top is
    // not flat, and Z0 says nothing about how far above it the high spots stand.
    const liftZ = level === 0 ? safeZ : Math.min(safeZ, zLevels[level - 1] + 1)
    let firstInLevel = true
    let pass = -1
    let lastX = 0, lastY = 0

    for (const ry of scanlineRYs) {
      const clip = clipScanline(ry, rsMinX, rsMaxX, cosA, sinA, minX, maxX, minY, maxY)
      if (!clip) continue
      // A rotated raster's last scanline can graze a single corner. Nothing is
      // removed by a zero-length pass, so drop it rather than emit a doubled point.
      if (clip[1] - clip[0] < 1e-9) continue
      pass++

      // Zigzag: even passes left-to-right, odd passes right-to-left. One hand: every pass the
      // same way (see `forward` above).
      const [clipLo, clipHi] = clip
      const lowToHigh = oneHand ? forward : pass % 2 === 0
      const startRX = lowToHigh ? clipLo : clipHi
      const endRX = lowToHigh ? clipHi : clipLo

      // Rotate back to CNC space (+θ)
      const sx = startRX * cosA - ry * sinA
      const sy = startRX * sinA + ry * cosA
      const ex = endRX * cosA - ry * sinA
      const ey = endRX * sinA + ry * cosA

      if (firstInLevel) {
        segs.push({ x: sx, y: sy, z: safeZ, rapid: true })
        segs.push({ x: sx, y: sy, z: zDepth, rapid: false })
        firstInLevel = false
      } else if (oneHand) {
        // Up off the row just cut, across over the face, and fed back down at the next row's
        // start. Going back at depth would cut the row the other way, the very thing a one-hand
        // pass is asked not to do.
        segs.push({ x: lastX, y: lastY, z: liftZ, rapid: true })
        segs.push({ x: sx, y: sy, z: liftZ, rapid: true })
        segs.push({ x: sx, y: sy, z: zDepth, rapid: false })
      } else {
        // Stay at cut depth and FEED across to the next scanline's start. The link
        // runs along the stock edge into ground no pass has touched yet (the next
        // row's start is uncut by definition), so a rapid here is a G0 into stock.
        segs.push({ x: sx, y: sy, z: zDepth, rapid: false })
      }
      segs.push({ x: ex, y: ey, z: zDepth, rapid: false })
      lastX = ex
      lastY = ey
    }

    if (!firstInLevel) {
      segs.push({ x: lastX, y: lastY, z: safeZ, rapid: true })
    }
  }

  return segs
}

export interface SurfaceInShapeParams extends Omit<SurfaceParams, 'widthMM' | 'heightMM'> {
  /** Which way the pass along the shape's own wall goes, in M3 terms. */
  wallDirection: CuttingDirection
}

/**
 * Surface only the inside of a closed shape: a shallow rastered pocket. The cutter stays inside
 * the line, goes round a hole in the shape, and finishes along the wall.
 *
 * Two things a slab asks for that a pocket does not. It is surfaced BECAUSE its top is not flat,
 * and Z0 says nothing about how far above it the high spots stand: a pocket comes down at rapid
 * to just over Z0, this feeds all the way from safe height (see `liftZ` above). And it goes in on
 * a slope, always: it starts in the middle of the stock, where a surfacing bit that does not cut
 * at its centre cannot go straight down.
 */
export function generateSurfaceInShape(shapeD: string, tool: Tool, params: SurfaceInShapeParams): MotionSegment[] {
  return generatePocket(shapeD, tool, {
    strategy: 'raster', depthMM: params.depthMM, stepDownMM: params.stepDownMM,
    stepoverPercent: params.stepoverPercent, angle: params.passAngleDeg,
    direction: params.wallDirection, fillDirection: params.direction,
    islandDs: [], rampIn: true, startZMM: 0, safeHeightMM: params.safeHeightMM,
  }).map((s) => (s.rapid && s.z >= 0 && s.z < (params.safeHeightMM ?? 5) - 1e-9 ? { ...s, rapid: false } : s))
}
