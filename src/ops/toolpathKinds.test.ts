import { describe, it, expect } from 'vitest'
import { TOOLPATH_KINDS, checkSettings, type PlanContext, type SettingSpec } from './toolpathKinds'
import { profile3dSettingsOf } from './opDefaults'
import type { AnyOperation, Profile3dOperation } from '../store/toolpathStore'
import { usePathsStore } from '../store/pathsStore'
import type { Tool, ToolType } from '../store/toolStore'

const tool = (id: string, type: ToolType, diameterMM = 6): Tool => ({
  id, name: id, type, diameterMM, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 20,
  ...(type === 'vbit' || type === 'taper' ? { vbitAngleDeg: 60 } : {}),
})
// Two of every type, so a test can always ask for a tool that is NOT the default.
const tools: Tool[] = (['endmill', 'ballnose', 'bullnose', 'vbit', 'taper', 'drill'] as ToolType[])
  .flatMap((t) => [tool(`${t}-a`, t), tool(`${t}-b`, t, 3)])
const ctx: PlanContext = { tools, thicknessMM: 10, saved: () => null }

/** A valid value for `spec` that is not `current` — so seeing it in the plan proves it was used. */
function another(spec: SettingSpec, current: unknown, s: Record<string, unknown>): unknown {
  if (spec.enum) return spec.enum.find((v) => v !== current)
  if (spec.toolsFor) return spec.toolsFor(tools, s).find((t) => t.id !== current)?.id
  if (spec.type === 'boolean') return !current
  if (spec.type === 'number') {
    const now = typeof current === 'number' ? current : 0
    const step = spec.multipleOf ?? 0.37
    return now + step <= (spec.maximum ?? Infinity) ? now + step : now - step
  }
  return undefined
}

// Pinned for every type at once, below.
const START_KEYS = ['startFrom', 'startDepthMM']

describe('the toolpath registry', () => {
  for (const kind of Object.values(TOOLPATH_KINDS)) {
    describe(kind.type, () => {
      // As the caller names them: a second tool's are held one level down on the operation.
      const shownBy = (s: Record<string, unknown>) => { const p = kind.plan([], s, ctx, []); return p.shown ?? p.settings }
      const defaults = shownBy({})

      // A setting that only means something with another (a roughing tool, a depth map) is
      // pinned with that other below, by name — not skipped silently.
      for (const [key, spec] of Object.entries(kind.settings).filter(([k, sp]) => !sp.onlyWith && !START_KEYS.includes(k))) {
        it(`a "${key}" given to create reaches the operation's settings`, () => {
          let s: Record<string, unknown>
          if (key === 'toolId') {
            const allowed = kind.allowedTools(tools, defaults)
            s = { toolId: allowed.find((t) => t.id !== defaults.toolId)!.id }
          } else {
            s = { [key]: another(spec, defaults[key], defaults) }
            // The clearing tool's own id reads back as "self"; pinned below.
            if (key === 'finishToolId') s.finishToolId = 'endmill-b'
            // A spring pass is a second finishing pass; with no finishing pass there is nothing to repeat.
            if (key === 'springPass') s.finishPassMM = 0.3
            // Open lines are cut on the line; no other side takes them.
            if (key === 'openDirection') s.side = 'centerline'
          }
          checkSettings(kind, s) // every value above is one the registry itself calls valid
          expect(shownBy(s)[key]).toEqual(s[key])
        })
      }

      it('offers a tool by default that it also allows', () => {
        const plan = kind.plan([], {}, ctx, [])
        expect(kind.allowedTools(tools, plan.settings).map((t) => t.id)).toContain(plan.tool.id)
      })
    })
  }
})

