import * as opentype from 'opentype.js'
import { loadSvgStrokeShim } from './svgStrokeFont'
import { fmt4 as f } from '../util/num'
import { areaPathsD, FillRule, unionD } from 'clipper2-ts'
import { flattenPath, signedArea } from '../cam/pathFlattener'
import { fromCP, toCP, type CPRing } from '../cam/clipperAdapters'
import { ringToD } from './polyOps'
import { DEFAULT_FONT_FAMILY, fontDef, isOwnFont, replacedFontSize } from './fontLibrary'
import { listOwnFonts, readOwnFont } from './ownFontStore'

export interface TextParams {
  type: 'text'
  x: number
  y: number
  text: string
  fontSize: number
  fontFamily: string
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fontCache = new Map<string, any>()
const fontPromises = new Map<string, Promise<void>>()

// What is drawn from a font has to be drawn again when the font arrives: a count that goes up with
// each one that lands, and a way to hear of it (React's useSyncExternalStore).
let fontsLanded = 0
const fontListeners = new Set<() => void>()
export const fontsVersion = (): number => fontsLanded
export const onFontsLanded = (f: () => void): (() => void) => { fontListeners.add(f); return () => { fontListeners.delete(f) } }
function fontLanded() { fontsLanded++; for (const f of fontListeners) f() }

/** opentype.js throws on letter substitutions it does not know, for the whole text (Oswald, Lora,
 *  Great Vibes). Such a font is drawn without substitutions: plain letters, kerning kept. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function survivesSubstitutions(font: any): any {
  const own = font.stringToGlyphs
  font.stringToGlyphs = function (...args: unknown[]) {
    try {
      return own.apply(this, args)
    } catch (err) {
      if (!font.tables.gsub) throw err
      font.tables.gsub = undefined
      return own.apply(this, args)
    }
  }
  return font
}

/** The font file's bytes as a font. Throws when it is not one opentype.js reads. */
export const parseFont = (bytes: ArrayBuffer) => survivesSubstitutions(opentype.parse(bytes))

export async function loadFont(family: string): Promise<void> {
  // The list of the user's own is read when one is first asked for.
  if (isOwnFont(family) && !fontDef(family)) await listOwnFonts()
  const def = fontDef(family)
  if (!def || fontCache.has(def.family)) return
  const existing = fontPromises.get(def.family)
  if (existing) return existing

  const p = (async () => {
    try {
      // Single-stroke SVG-font face (e.g. Relief SingleLine).
      if (def.svg) {
        const shim = await loadSvgStrokeShim(def.svg)
        if (!shim) throw new Error(`SVG stroke font "${def.svg}" not found`)
        fontCache.set(def.family, shim)
        fontLanded()
        return
      }
      let bytes: ArrayBuffer | undefined
      if (def.url) {
        const res = await fetch(def.url)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        bytes = await res.arrayBuffer()
      } else {
        bytes = await readOwnFont(def.family)
        if (!bytes) throw new Error('no longer stored')
      }
      fontCache.set(def.family, parseFont(bytes))
      fontLanded()
    } catch (err) {
      console.warn(`[textGenerator] Failed to load font "${family}":`, err)
      // Forget the attempt, or every later loadFont returns this settled promise and a
      // transient failure (offline before the fonts were cached) lasts the whole session.
      fontPromises.delete(def.family)
    }
  })()

  fontPromises.set(def.family, p)
  return p
}

/** One of the user's own was deleted, or another file came in under its name. */
export function forgetFont(family: string): void {
  fontCache.delete(family)
  fontPromises.delete(family)
  fontLanded()
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getFont(family: string): any | null {
  const def = fontDef(family)
  return (def && fontCache.get(def.family)) ?? null
}

export const isFontLoaded = (family: string): boolean => getFont(family) !== null

/** The characters of `text` a loaded font has no letter for: they come out as a box or a gap. */
export function missingLetters(family: string, text: string): string[] {
  const font = getFont(family)
  if (!font) return []
  return [...new Set(text)].filter((ch) => ch.trim() && !font.hasChar(ch))
}

/** The font a text is drawn with: its own, or while that is not here the default as a stand-in. */
const drawnWith = (family: string) => getFont(family) ?? getFont(DEFAULT_FONT_FAMILY)

/** Cap-height scaling: the font size the font is asked for so the text's size is the CAP height. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function scaledSizeFor(font: any, { fontFamily, fontSize }: TextParams): number {
  // sCapHeight is in font units; fall back to ascender if absent.
  let capHeight: number = font.tables?.os2?.sCapHeight || font.ascender
  // Some fonts state it wrong (Rye 363 for an H of 1550), so the H itself has the last word.
  const h: number = font.charToGlyph && font.hasChar('H') ? font.charToGlyph('H').getBoundingBox().y2 : 0
  if (h > 0 && Math.abs(capHeight - h) > 0.02 * h) capHeight = h
  return fontSize * replacedFontSize(fontFamily) * (font.unitsPerEm / capHeight)
}

/** A font path's commands (screen Y-down, as opentype.js and the stroke shim both give them)
 *  as a CNC Y-up d string, moved by (bx, by). */
export function commandsToD(commands: any[], bx: number, by: number): string {
  const cmds: string[] = []
  for (const cmd of commands) {
    switch (cmd.type) {
      case 'M':
        cmds.push(`M${f(bx + cmd.x)},${f(by - cmd.y)}`)
        break
      case 'L':
        cmds.push(`L${f(bx + cmd.x)},${f(by - cmd.y)}`)
        break
      case 'C':
        cmds.push(
          `C${f(bx + cmd.x1)},${f(by - cmd.y1)},${f(bx + cmd.x2)},${f(by - cmd.y2)},${f(bx + cmd.x)},${f(by - cmd.y)}`
        )
        break
      case 'Q':
        cmds.push(`Q${f(bx + cmd.x1)},${f(by - cmd.y1)},${f(bx + cmd.x)},${f(by - cmd.y)}`)
        break
      case 'Z':
        cmds.push('Z')
        break
    }
  }
  return cmds.join(' ')
}

// ─── Letters that run into each other ─────────────────────────────────────────
//
// A script font joins its letters by overlapping them. Filled as a font is, that is one shape;
// everything here reads a path by even-odd, where the overlap is a hole. So letters that overlap
// are made one outline. Only those: the rest keep their curves exactly as the font has them.

/** Chord tolerance of a merged outline, mm. */
const MERGE_TOL = 0.01

interface Letter { d: string; rings: CPRing[]; x1: number; y1: number; x2: number; y2: number }

function letterOf(d: string): Letter {
  const rings = flattenPath(d, MERGE_TOL).filter((r) => r.length >= 3).map(toCP)
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
  for (const r of rings) for (const p of r) {
    x1 = Math.min(x1, p.x); x2 = Math.max(x2, p.x); y1 = Math.min(y1, p.y); y2 = Math.max(y2, p.y)
  }
  return { d, rings, x1, y1, x2, y2 }
}

/** The rings as the font fills them, or null when even-odd fills them the same. */
function mergedRings(rings: CPRing[]): CPRing[] | null {
  const filled = unionD(rings, [], FillRule.NonZero, 4)
  const area = Math.abs(areaPathsD(filled))
  const evenOdd = Math.abs(areaPathsD(unionD(rings, [], FillRule.EvenOdd, 4)))
  return Math.abs(area - evenOdd) > 1e-5 * area ? filled : null
}

function joinLetters(ds: string[]): string {
  const letters = ds.filter(Boolean).map(letterOf)
  // Runs of letters that overlap, each letter tried against every one its box touches.
  const group = letters.map((_, i) => i)
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])))
  letters.forEach((a, i) => {
    for (let j = i + 1; j < letters.length; j++) {
      const b = letters[j]
      if (a.x2 <= b.x1 || b.x2 <= a.x1 || a.y2 <= b.y1 || b.y2 <= a.y1) continue
      if (root(i) !== root(j) && mergedRings([...a.rings, ...b.rings])) group[root(j)] = root(i)
    }
  })
  return letters.map((letter, i) => {
    if (root(i) !== i) return ''
    const members = letters.filter((_, j) => root(j) === i)
    const merged = mergedRings(members.flatMap((m) => m.rings))
    if (!merged) return letter.d
    // Wound as the font winds its letters, which is not the way clipper does.
    const same = areaPathsD(letter.rings) > 0
    return merged.map(fromCP).map((r) => ringToD(r, signedArea(r) > 0 === same)).join(' ')
  }).filter(Boolean).join(' ')
}

