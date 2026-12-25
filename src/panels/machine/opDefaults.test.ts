import { describe, it, expect, beforeEach } from 'vitest'
import { savedProfileFor, profileSaveKeys, PROFILE_KEY, profileSideKey, profile3dSettingsOf, profile3dOpFields, profile3dFormDefaults, profileFormDefaults, pocketFormDefaults, vcarveFormDefaults, trochoidalFormDefaults, inlayFormDefaults, newOpForm } from './opDefaults'
import type { Profile3dOperation } from '../../store/toolpathStore'
import type { ImportedPath } from '../../store/pathsStore'
import type { Tool } from '../../store/toolStore'
import { useFormDefaultsStore } from '../../store/formDefaultsStore'
import type { CutSide } from '../../store/toolpathStore'

// The two jobs the per-side settings exist for: lettering on the centerline with a V-bit
// 1 mm deep, and cutting the part free on the outside with an end mill at full depth.
const lettering = { side: 'centerline' as CutSide, toolId: 'vbit', depthMM: 1 }
const cutOut = { side: 'outside' as CutSide, toolId: 'endmill-3', depthMM: 6 }

/** A store holding exactly `saved`, as `formDefaultsStore.load` reads it. */
const loader = (saved: Record<string, Record<string, unknown>>) => (key: string) => saved[key] ?? null

describe('Ramp In', () => {
  it('is on for every new operation that has it, so no tool plunges unless asked to', () => {
    const tool = { id: 't', name: 'T', type: 'endmill', diameterMM: 6, maxDepthMM: 20 } as Tool
    expect([
      profileFormDefaults(tool, 12), pocketFormDefaults(tool, 12), trochoidalFormDefaults(tool, 12),
      vcarveFormDefaults(tool, 12, tool), inlayFormDefaults(tool, tool), profile3dFormDefaults(tool, 12, ''),
    ].map((d) => d.rampIn)).toEqual([true, true, true, true, true, true])
  })
})

describe('a profile\'s saved settings are kept per cut side (savedProfileFor)', () => {
  it('has nothing to offer before any profile has been generated', () => {
    const load = loader({})
    expect(savedProfileFor(load)).toBeNull()
    expect(savedProfileFor(load, 'outside')).toBeNull()
  })

  it('gives each side its own settings, whichever side was generated last', () => {
    // Centerline then outside: outside is the last generated, but centerline keeps its own.
    const load = loader({ [profileSideKey('centerline')]: lettering, [profileSideKey('outside')]: cutOut, [PROFILE_KEY]: cutOut })
    expect(savedProfileFor(load, 'centerline')).toEqual(lettering)
    expect(savedProfileFor(load, 'outside')).toEqual(cutOut)
  })

  it('opens a new form on the side generated last, with that side\'s settings', () => {
    const load = loader({ [profileSideKey('centerline')]: lettering, [profileSideKey('outside')]: cutOut, [PROFILE_KEY]: lettering })
    expect(savedProfileFor(load)).toEqual(lettering)
  })

  it('has nothing for a side never generated, even when another side has settings', () => {
    // So switching to it keeps what the form shows rather than jumping to factory defaults.
    const load = loader({ [profileSideKey('outside')]: cutOut, [PROFILE_KEY]: cutOut })
    expect(savedProfileFor(load, 'inside')).toBeNull()
  })

  describe('settings saved before they were kept per side', () => {
    const load = loader({ [PROFILE_KEY]: cutOut })

    it('belong to the side they were saved on', () => {
      expect(savedProfileFor(load, 'outside')).toEqual(cutOut)
      expect(savedProfileFor(load)).toEqual(cutOut)
    })

    it('do not stand in for a different side', () => {
      expect(savedProfileFor(load, 'centerline')).toBeNull()
    })
  })

  it('prefers a side\'s own settings over older ones saved on the same side', () => {
    const older = { ...cutOut, depthMM: 12 }
    const load = loader({ [PROFILE_KEY]: older, [profileSideKey('outside')]: cutOut })
    expect(savedProfileFor(load, 'outside')).toEqual(cutOut)
  })
})