describe('a 3D Profile setting that only means something with another', () => {
  const kind = TOOLPATH_KINDS.profile3d
  const picture = { id: 'pic', name: 'pic', d: 'M0 0 L10 0 L10 10 L0 10 Z', visible: true, color: '#000', imageSrc: 'data:,' }
  const ring = { id: 'ring', name: 'ring', d: 'M-5 -5 L20 -5 L20 20 L-5 20 Z', visible: true, color: '#000' }
  const fieldsOf = (s: Record<string, unknown>, paths = [picture], c: PlanContext = ctx) =>
    kind.plan(paths, s, c, []).items[0].fields as Record<string, unknown>

  for (const [key, value] of [['roughingStepoverPercent', 45], ['roughingStepDownMM', 1.5], ['roughingStockAllowanceMM', 0.4], ['roughingRasterAngleDeg', 30]] as const) {
    it(`"${key}" reaches the operation once there is a roughing tool, and not without one`, () => {
      expect(fieldsOf({ roughingToolId: 'endmill-b', [key]: value })[key]).toBe(value)
      expect(fieldsOf({ [key]: value })[key]).toBeUndefined()
    })
  }

  for (const [key, value] of [['reliefDepthMM', 4.5], ['invertDepth', true]] as const) {
    it(`"${key}" reaches the operation of a depth-map picture`, () => {
      expect(fieldsOf({ [key]: value })[key]).toBe(value)
    })
  }

  it('"boundaryPathId" reaches the operation with boundary "path", and is refused naming no path', () => {
    const withPaths: PlanContext = { ...ctx, allPaths: [picture, ring] }
    expect(fieldsOf({ boundary: 'path', boundaryPathId: 'ring' }, [picture], withPaths).boundaryPathId).toBe('ring')
    expect(() => fieldsOf({ boundary: 'path', boundaryPathId: 'gone' }, [picture], withPaths)).toThrow(/boundaryPathId/)
  })

  it('an op made without roughing reads back with the form\'s roughing fallbacks, not blanks — a blank stepover is no roughing pass', () => {
    const op = { type: 'profile3d', toolId: 'ballnose-a', stepoverPercent: 20, rasterAngleDeg: 0, maxDepthMM: 6, pathId: 'pic' } as unknown as Profile3dOperation
    const back = profile3dSettingsOf(op)
    expect(back).toMatchObject({ roughingToolId: '', roughingStepoverPercent: 60, roughingStepDownMM: 2, roughingStockAllowanceMM: 0.3 })
    // ...so adding a roughing tool later gives the operation a real roughing pass.
    expect(fieldsOf({ ...back, roughingToolId: 'endmill-b' })).toMatchObject({ roughingToolId: 'endmill-b', roughingStepoverPercent: 60 })
  })

  it('names both tools when it roughs, which is why an edit renames it', () => {
    expect(kind.plan([picture], { roughingToolId: 'endmill-b' }, ctx, []).items[0].name).toMatch(/rough: endmill-b \/ finish: /)
  })
})

