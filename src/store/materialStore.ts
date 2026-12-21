// THE MATERIAL LIBRARY: the materials stock can be cut from, and the numbers Auto Feeds
// works from for each (hardness, chip load, a surface-speed ceiling).
//
// The built-ins (MATERIAL_INFO) always exist; editing one keeps the edit here as an
// override, and Restore default drops it. The user's own materials are added beside them,
// blank or as a copy of another, under ids of their own. Kept in this browser, like the
// tool library; a project carries the numbers of the material it uses (`materialDef`), so
// it cuts the same on another computer — see adoptProjectMaterial.

import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { MATERIAL_COLORS } from '../colors'
import { persist } from 'zustand/middleware'
import { uid } from '../uid'
import { BUILTIN_MATERIALS, MATERIAL_INFO, isBuiltinMaterial, type BuiltinMaterial, type Material, type MaterialInfo, type MaterialKind } from './workpieceStore'

export interface CustomMaterial extends MaterialInfo { id: string }

interface MaterialState {
  /** Edited built-ins: only the ones changed, whole. */
  overrides: Partial<Record<BuiltinMaterial, MaterialInfo>>
  custom: CustomMaterial[]
  /** A new material — a copy of `from` if given — and its id. */
  addMaterial: (from?: Material) => string
  updateMaterial: (id: Material, patch: Partial<MaterialInfo>) => void
  /** A user's own material only: the built-ins cannot be deleted. */
  deleteMaterial: (id: string) => void
  /** A built-in back to the numbers it ships with. */
  resetBuiltin: (id: BuiltinMaterial) => void
}

const KINDS: MaterialKind[] = ['wood', 'plastic', 'metal']
const finitePos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

/** A material as read from a file or old storage: every number usable, or the fallback's. */
export function normalizeMaterialInfo(v: unknown, fallback: MaterialInfo = MATERIAL_INFO.other): MaterialInfo {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const out: MaterialInfo = {
    label: typeof o.label === 'string' && o.label.trim() ? o.label : fallback.label,
    kind: KINDS.includes(o.kind as MaterialKind) ? o.kind as MaterialKind : fallback.kind,
    hardness: finitePos(o.hardness) ? o.hardness : fallback.hardness,
    chipLoadMM: finitePos(o.chipLoadMM) ? o.chipLoadMM : fallback.chipLoadMM,
  }
  if (finitePos(o.maxSurfaceSpeedMMin)) out.maxSurfaceSpeedMMin = o.maxSurfaceSpeedMMin
  if (typeof o.look === 'string' && isBuiltinMaterial(o.look)) out.look = o.look
  if (typeof o.color === 'string' && HEX_COLOR.test(o.color)) out.color = o.color.toLowerCase()
  return out
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i

export const useMaterialStore = create<MaterialState>()(
  persist(
    (set, get) => ({
      overrides: {},
      custom: [],
      addMaterial: (from) => {
        const id = uid('mat')
        const base = from ? materialInfo(from) : MATERIAL_INFO.other
        const look = from ? materialLook(from) : 'other'
        const name = from ? `${base.label} copy` : 'New material'
        set((s) => ({ custom: [...s.custom, { ...base, id, label: name, look }] }))
        return id
      },
      updateMaterial: (id, patch) => {
        if (isBuiltinMaterial(id)) {
          const next: MaterialInfo = { ...materialInfo(id), ...patch }
          // A built-in's own texture and colour are no change: stored as absent.
          if (next.look === id) delete next.look
          if (!next.color) delete next.color
          // Edited back to how it ships — numbers and looks: it is the built-in again, not an edit.
          if (sameMaterial(next, MATERIAL_INFO[id]) && !next.look && !next.color) { get().resetBuiltin(id); return }
          set((s) => ({ overrides: { ...s.overrides, [id]: next } }))
          return
        }
        set((s) => ({ custom: s.custom.map((m) => {
          if (m.id !== id) return m
          const next = { ...m, ...patch, id }
          if (!next.color) delete next.color
          return next
        }) }))
      },
      deleteMaterial: (id) => set((s) => ({ custom: s.custom.filter((m) => m.id !== id) })),
      resetBuiltin: (id) => {
        const { [id]: _drop, ...rest } = get().overrides
        set({ overrides: rest })
      },
    }),
    {
      name: 'freazykam-materials',
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<MaterialState>
        const overrides: Partial<Record<BuiltinMaterial, MaterialInfo>> = {}
        for (const [k, v] of Object.entries(p.overrides ?? {})) {
          if (isBuiltinMaterial(k)) overrides[k] = normalizeMaterialInfo(v, MATERIAL_INFO[k])
        }
        const custom = Array.isArray(p.custom)
          ? p.custom.filter((m) => m && typeof m.id === 'string' && !isBuiltinMaterial(m.id))
            .map((m) => ({ ...normalizeMaterialInfo(m), id: m.id }))
          : []
        return { ...current, overrides, custom }
      },
    },
  ),
)

