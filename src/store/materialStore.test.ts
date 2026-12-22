import { beforeEach, describe, expect, it } from 'vitest'
import { MATERIAL_INFO } from './workpieceStore'
import { adoptProjectMaterial, materialColors, materialExists, materialGroups, materialInfo, materialLook, materialLibrarySection, normalizeMaterialInfo, planMaterialMerge, useMaterialStore } from './materialStore'
import { MATERIAL_COLORS } from '../colors'

beforeEach(() => useMaterialStore.setState({ overrides: {}, custom: [] }))

describe('material library', () => {
  it('reads a built-in as it ships until it is edited, and back after Restore default', () => {
    const s = useMaterialStore.getState()
    expect(materialInfo('oak')).toEqual(MATERIAL_INFO.oak)
    s.updateMaterial('oak', { hardness: 1.6 })
    expect(materialInfo('oak').hardness).toBe(1.6)
    s.resetBuiltin('oak')
    expect(materialInfo('oak')).toEqual(MATERIAL_INFO.oak)
  })

  it('drops the edit when a built-in is edited back to its own numbers', () => {
    const s = useMaterialStore.getState()
    s.updateMaterial('pine', { hardness: 0.9 })
    s.updateMaterial('pine', { hardness: MATERIAL_INFO.pine.hardness })
    expect(useMaterialStore.getState().overrides.pine).toBeUndefined()
  })

  it('adds a copy that looks like its source and is listed with its kind', () => {
    const id = useMaterialStore.getState().addMaterial('walnut')
    expect(materialInfo(id).label).toBe('Walnut copy')
    expect(materialLook(id)).toBe('walnut')
    expect(materialGroups().find((g) => g.kind === 'wood')!.materials).toContain(id)
    useMaterialStore.getState().deleteMaterial(id)
    expect(materialExists(id)).toBe(false)
  })

  it('reads an unknown id as Other', () => {
    expect(materialInfo('mat-nope')).toEqual(MATERIAL_INFO.other)
  })
})

describe('a material\'s texture and colour', () => {
  it('draws a built-in with its own texture and colour until they are changed', () => {
    expect(materialLook('mdf')).toBe('mdf')
    expect(materialColors('mdf')).toEqual(MATERIAL_COLORS.mdf)
  })

  it('keeps a colour of its own, darker in a dark theme, over the texture', () => {
    useMaterialStore.getState().updateMaterial('mdf', { color: '#202020' })
    expect(materialLook('mdf')).toBe('mdf')
    expect(materialColors('mdf')).toEqual({ light: '#202020', dark: '#101010', three: 0x202020 })
    // The numbers it cuts with are untouched.
    expect(materialInfo('mdf').hardness).toBe(MATERIAL_INFO.mdf.hardness)
  })

  it('lets a built-in take another texture, and keeps the edit', () => {
    useMaterialStore.getState().updateMaterial('plywood', { look: 'walnut' })
    expect(materialLook('plywood')).toBe('walnut')
    expect(useMaterialStore.getState().overrides.plywood).toBeDefined()
  })

  it('is the built-in again once its own texture and colour are back', () => {
    const s = useMaterialStore.getState()
    s.updateMaterial('oak', { look: 'walnut', color: '#123456' })
    s.updateMaterial('oak', { look: 'oak', color: undefined })
    expect(useMaterialStore.getState().overrides.oak).toBeUndefined()
  })

  it('keeps an acrylic texture\'s see-through with a colour of its own', () => {
    const id = useMaterialStore.getState().addMaterial('acrylic')
    useMaterialStore.getState().updateMaterial(id, { color: '#cc2222' })
    expect(materialColors(id).opacity).toBe(MATERIAL_COLORS.acrylic.opacity)
    useMaterialStore.getState().updateMaterial(id, { color: undefined })
    expect(materialInfo(id).color).toBeUndefined()
  })

  it('reads only a #rrggbb colour from a file', () => {
    expect(normalizeMaterialInfo({ ...MATERIAL_INFO.pine, color: '#AABBCC' }).color).toBe('#aabbcc')
    expect(normalizeMaterialInfo({ ...MATERIAL_INFO.pine, color: 'red' }).color).toBeUndefined()
  })

  it('a project brings its material\'s colour along', () => {
    const id = adoptProjectMaterial('mat-dyed', { label: 'Dyed ply', kind: 'wood', hardness: 1.1, chipLoadMM: 0.1, look: 'plywood', color: '#224488' })
    expect(materialLook(id)).toBe('plywood')
    expect(materialColors(id).light).toBe('#224488')
  })
})