/** Generate SVG d string from TextParams in CNC Y-up space. Returns '' if font not loaded yet. */
export function generateTextD(params: TextParams): string {
  const font = drawnWith(params.fontFamily)
  if (!font || !params.text.trim()) return ''
  const size = scaledSizeFor(font, params)
  // The path is in screen Y-down coords; we flip Y for CNC Y-up. Single strokes have no fill to join.
  if (!font.getPaths) return commandsToD(font.getPath(params.text, 0, 0, size).commands, params.x, params.y)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return joinLetters(font.getPaths(params.text, 0, 0, size).map((p: any) => commandsToD(p.commands, params.x, params.y)))
}

/**
 * One letter of a text object, laid out as the Text tool lays it — kerning included — for
 * placing letters one by one (tools/alongPath). `x` is the letter's pen position along the
 * baseline and `advance` how far the pen then moves, both in mm; `d` is the letter alone,
 * CNC Y-up, its pen at the origin and its baseline on y = 0 ('' for a space).
 */
export interface GlyphRun { x: number; advance: number; d: string }

/** The letters of `params.text`, or null while its font is not loaded. */
export function textGlyphRuns(params: TextParams): GlyphRun[] | null {
  const font = drawnWith(params.fontFamily)
  if (!font) return null
  const size = scaledSizeFor(font, params)
  if (typeof font.getGlyphRuns === 'function') {
    return font.getGlyphRuns(params.text, size).map((g: any) => ({ x: g.x, advance: g.advance, d: commandsToD(g.path.commands, 0, 0) }))
  }
  const runs: GlyphRun[] = []
  // opentype.js: forEachGlyph applies kerning to the pen position it hands back.
  font.forEachGlyph(params.text, 0, 0, size, undefined, (glyph: any, gx: number, _gy: number, fs: number) => {
    const path = glyph.getPath(0, 0, fs)
    runs.push({ x: gx, advance: ((glyph.advanceWidth ?? 0) * fs) / font.unitsPerEm, d: commandsToD(path.commands, 0, 0) })
  })
  return runs
}