/** The numbers a material is cut with now: a user's own, an edited built-in, or the
 *  built-in as it ships. An id this browser does not know reads as Other. */
export function materialInfo(id: Material, s: Pick<MaterialState, 'overrides' | 'custom'> = useMaterialStore.getState()): MaterialInfo {
  if (isBuiltinMaterial(id)) return s.overrides[id] ?? MATERIAL_INFO[id]
  return s.custom.find((m) => m.id === id) ?? MATERIAL_INFO.other
}

/** Whether the library knows this material. */
export function materialExists(id: Material): boolean {
  return isBuiltinMaterial(id) || useMaterialStore.getState().custom.some((m) => m.id === id)
}

/** The built-in whose texture a material is drawn with: its grain in 3D, and its colour
 *  wherever the material has none of its own (see materialColors). */
export function materialLook(id: Material, s?: Pick<MaterialState, 'overrides' | 'custom'>): BuiltinMaterial {
  const info = materialInfo(id, s)
  return info.look ?? (isBuiltinMaterial(id) ? id : 'other')
}

export interface MaterialColors {
  /** The stock in a light theme, and the swatch. */
  light: string
  /** The stock in a dark theme: the same colour, darker. */
  dark: string
  /** For the 3D view, as 0xRRGGBB. */
  three: number
  opacity?: number
}

/** How a colour is drawn in a dark theme: about half as bright, as the built-ins' are. */
const DARK_FACTOR = 0.5

/** The colours a material is drawn with: its own colour if it has one, else its texture's. */
export function materialColors(id: Material, s?: Pick<MaterialState, 'overrides' | 'custom'>): MaterialColors {
  const look = materialLook(id, s)
  const base = MATERIAL_COLORS[look]
  const color = materialInfo(id, s).color
  if (!color) return base
  const n = parseInt(color.slice(1), 16)
  const dark = [16, 8, 0].map((sh) => Math.round(((n >> sh) & 255) * DARK_FACTOR).toString(16).padStart(2, '0')).join('')
  return { light: color, dark: `#${dark}`, three: n, ...(base.opacity ? { opacity: base.opacity } : {}) }
}

/** For React: a material's colours, re-read whenever the library changes. */
export function useMaterialColors(id: Material): MaterialColors {
  return useMaterialStore(useShallow((s) => materialColors(id, s)))
}

/** Whether a built-in has been edited away from the numbers it ships with. */
export function isEditedBuiltin(id: Material): boolean {
  return isBuiltinMaterial(id) && !!useMaterialStore.getState().overrides[id]
}

/** For React: the material's numbers, re-read whenever the library changes. */
export function useMaterialInfo(id: Material): MaterialInfo {
  return useMaterialStore((s) => materialInfo(id, s))
}

const SAME_KEYS = ['label', 'kind', 'hardness', 'chipLoadMM', 'maxSurfaceSpeedMMin'] as const
/** Whether two materials cut alike (and are called alike). The look is only drawing. */
export function sameMaterial(a: MaterialInfo, b: MaterialInfo): boolean {
  return SAME_KEYS.every((k) => a[k] === b[k])
}

/**
 * The material an opened project cuts with. The project carries the numbers it was made
 * with (`def`); if this browser has the same material with the same numbers, that is it.
 * If not — a material this browser has never seen, or one edited since — the project's
 * numbers come in as a material of the library's own, so the project cuts as it did when
 * it was saved, and the user's library is not changed under them. Opening the same file
 * again finds that copy rather than adding another. A project saved before materials
 * travelled with it (no `def`) keeps its id, as it always did.
 */
export function adoptProjectMaterial(id: Material, def: unknown): Material {
  if (def === undefined || def === null) return id
  const fallback = isBuiltinMaterial(id) ? MATERIAL_INFO[id] : MATERIAL_INFO.other
  const want = normalizeMaterialInfo(def, fallback)
  const st = useMaterialStore.getState()
  if (materialExists(id) && sameMaterial(materialInfo(id), want)) return id
  // Already brought in by an earlier open of this (or a like) file.
  const known = st.custom.find((m) => sameMaterial(m, want) || sameMaterial(m, { ...want, label: `${want.label} (from project)` }))
  if (known) return known.id
  const taken = materialExists(id)
  const newId = taken || isBuiltinMaterial(id) ? uid('mat') : id
  const look = want.look ?? (isBuiltinMaterial(id) ? id : 'other')
  const label = taken ? `${want.label} (from project)` : want.label
  useMaterialStore.setState({ custom: [...st.custom, { ...want, look, label, id: newId }] })
  return newId
}