describe('a profile Generate saves its settings (profileSaveKeys)', () => {
  it('under the last-used key and under its own side', () => {
    expect(profileSaveKeys(lettering)).toEqual([PROFILE_KEY, profileSideKey('centerline')])
  })

  describe('through the real defaults store', () => {
    beforeEach(() => useFormDefaultsStore.setState({ defaults: {} }))
    const generate = (form: { side: CutSide; toolId: string; depthMM: number }) => {
      for (const key of profileSaveKeys(form)) useFormDefaultsStore.getState().save(key, form)
    }
    const load = (key: string) => useFormDefaultsStore.getState().load(key)

    it('brings back each side\'s bit and depth after generating both', () => {
      generate(lettering)
      generate(cutOut)
      expect(savedProfileFor(load, 'centerline')).toEqual(lettering)
      expect(savedProfileFor(load, 'outside')).toEqual(cutOut)
      expect(savedProfileFor(load)).toEqual(cutOut)
    })

    it('replaces a side\'s settings when that side is generated again', () => {
      generate(lettering)
      generate({ ...lettering, depthMM: 0.5 })
      expect(savedProfileFor(load, 'centerline')).toEqual({ ...lettering, depthMM: 0.5 })
    })
  })
})

describe('a 3D Profile\'s cut direction', () => {
  // An op saved before the setting existed carries no direction at all.
  const OLD = {
    id: 'op', name: 'old', type: 'profile3d', toolId: 'ball', pathId: 'stl', stepoverPercent: 20, rasterAngleDeg: 0,
    maxDepthMM: 10, roughingToolId: 'rough', roughingStepoverPercent: 60, roughingStepDownMM: 2, roughingStockAllowanceMM: 0.3,
  } as unknown as Profile3dOperation
  const PATH = { id: 'stl', name: 'neck', d: 'M0,0 L1,0 L1,1 Z', color: '#000', visible: true, stlSrc: 'x' } as unknown as ImportedPath
  const TOOL = { id: 'ball', name: 'Ball' } as unknown as Tool

  it('reopens an op saved before the setting as mixed — the zigzag it was cut with', () => {
    const settings = profile3dSettingsOf(OLD)
    expect(settings.finishDirection).toBe('mixed')
    expect(settings.roughingDirection).toBe('mixed')
    const fields = profile3dOpFields(settings, PATH, TOOL, TOOL)
    expect(fields.finishDirection).toBe('mixed')
    expect(fields.roughingDirection).toBe('mixed')
  })

  it('reopens an op saved before Ramp In with it off — it plunged — while a new one starts ramping', () => {
    expect(profile3dSettingsOf(OLD).rampIn).toBe(false)
    expect(profile3dSettingsOf({ ...OLD, rampIn: true }).rampIn).toBe(true)
    expect(profile3dFormDefaults(TOOL, 12, '').rampIn).toBe(true)
  })

  it('keeps the finish and the roughing independent, and drops the roughing\'s with the roughing', () => {
    const settings = { ...profile3dSettingsOf(OLD), finishDirection: 'conventional' as const, roughingDirection: 'climb' as const }
    const fields = profile3dOpFields(settings, PATH, TOOL, TOOL)
    expect(fields.finishDirection).toBe('conventional')
    expect(fields.roughingDirection).toBe('climb')
    expect(profile3dOpFields({ ...settings, roughingToolId: '' }, PATH, TOOL, undefined).roughingDirection).toBeUndefined()
  })
})

describe('what a new operation starts from', () => {
  const tools = [{ id: 'em' }] as never
  const defaults = { toolId: 'em', depthMM: 5, stepDownMM: 2, stepDownManual: false, finishStepDownManual: false, startFrom: { mode: 'auto' } }

  it('keeps what was last used, but not the start or the step-downs pinned for that job', () => {
    const saved = { depthMM: 9, stepDownMM: 1, stepDownManual: true, finishStepDownManual: true, startFrom: { mode: 'manual', zMM: -8 } }
    expect(newOpForm(saved, defaults, tools)).toEqual({ ...defaults, depthMM: 9, stepDownMM: 1 })
  })
  it('gives no start to a kind that has none, whatever was saved', () => {
    const { startFrom: _, ...without } = defaults
    expect(newOpForm({ depthMM: 9 }, without, tools)).not.toHaveProperty('startFrom')
  })
  it('leaves the factory defaults as they were', () => {
    const own = { ...defaults, stepDownManual: true }
    newOpForm(null, own, tools)
    expect(own.stepDownManual).toBe(true)
  })
})
