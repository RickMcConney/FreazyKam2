// The Text tool's fonts. All are files of the app itself (public/fonts), also offline: none is
// ever fetched from a font service, which would see who draws what. To add one, run
// build/add-font.mjs and list it here.

const BASE = import.meta.env.BASE_URL

export const FONT_CATEGORIES = ['Stencil', 'Sans', 'Serif', 'Script', 'Display', 'Mono', 'Engraving'] as const
export type FontCategory = typeof FONT_CATEGORIES[number]

// `svg` marks a single-stroke font in the SVG-font format (value = asset URL). It
// renders as open strokes — ideal for engraving — and flows through the same
// getPath() interface as the TTF/WOFF outline fonts loaded from `url`.
export interface FontDef { label: string; family: string; category: FontCategory; url?: string; svg?: string }

// The single-stroke face, named so anything that needs engravable text for its
// own reasons (the gear's tooth-count number) asks for it by this constant rather
// than by a string literal that can drift from the AVAILABLE_FONTS entry.
export const SINGLE_LINE_FONT_FAMILY = 'Relief SingleLine'

export const DEFAULT_FONT_FAMILY = 'Roboto'

const font = (category: FontCategory, family: string, file: string): FontDef =>
  ({ label: family, family, category, url: `${BASE}fonts/${file}` })

/** A font build/add-font.mjs brought in: its file is named after the family. */
const added = (category: FontCategory, family: string): FontDef =>
  font(category, family, `${family.toLowerCase().replace(/ /g, '-')}-latin-400-normal.woff`)

export const AVAILABLE_FONTS: FontDef[] = [
  // Every counter is bridged, so a letter cut right through keeps its middle (fontLibrary.test.ts).
  added('Stencil', 'Allerta Stencil'),
  added('Stencil', 'Big Shoulders Stencil'),
  added('Stencil', 'Black Ops One'),
  added('Stencil', 'Keania One'),
  added('Stencil', 'Saira Stencil'),
  added('Stencil', 'Saira Stencil One'),
  added('Stencil', 'Sirin Stencil'),
  added('Stencil', 'Stardos Stencil'),

  added('Sans', 'Anton'),
  added('Sans', 'Bebas Neue'),
  added('Sans', 'Fredoka'),
  added('Sans', 'Josefin Sans'),
  added('Sans', 'Lato'),
  added('Sans', 'Montserrat'),
  font('Sans', 'Open Sans', 'open-sans-regular.woff'),
  added('Sans', 'Oswald'),
  added('Sans', 'Poppins'),
  added('Sans', 'Raleway'),
  font('Sans', 'Roboto', 'Roboto-Regular.ttf'),

  added('Serif', 'Abril Fatface'),
  added('Serif', 'Alfa Slab One'),
  added('Serif', 'Cinzel'),
  added('Serif', 'Cormorant Garamond'),
  added('Serif', 'Lora'),
  added('Serif', 'Merriweather'),
  added('Serif', 'Playfair Display'),
  added('Serif', 'Tinos'),

  added('Script', 'Caveat'),
  added('Script', 'Comic Neue'),
  added('Script', 'Dancing Script'),
  added('Script', 'Great Vibes'),
  added('Script', 'Lobster'),
  added('Script', 'Pacifico'),
  added('Script', 'Sacramento'),
  added('Script', 'Satisfy'),

  added('Display', 'Bangers'),
  added('Display', 'MedievalSharp'),
  added('Display', 'Righteous'),
  added('Display', 'Rye'),
  added('Display', 'Special Elite'),
  added('Display', 'Uncial Antiqua'),
  added('Display', 'UnifrakturMaguntia'),

  font('Mono', 'Cousine Bold', 'cousine-latin-700-normal.woff'),
  added('Mono', 'Courier Prime'),
  font('Mono', 'Roboto Mono', 'roboto-mono-regular.woff'),

  // Single-stroke engraving font (Relief SingleLine, OFL) — open strokes ideal for V-bit/engrave
  { label: 'Relief SingleLine (single-line)', family: SINGLE_LINE_FONT_FAMILY, category: 'Engraving', svg: `${BASE}fonts/ReliefSingleLineSVG-Regular.svg` },
  font('Engraving', 'AV Hershey Complex Heavy', 'AVHersheyComplexHeavy.ttf'),
  font('Engraving', 'AV Hershey Simplex Light', 'AVHersheySimplexLight.ttf'),
]

/** Fonts the app once had and had no right to pass on, and the one that draws their text now.
 *  A text keeps the family it was made with, and its outline until it is edited. `size` is for
 *  Comic Sans, whose file misstated its capitals' height: its text came out smaller than asked. */
const REPLACED: Record<string, { by: string; size: number }> = {
  'Comic Sans MS': { by: 'Comic Neue', size: 1554 / 2257 },
  'Courier New Bold': { by: 'Cousine Bold', size: 1 },
  'Times New Roman': { by: 'Tinos', size: 1 },
}

/** The font that draws `family`; undefined when this app does not have it. */
export function fontDef(family: string): FontDef | undefined {
  const name = isReplacedFont(family) ? REPLACED[family].by : family
  return AVAILABLE_FONTS.find((f) => f.family === name)
}
export const isReplacedFont = (family: string): boolean => Object.prototype.hasOwnProperty.call(REPLACED, family)
export const replacedFontSize = (family: string): number => (isReplacedFont(family) ? REPLACED[family].size : 1)

/** True for single-stroke faces (SVG-stroke) — text renders as open strokes. */
export const isSingleStrokeFont = (family: string): boolean => !!fontDef(family)?.svg