/** For React: re-render when the library changes, wherever `materialInfo` is read. */
export function useMaterialLibrary(): MaterialState {
  return useMaterialStore()
}

// ─── Settings file (.fkset) ─────────────────────────────────────────────────────

/** The library as a settings file carries it. */
export function materialLibrarySection(): { overrides: MaterialState['overrides']; custom: CustomMaterial[] } {
  const { overrides, custom } = useMaterialStore.getState()
  return { overrides, custom }
}

export interface MaterialMergePlan {
  overrides: MaterialState['overrides']
  custom: CustomMaterial[]
  added: string[]
  /** Of `added`: built-ins the file gives new numbers to (the user's own were as shipped). */
  edited: string[]
  copied: string[]
  same: number
}

/**
 * The library with a settings file's materials joined to it. Like the tool library's
 * merge it never overwrites: a material of the file that the user already has, alike,
 * counts as the same; one under an id the user already uses for something else comes in
 * as a copy under a new id. An edited built-in in the file applies only where the user's
 * own built-in is as it ships; where the user edited it too, the file's version comes in
 * as a material of its own beside it.
 */
export function planMaterialMerge(section: unknown, s: Pick<MaterialState, 'overrides' | 'custom'> = useMaterialStore.getState()): MaterialMergePlan {
  const o = (section && typeof section === 'object' ? section : {}) as Record<string, unknown>
  const overrides = { ...s.overrides }
  const custom = [...s.custom]
  const plan: MaterialMergePlan = { overrides, custom, added: [], edited: [], copied: [], same: 0 }
  const now = (id: Material) => materialInfo(id, { overrides, custom })
  const asCopy = (m: MaterialInfo) => {
    if (custom.some((c) => sameMaterial(c, m))) { plan.same++; return }
    custom.push({ ...m, id: uid('mat') })
    plan.copied.push(m.label)
  }
  const fileOverrides = o.overrides && typeof o.overrides === 'object' ? o.overrides as Record<string, unknown> : {}
  for (const [k, v] of Object.entries(fileOverrides)) {
    if (!isBuiltinMaterial(k)) continue
    const m = normalizeMaterialInfo(v, MATERIAL_INFO[k])
    if (sameMaterial(now(k), m)) { plan.same++; continue }
    if (!overrides[k]) { overrides[k] = m; plan.added.push(m.label); plan.edited.push(m.label); continue }
    asCopy({ ...m, look: m.look ?? k })
  }
  for (const raw of Array.isArray(o.custom) ? o.custom : []) {
    const id = raw && typeof raw === 'object' && typeof (raw as { id?: unknown }).id === 'string' ? (raw as { id: string }).id : ''
    const m = normalizeMaterialInfo(raw)
    const mine = custom.find((c) => c.id === id)
    if (mine && sameMaterial(mine, m)) { plan.same++; continue }
    if (!id || mine || isBuiltinMaterial(id)) { asCopy(m); continue }
    if (custom.some((c) => sameMaterial(c, m))) { plan.same++; continue }
    custom.push({ ...m, id })
    plan.added.push(m.label)
  }
  return plan
}

const KIND_ORDER: MaterialKind[] = ['wood', 'plastic', 'metal']

/** Every material the library has, built-ins first, then the user's own. */
export function allMaterials(s: Pick<MaterialState, 'custom'> = useMaterialStore.getState()): Material[] {
  return [...BUILTIN_MATERIALS, ...s.custom.map((m) => m.id)]
}

/** The materials grouped wood → plastic → metal (the kind decides how thin a chip the
 *  material tolerates), softest → hardest within each group. */
export function materialGroups(s: Pick<MaterialState, 'overrides' | 'custom'> = useMaterialStore.getState()): { kind: MaterialKind; materials: Material[] }[] {
  return KIND_ORDER.map((kind) => ({
    kind,
    materials: allMaterials(s)
      .filter((m) => materialInfo(m, s).kind === kind)
      .sort((a, b) => materialInfo(a, s).hardness - materialInfo(b, s).hardness),
  }))
}