describe('adoptProjectMaterial', () => {
  it('keeps the id when this browser has the same numbers, or the file has none', () => {
    expect(adoptProjectMaterial('oak', MATERIAL_INFO.oak)).toBe('oak')
    expect(adoptProjectMaterial('oak', undefined)).toBe('oak')
    expect(useMaterialStore.getState().custom).toHaveLength(0)
  })

  it('brings a built-in the project had edited in as a copy, once, and leaves the library alone', () => {
    const def = { ...MATERIAL_INFO.oak, hardness: 2 }
    const id = adoptProjectMaterial('oak', def)
    expect(id).not.toBe('oak')
    expect(materialInfo(id).hardness).toBe(2)
    expect(materialLook(id)).toBe('oak')
    expect(materialInfo('oak')).toEqual(MATERIAL_INFO.oak)
    expect(adoptProjectMaterial('oak', def)).toBe(id)
    expect(useMaterialStore.getState().custom).toHaveLength(1)
  })

  it('brings in a material this browser has never seen under its own id', () => {
    const id = adoptProjectMaterial('mat-friend', { label: 'Bamboo', kind: 'wood', hardness: 1.2, chipLoadMM: 0.1, look: 'basswood' })
    expect(id).toBe('mat-friend')
    expect(materialInfo(id).label).toBe('Bamboo')
  })
})

describe('planMaterialMerge', () => {
  it('adds new materials and edits, and never overwrites the user\'s own edits', () => {
    useMaterialStore.getState().updateMaterial('mdf', { hardness: 1 })
    const plan = planMaterialMerge({
      overrides: { mdf: { ...MATERIAL_INFO.mdf, hardness: 0.7 }, pine: { ...MATERIAL_INFO.pine, chipLoadMM: 0.2 }, oak: MATERIAL_INFO.oak },
      custom: [{ id: 'mat-x', label: 'Cork', kind: 'wood', hardness: 0.3, chipLoadMM: 0.2 }],
    })
    expect(plan.overrides.mdf!.hardness).toBe(1)
    expect(plan.overrides.pine!.chipLoadMM).toBe(0.2)
    expect(plan.added).toEqual(['Pine', 'Cork'])
    // Pine is a built-in the user has as shipped: it is edited, not new to them.
    expect(plan.edited).toEqual(['Pine'])
    expect(plan.copied).toEqual(['MDF'])
    expect(plan.same).toBe(1)
  })

  it('takes back what the library exported: a re-import adds nothing', () => {
    const s = useMaterialStore.getState()
    s.updateMaterial('oak', { hardness: 1.6 })
    const id = s.addMaterial('pine')
    const exported = JSON.parse(JSON.stringify(materialLibrarySection()))
    const again = planMaterialMerge(exported)
    expect(again.added.length + again.copied.length).toBe(0)
    expect(again.same).toBe(2)
    // In an empty library the same file brings both back, under the same id.
    useMaterialStore.setState({ overrides: {}, custom: [] })
    const fresh = planMaterialMerge(exported)
    expect(fresh.overrides.oak!.hardness).toBe(1.6)
    expect(fresh.custom.map((m) => m.id)).toEqual([id])
    expect(fresh.edited).toEqual(['Oak'])
  })
})