describe('checkSettings refuses a bad setting by name rather than cutting the default', () => {
  const profile = TOOLPATH_KINDS.profile
  it('refuses a setting the type does not have, listing the ones it does', () => {
    expect(() => checkSettings(profile, { width: 3 })).toThrow(/no setting "width".*side/)
  })
  it('refuses a value of the wrong type', () => {
    expect(() => checkSettings(profile, { depthMM: '3' })).toThrow(/"depthMM" must be a number/)
  })
  it('refuses a choice that is not on the list', () => {
    expect(() => checkSettings(profile, { side: 'left' })).toThrow(/"side" must be one of inside, outside, centerline/)
  })
  it('refuses a depth of zero — a cut that goes nowhere', () => {
    expect(() => checkSettings(profile, { depthMM: 0 })).toThrow(/"depthMM" must be more than 0/)
  })
  it('refuses a raster angle between its steps rather than rounding it', () => {
    expect(() => checkSettings(TOOLPATH_KINDS.photovcarve, { passAngleDeg: 37 })).toThrow(/multiple of 5/)
  })
  it('refuses a stepover past 100%', () => {
    expect(() => checkSettings(TOOLPATH_KINDS.pocket, { stepoverPercent: 120 })).toThrow(/at most 100/)
  })
  it('refuses, on an update, a setting only a new toolpath can take, and says why', () => {
    expect(() => checkSettings(TOOLPATH_KINDS.drill, { drillMode: 'helical' }, true)).toThrow(/can't be changed: .*create it again/)
    expect(checkSettings(TOOLPATH_KINDS.drill, { drillMode: 'helical' })).toEqual({ drillMode: 'helical' })
  })
})

describe('a depth as a percentage of the stock', () => {
  // The stock here is 10 mm.
  const withDepth = Object.values(TOOLPATH_KINDS).filter((k) => 'depthPercent' in k.settings)
  const mmKey = (k: typeof withDepth[number]) => ('depthMM' in k.settings ? 'depthMM' : 'maxDepthMM')

  it('is offered by every type that cuts to a depth of its own', () => {
    expect(withDepth.map((k) => k.type).sort()).toEqual(['drill', 'fluting', 'pocket', 'profile', 'profile3d', 'surface', 'trochoidal', 'vcarve'])
  })
  it('gives the depth in mm too, over the saved one', () => {
    for (const k of withDepth) expect(k.plan([], { depthPercent: 40 }, ctx, []).settings, k.type).toMatchObject({ [mmKey(k)]: 4, depthPercent: 40 })
  })
  it('saved by the form is worked out on this stock, not the one it was saved on', () => {
    for (const k of withDepth) {
      const c: PlanContext = { ...ctx, saved: () => ({ [mmKey(k)]: 9, depthPercent: 50 }) }
      expect(k.plan([], {}, c, []).settings, k.type).toMatchObject({ [mmKey(k)]: 5, depthPercent: 50 })
    }
  })
  it('saved by the form gives way to a depth asked for in mm', () => {
    for (const k of withDepth) {
      const c: PlanContext = { ...ctx, saved: () => ({ [mmKey(k)]: 9, depthPercent: 50 }) }
      const s = k.plan([], { [mmKey(k)]: 2 }, c, []).settings
      expect(s[mmKey(k)], k.type).toBe(2)
      expect(s.depthPercent, k.type).toBeUndefined()
    }
  })
  it('is refused together with a depth in mm', () => {
    expect(() => checkSettings(TOOLPATH_KINDS.pocket, { depthMM: 3, depthPercent: 50 })).toThrow(/not both/)
  })
})

describe('a toolpath type refuses a tool it cannot cut with', () => {
  it('a pocket will not take a V-bit, and names the tools it will take', () => {
    expect(() => TOOLPATH_KINDS.pocket.plan([], { toolId: 'vbit-a' }, ctx, [])).toThrow(/cannot use tool "vbit-a".*endmill-a/)
  })
  it('a helical drill will not take a drill bit — it bores with the side of the tool', () => {
    expect(() => TOOLPATH_KINDS.drill.plan([], { drillMode: 'helical', toolId: 'drill-a' }, ctx, [])).toThrow(/helical drill cannot use tool "drill-a"/)
  })
})

describe('a profile made through create_toolpath uses the saved settings of its side', () => {
  const profile = TOOLPATH_KINDS.profile
  // Lettering with a V-bit on the centerline was generated first, then a part cut out on
  // the outside with an end mill — so outside is the last profile generated.
  const saved: Record<string, Record<string, unknown>> = {
    'profile:centerline': { side: 'centerline', toolId: 'vbit-a', depthMM: 1 },
    'profile:outside': { side: 'outside', toolId: 'endmill-b', depthMM: 6 },
    profile: { side: 'outside', toolId: 'endmill-b', depthMM: 6 },
  }
  const c: PlanContext = { ...ctx, saved: (k) => saved[k] ?? null }
  const plan = (s: Record<string, unknown>) => profile.plan([], s, c, []).settings

  it('takes the tool and depth saved for the side it is asked for', () => {
    expect(plan({ side: 'centerline' })).toMatchObject({ side: 'centerline', toolId: 'vbit-a', depthMM: 1 })
    expect(plan({ side: 'outside' })).toMatchObject({ side: 'outside', toolId: 'endmill-b', depthMM: 6 })
  })

  it('cuts on the side generated last when no side is asked for', () => {
    expect(plan({})).toMatchObject({ side: 'outside', toolId: 'endmill-b', depthMM: 6 })
  })

  it('falls back on the last profile\'s settings for a side never generated', () => {
    expect(plan({ side: 'inside' })).toMatchObject({ side: 'inside', toolId: 'endmill-b', depthMM: 6 })
  })

  it('lets a setting given to create override the side\'s saved one', () => {
    expect(plan({ side: 'centerline', depthMM: 0.5 })).toMatchObject({ toolId: 'vbit-a', depthMM: 0.5 })
  })
})

describe('the passes of open lines', () => {
  const plan = (s: Record<string, unknown>) => TOOLPATH_KINDS.profile.plan([], s, ctx, []).settings
  it('run there and back unless one way is asked for', () => {
    expect(plan({ side: 'centerline' })).toMatchObject({ openDirection: 'mixed' })
    expect(plan({ side: 'centerline', openDirection: 'oneWay' })).toMatchObject({ openDirection: 'oneWay' })
  })
  it('are no setting of a cut that has a side', () => {
    expect(plan({ side: 'outside', openDirection: 'oneWay' }).openDirection).toBeUndefined()
  })
  it('take no other word', () => {
    expect(() => checkSettings(TOOLPATH_KINDS.profile, { openDirection: 'climb' })).toThrow(/"openDirection" must be one of mixed, oneWay/)
  })
})

describe('where a cut starts', () => {
  const kinds = Object.values(TOOLPATH_KINDS).filter((k) => 'startFrom' in k.settings)
  const start = (k: typeof kinds[number], s: Record<string, unknown>) => k.plan([], s, ctx, []).settings.startFrom

  it('can be set on every type whose form has a Start', () => {
    expect(kinds.map((k) => k.type).sort()).toEqual(['drill', 'fluting', 'photovcarve', 'pocket', 'profile', 'vcarve'])
  })
  it('is worked out from the cuts before it unless asked otherwise', () => {
    for (const k of kinds) expect(start(k, {}), k.type).toEqual({ mode: 'auto' })
  })
  it('is the stock top, or a depth below it, as asked', () => {
    for (const k of kinds) {
      expect(start(k, { startFrom: 'stock' }), k.type).toEqual({ mode: 'stock' })
      expect(start(k, { startDepthMM: 2 }), k.type).toEqual({ mode: 'manual', zMM: -2 })
    }
  })
  it('is refused on a toolpath that leaves no floor, rather than quietly the stock top', () => {
    for (const k of kinds) expect(() => start(k, { startFrom: 'gone' }), k.type).toThrow(/earlier toolpath/)
  })
  it('is refused said two ways', () => {
    expect(() => checkSettings(TOOLPATH_KINDS.pocket, { startFrom: 'stock', startDepthMM: 2 })).toThrow(/not both/)
  })
})

const square = (id: string, x: number) => ({ id, name: id, d: `M${x} 0 L${x + 30} 0 L${x + 30} 30 L${x} 30 Z`, visible: true, color: '#000' })

describe('a pocket with a finishing tool', () => {
  const kind = TOOLPATH_KINDS.pocket
  const plan = (s: Record<string, unknown>, c = ctx) => kind.plan([square('a', 0), square('b', 50)], s, c, [])
  const finishing = (s: Record<string, unknown>) => plan({ finishToolId: 'endmill-b', ...s }).settings.finishing as Record<string, unknown>

  it('is two toolpaths per boundary, all the clearing first so there is one tool change', () => {
    expect(plan({ finishToolId: 'endmill-b' }).items.map((i) => [i.fields.pathId, i.fields.finishHalf, i.fields.toolId])).toEqual([
      ['a', undefined, undefined], ['b', undefined, undefined], ['a', true, 'endmill-b'], ['b', true, 'endmill-b']])
    expect(finishing({})).toMatchObject({ toolId: 'endmill-b', clearToolId: 'endmill-a' })
  })
  it('finishes each pocket before the next with the same tool again, by "self" or by its id', () => {
    for (const id of ['self', 'endmill-a']) {
      expect(plan({ toolId: 'endmill-a', finishToolId: id }).items.map((i) => [i.fields.pathId, !!i.fields.finishHalf])).toEqual([['a', false], ['a', true], ['b', false], ['b', true]])
    }
  })
  it('says "self" for the clearing tool\'s own id, so it follows when that one is changed', () => {
    expect(plan({ toolId: 'endmill-a', finishToolId: 'endmill-a' }).shown!.finishToolId).toBe('self')
  })
  it('is an ordinary one-tool pocket with "none", whatever the form last used', () => {
    const saved: PlanContext = { ...ctx, saved: () => ({ finishToolId: 'endmill-b' }) }
    expect(plan({}, saved).items).toHaveLength(4)
    expect(plan({ finishToolId: 'none' }, saved).items).toHaveLength(2)
    expect(plan({ finishToolId: 'none' }, saved).settings.finishing).toBeUndefined()
  })
  it('will not finish with a tool a pocket cannot be cut with', () => {
    expect(() => plan({ finishToolId: 'vbit-a' })).toThrow(/"finishToolId" cannot be "vbit-a".*endmill-b/)
  })
  for (const [key, field, value] of [
    ['finishStepDownMM', 'stepDownMM', 1.3], ['finishStepoverPercent', 'stepoverPercent', 11], ['finishFloor', 'floor', true], ['finishWalls', 'walls', false],
    ['finishStrategy', 'strategy', 'contour'], ['finishFillDirection', 'fillDirection', 'climb'], ['wallStockMM', 'wallStockMM', 0.7], ['floorStockMM', 'floorStockMM', 0.6], ['springPass', 'springPass', true],
  ] as const) {
    it(`"${key}" reaches the finishing`, () => {
      expect(finishing({})[field]).not.toEqual(value)
      expect(finishing({ [key]: value })[field]).toEqual(value)
    })
  }
  it('every setting of the finishing is pinned above', () => {
    expect(Object.entries(kind.settings).filter(([, s]) => s.onlyWith).map(([k]) => k).sort()).toEqual(
      ['finishFillDirection', 'finishFloor', 'finishStepDownMM', 'finishStepoverPercent', 'finishStrategy', 'finishWalls', 'floorStockMM', 'springPass', 'wallStockMM'])
  })
  it('keeps a step-down typed for the finishing, and leaves it to auto feeds otherwise', () => {
    expect(finishing({ finishStepDownMM: 1.3 }).stepDownManual).toBe(true)
    expect(finishing({}).stepDownManual).toBe(false)
  })
})

describe('a V-carve with a flat bottom', () => {
  const kind = TOOLPATH_KINDS.vcarve
  const plan = (s: Record<string, unknown>) => kind.plan([square('a', 0), square('b', 50)], s, ctx, [])
  const clearing = (s: Record<string, unknown>) => plan({ clearToolId: 'endmill-b', ...s }).settings.clearing as Record<string, unknown>

  it('is cleared by the end mill first, then carved by the V-bit', () => {
    expect(plan({ clearToolId: 'endmill-b' }).items.map((i) => [i.fields.pathId, i.fields.clearPass, i.fields.toolId])).toEqual([
      ['a', true, 'endmill-b'], ['b', true, 'endmill-b'], ['a', undefined, undefined], ['b', undefined, undefined]])
    expect(clearing({})).toMatchObject({ toolId: 'endmill-b', vbitToolId: 'vbit-a' })
  })
  it('is one toolpath each when the V-bit clears it itself', () => {
    const p = plan({ clearToolId: 'self' })
    expect(p.items).toHaveLength(2)
    expect(p.settings.clearing).toMatchObject({ toolId: 'vbit-a', vbitToolId: 'vbit-a' })
  })
  it('clears nothing with "none", and refuses a clearing tool that is not an end mill', () => {
    expect(plan({ clearToolId: 'none' }).settings.clearing).toBeUndefined()
    expect(() => plan({ clearToolId: 'ballnose-a' })).toThrow(/"clearToolId" cannot be "ballnose-a"/)
  })
  for (const [key, field, value] of [
    ['clearStepDownMM', 'stepDownMM', 1.3], ['clearStepoverPercent', 'stepoverPercent', 33], ['clearStrategy', 'floorStrategy', 'contour'],
    ['clearRampIn', 'rampIn', false], ['vFloorClear', 'skipVFloor', true], ['vFloorStepMM', 'vFloorStepMM', 0.77],
  ] as const) {
    it(`"${key}" reaches the clearing`, () => {
      const given = key === 'vFloorClear' ? false : value
      expect(clearing({})[field]).not.toEqual(value)
      expect(clearing({ [key]: given })[field]).toEqual(value)
    })
  }
  it('every setting of the clearing is pinned above', () => {
    expect(Object.entries(kind.settings).filter(([, s]) => s.onlyWith).map(([k]) => k).sort()).toEqual(
      ['clearRampIn', 'clearStepDownMM', 'clearStepoverPercent', 'clearStrategy', 'vFloorClear', 'vFloorStepMM'])
  })
})

describe('feed overrides', () => {
  it('are set on a toolpath that exists, of any type, not when it is made', () => {
    for (const k of Object.values(TOOLPATH_KINDS)) {
      expect(checkSettings(k, { feedPercent: 70 }, true), k.type).toEqual({ feedPercent: 70 })
      expect(() => checkSettings(k, { feedPercent: 70 }), k.type).toThrow(/update_toolpath/)
    }
  })
  it('a roughing tool has its own, on a 3D Profile only', () => {
    expect(checkSettings(TOOLPATH_KINDS.profile3d, { roughingFeedPercent: 70 }, true)).toEqual({ roughingFeedPercent: 70 })
    expect(() => checkSettings(TOOLPATH_KINDS.pocket, { roughingFeedPercent: 70 }, true)).toThrow(/no setting/)
  })
})

describe('a Surface held to a shape', () => {
  const at = (id: string, d: string) => ({ id, name: id, d, visible: true, color: '#fff' })
  const paths = [at('area', 'M 0 0 H 50 V 40 H 0 Z'), at('line', 'M 0 0 H 50 V 40')]
  const plan = (s: Record<string, unknown>) => TOOLPATH_KINDS.surface!.plan([], s, { ...ctx, allPaths: paths }, [])

  it('names the shape, and holds nothing for the whole stock', () => {
    expect(plan({ boundary: 'path', boundaryPathId: 'area' })).toMatchObject({
      settings: { boundary: 'path', boundaryPathId: 'area' }, items: [{ name: 'Surface: area (endmill-a)' }],
    })
    for (const s of [{}, { boundary: 'stock', boundaryPathId: 'area' }]) {
      expect(plan(s).settings.boundary).toBeUndefined()
      expect(plan(s).settings.boundaryPathId).toBeUndefined()
      expect(plan(s).items[0].name).toBe('Surface (endmill-a)')
    }
  })

  it('refuses a shape that is open, or not there', () => {
    for (const boundaryPathId of ['line', 'nope', undefined]) {
      expect(() => plan({ boundary: 'path', boundaryPathId })).toThrow(/needs "boundaryPathId"/)
    }
  })

  it('checks and names it when an existing one is changed', () => {
    usePathsStore.setState({ paths })
    const op = { id: 's', type: 'surface', name: 'Surface (endmill-a)', toolId: 'endmill-a' } as unknown as AnyOperation
    const patch = (p: Record<string, unknown>, o = op) => TOOLPATH_KINDS.surface!.patchFor!(o, p, tools)
    expect(patch({ depthMM: 1 })).toEqual({ depthMM: 1 })
    const held = patch({ boundary: 'path', boundaryPathId: 'area' })
    expect(held).toEqual({ boundary: 'path', boundaryPathId: 'area', name: 'Surface: area (endmill-a)' })
    expect(patch({ boundary: 'stock' }, { ...op, ...held } as AnyOperation)).toEqual({ boundary: undefined, boundaryPathId: undefined, name: 'Surface (endmill-a)' })
    expect(() => patch({ boundary: 'path' })).toThrow(/needs "boundaryPathId"/)
  })
})
