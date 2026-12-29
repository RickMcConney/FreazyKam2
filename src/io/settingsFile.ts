// The settings file (`.fkset`): everything the browser keeps for this user — machine,
// tools, post-processors, last-used form values, Machine tab, interface — in one JSON file, to
// carry to another browser, share a post-processor, or send along with a bug report.
//
// It is NOT a project. A `.fkam` carries the machine half too, but a project load
// deliberately installs only the document (io/CLAUDE.md: a file a friend sent must not
// make their machine yours), so "save an empty project" could never move settings.
// Here every section is the user's choice on import: tools and post-processors MERGE
// (settingsMerge.ts — nothing of theirs is overwritten), the rest REPLACE and start
// unticked. The pure half lives in settingsMerge.ts.

import { materialExists, materialLibrarySection, planMaterialMerge, useMaterialStore } from '../store/materialStore'
import { useWorkpieceStore, type FeedTime } from '../store/workpieceStore'
import { normalizeCustomDial, clampToChartedRange, isBuiltinSpindle, spindleInfo } from '../store/spindle'
import { librarySpindle, normalizeSpindleDef, planSpindleMerge, sameSpindle, useSpindleStore } from '../store/spindleStore'
import { MACHINE_KEYS, normalizeMachineDef, useMachineLibraryStore, type MachineDef } from '../store/machineLibraryStore'
import { machineNow } from '../store/machineSwitch'
import { migrateCustomSpindle } from '../store/spindleMigrate'
import { useToolStore, DEFAULT_TOOLS, MY_TOOLS, folderOf, withFolder, withRatedChip, type Tool } from '../store/toolStore'
import { usePostProcessorStore, BUILTIN_PROFILES, profilePrint, type PostProcessorProfile } from '../store/postProcessorStore'
import { useToolpathStore } from '../store/toolpathStore'
import { toolIdsOf } from './toolMerge'
import { useFormDefaultsStore } from '../store/formDefaultsStore'
import { PERSISTED_MACHINE_KEYS, macroLines, useMachineStore, type Macro } from '../machine/machineStore'
import { JOG_STEPS_MM, JOG_STEPS_Z_MM } from '../machine/fluidnc/jog'
import { PERSISTED_UI_KEYS, useUIStore } from '../store/uiStore'
import { DEFAULT_SHAPE_CONFIG } from '../shapes/shapeGenerators'
import { pick } from '../util/pick'
import { BUILD_DATE } from '../version'
import { uid } from '../uid'
import { downloadText } from './download'
import { sanitizeFileName } from './filename'
import { fromFusionLibrary, isFusionLibrary } from './fusionTools'
import {
  SETTINGS_FORMAT, SETTINGS_VERSION, mergeByName, mergeIntoFolders, parseSettings, pickKnown, SettingsFileError,
  type MergeResult, type SectionKey, type SettingsFile,
} from './settingsMerge'

export const SETTINGS_EXT = '.fkset'

const STOCK_KEYS = ['widthMM', 'heightMM', 'thicknessMM', 'units', 'origin', 'zOrigin', 'material', 'safeHeightMM'] as const
// Everything the Machine tab and the interface keep between visits, by the stores' own lists,
// but for what is this browser's alone. A key added to a store travels unless it is named here.
/** Commands typed at the console: a record of this machine's sessions, not a setting. Macros
 *  have a section of their own, which adds to the user's rather than replacing them. */
const MACHINE_TAB_STAYS = ['cmdHistory', 'macros'] as const
/** Where the user is, not what they prefer: Draw or CAM, the tab that goes with it, the
 *  bookkeeping of the drag lock CAM puts on (`railModeChange`), and the grid held for the work at hand. */
const INTERFACE_STAYS = ['railMode', 'projectTab', 'moveLockedBeforeCam', 'gridLock'] as const
const without = <K extends string, X extends K>(keys: readonly K[], out: readonly X[]) =>
  keys.filter((k): k is Exclude<K, X> => !(out as readonly string[]).includes(k))
const MACHINE_TAB_KEYS = without(PERSISTED_MACHINE_KEYS, MACHINE_TAB_STAYS)
const INTERFACE_KEYS = without(PERSISTED_UI_KEYS, INTERFACE_STAYS)

const oneOf = (...values: unknown[]) => (v: unknown) => values.includes(v)
const above = (min: number) => (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > min
const atLeast = (min: number) => (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= min
const stepOf = (n: number) => (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < n
/** Values `pickKnown` cannot judge by type alone: a choice a newer build may have added to, a
 *  number that has to be one of a list or more than nothing. One that fails is left as it is here. */
const CHECKS: Partial<Record<typeof MACHINE_TAB_KEYS[number] | typeof INTERFACE_KEYS[number] | 'feedTime', (v: unknown) => boolean>> = {
  probePlateMM: atLeast(0), probeSearchMM: above(0), probeFeedMmMin: above(0), probeSlowMmMin: above(0),
  jogStepIndex: stepOf(JOG_STEPS_MM.mm.length), jogStepIndexZ: stepOf(JOG_STEPS_Z_MM.mm.length),
  penCurveType: oneOf('linear', 'bezier', 'catmull-rom', 'cubic-spline', 'arc-fit'),
  lastShapeType: oneOf(...Object.keys(DEFAULT_SHAPE_CONFIG)),
  railView: oneOf('list', 'tiles'), narrowRailView: oneOf('list', 'tiles'), alignTo: oneOf('selection', 'sheet'),
  // Null is a setting of its own (spread evenly), so its type is not the one it has now.
  distributeGapMM: (v) => v === null || atLeast(0)(v),
  sheetMarginMM: atLeast(0), stockMarginMM: atLeast(0), barMarginMM: atLeast(0), feedTime: oneOf('min', 's'),
}
function settingsIn(now: Record<string, unknown>, incoming: unknown): Record<string, unknown> {
  const out = pickKnown(now, incoming)
  for (const [k, ok] of Object.entries(CHECKS)) {
    if (!(k in now) || !incoming || typeof incoming !== 'object' || !(k in incoming)) continue
    const v = (incoming as Record<string, unknown>)[k]
    if (ok(v)) out[k] = v; else delete out[k]
  }
  return out
}

/** The interface's preferences. The drag lock as the USER has it: in CAM it is on whatever they
 *  chose, and theirs is put by. */
function interfaceNow(): Record<string, unknown> {
  const ui = useUIStore.getState()
  return { ...pick(ui, INTERFACE_KEYS), moveLocked: ui.moveLockedBeforeCam ?? ui.moveLocked, feedTime: useWorkpieceStore.getState().feedTime }
}

function fileOf(sections: SettingsFile['sections']): string {
  const file: SettingsFile = { format: SETTINGS_FORMAT, version: SETTINGS_VERSION, savedAt: new Date().toISOString(), build: BUILD_DATE, sections }
  return JSON.stringify(file, null, 2)
}

/** Everything, as the browser has it now. */
export function buildSettings(): string {
  const { profiles, activeId } = usePostProcessorStore.getState()
  return fileOf({
    tools: useToolStore.getState().tools,
    postProcessors: { profiles, activeId },
    materials: materialLibrarySection(),
    spindles: useSpindleStore.getState().spindles,
    macros: useMachineStore.getState().macros,
    machines: useMachineLibraryStore.getState().machines,
    // The one in use again, for a FreazyKam from before there was a list.
    machine: pick(useWorkpieceStore.getState(), MACHINE_KEYS),
    stock: pick(useWorkpieceStore.getState(), STOCK_KEYS),
    formDefaults: useFormDefaultsStore.getState().defaults,
    machineTab: pick(useMachineStore.getState(), MACHINE_TAB_KEYS),
    interface: interfaceNow(),
  })
}

export function exportSettings() {
  const day = new Date().toISOString().slice(0, 10)
  downloadText(buildSettings(), `freazykam-settings-${day}${SETTINGS_EXT}`, 'application/json')
  useUIStore.getState().showStatus('Settings exported — the file is in your downloads.', 'info')
}

/** What machines run on that not every FreazyKam has: their library spindles, and their
 *  post-processors but for a built-in as it ships. */
function partsOf(machines: Pick<MachineDef, 'settings' | 'postProcessorId'>[]): Pick<SettingsFile['sections'], 'spindles' | 'postProcessors'> {
  const { spindles } = useSpindleStore.getState()
  const own = spindles.filter((d) => machines.some((m) => m.settings.spindleType === d.id))
  const profiles = usePostProcessorStore.getState().profiles.filter((p) => machines.some((m) => m.postProcessorId === p.id)
    && !BUILTIN_PROFILES.some((b) => b.id === p.id && profilePrint(b) === profilePrint(p)))
  return { ...(own.length ? { spindles: own } : {}), ...(profiles.length ? { postProcessors: { profiles } } : {}) }
}

/** The machine in use alone, for someone with the same one: its settings, and its spindle and
 *  post-processor unless every FreazyKam has them. The controller's address and probe stay here. */
export function exportMachineProfile() {
  const machine = pick(useWorkpieceStore.getState(), MACHINE_KEYS)
  const { controller: _, ...def } = machineNow()
  downloadText(fileOf({
    machines: [{ id: useMachineLibraryStore.getState().activeId || uid('mch'), ...def }], machine, ...partsOf([def]),
  }), `${sanitizeFileName(machine.machineName, 'machine')}${SETTINGS_EXT}`, 'application/json')
  useUIStore.getState().showStatus('Machine exported — the file is in your downloads.', 'info')
}

/** All the machines as a file to share or keep, each as `exportMachineProfile` has the one in use. */
export function exportMachines() {
  const { machines } = useMachineLibraryStore.getState()
  const n = machines.length
  const day = new Date().toISOString().slice(0, 10)
  downloadText(fileOf({ machines: machines.map(({ controller: _, ...m }) => m), ...partsOf(machines) }), `freazykam-machines-${day}${SETTINGS_EXT}`, 'application/json')
  useUIStore.getState().showStatus(`Exported ${n} machine${n === 1 ? '' : 's'} — the file is in your downloads.`, 'info')
}

/** The material library as a file to share or keep: the user's own materials and their
 *  edits to the built-ins. A built-in as it ships is in every FreazyKam, so it is left out. */
export function exportMaterials() {
  const lib = materialLibrarySection()
  const n = lib.custom.length + Object.keys(lib.overrides).length
  if (!n) { useUIStore.getState().showStatus('No materials to export — add one, or edit a built-in, first.', 'warn'); return }
  const day = new Date().toISOString().slice(0, 10)
  downloadText(fileOf({ materials: lib }), `freazykam-materials-${day}${SETTINGS_EXT}`, 'application/json')
  useUIStore.getState().showStatus(`Exported ${n} material${n === 1 ? '' : 's'} — the file is in your downloads.`, 'info')
}

/** The user's own spindles as a file to share or keep. The built-ins are in every FreazyKam. */
export function exportSpindles() {
  const { spindles } = useSpindleStore.getState()
  const n = spindles.length
  if (!n) { useUIStore.getState().showStatus('No spindles to export — add one, or duplicate a built-in, first.', 'warn'); return }
  const day = new Date().toISOString().slice(0, 10)
  downloadText(fileOf({ spindles }), `freazykam-spindles-${day}${SETTINGS_EXT}`, 'application/json')
  useUIStore.getState().showStatus(`Exported ${n} spindle${n === 1 ? '' : 's'} — the file is in your downloads.`, 'info')
}

/** The user's macros as a file to share or keep. */
export function exportMacros() {
  const { macros } = useMachineStore.getState()
  const n = macros.length
  if (!n) { useUIStore.getState().showStatus('No macros to export — add one first.', 'warn'); return }
  const day = new Date().toISOString().slice(0, 10)
  downloadText(fileOf({ macros }), `freazykam-macros-${day}${SETTINGS_EXT}`, 'application/json')
  useUIStore.getState().showStatus(`Exported ${n} macro${n === 1 ? '' : 's'} — the file is in your downloads.`, 'info')
}

/** One post-processor alone, for sharing: a settings file with just that section. */
export function exportPostProcessor(profile: PostProcessorProfile) {
  downloadText(fileOf({ postProcessors: { profiles: [profile] } }), `${sanitizeFileName(profile.name, 'post-processor')}${SETTINGS_EXT}`, 'application/json')
  useUIStore.getState().showStatus(`Exported "${profile.name}" — the file is in your downloads.`, 'info')
}

const SECTION_NOUN = { tools: 'tools', postProcessors: 'post-processors', materials: 'materials', spindles: 'spindles', macros: 'macros', machines: 'machines' } as const
export type LibrarySection = keyof typeof SECTION_NOUN

/**
 * Pick a file for ONE section's own tab — the tool library's, the post-processors', the materials', the spindles', the macros' or the machines'.
 * Null (after saying why) when it has none of that section; a file with other sections
 * in it gives only this one up from there, the rest being for Workshop › Import settings…. Machines keep the
 * spindles and post-processors they name, and no others.
 */
export async function pickSectionFile(key: LibrarySection): Promise<SettingsFile | null> {
  const file = await pickSettingsFile()
  if (!file) return null
  if (!file.sections[key]) {
    useUIStore.getState().showStatus(`That settings file has no ${SECTION_NOUN[key]} in it — choose Workshop → Import settings… to bring in the rest.`, 'warn')
    return null
  }
  return key === 'machines' ? machinesOnly(file) : file
}

/** A file cut down to its machines and what they run on. */
export function machinesOnly(file: SettingsFile): SettingsFile {
  const { machines, spindles, postProcessors } = file.sections
  const read = (Array.isArray(machines) ? machines : []).flatMap((m) => normalizeMachineDef(m) ?? [])
  const own = (Array.isArray(spindles) ? spindles : []).filter((d) => read.some((m) => m.settings.spindleType === d?.id))
  const profiles = profilesIn(postProcessors).filter((p) => read.some((m) => m.postProcessorId === p.id))
  return { ...file, sections: { machines, ...(own.length ? { spindles: own } : {}), ...(profiles.length ? { postProcessors: { profiles } } : {}) } }
}

/** Ask for a `.fkset` and parse it. Resolves null (after saying why) when there is nothing usable. */
export function pickSettingsFile(): Promise<SettingsFile | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = `${SETTINGS_EXT},.json`
    input.oncancel = () => resolve(null)
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) { resolve(null); return }
      try {
        resolve(parseSettings(await file.text()))
      } catch (e) {
        useUIStore.getState().showStatus(`Could not import ${file.name} — ${(e as Error).message}.`, 'error')
        resolve(null)
      }
    }
    input.click()
  })
}

// A tool or profile from a file is only installed whole: every field the app's own has,
// of the same type, else it is left out — a half-read post-processor would write half a
// program. `optional` fields are taken when present and valid, never required.
function wholeLike<T extends object>(template: T, v: unknown, optional: string[] = []): T | null {
  const known = pickKnown(template as Record<string, unknown>, v)
  for (const k of Object.keys(template)) if (!optional.includes(k) && !(k in known)) return null
  return known as T
}

const TOOL_TEMPLATE: Tool = { id: '', name: '', type: 'endmill', diameterMM: 0, fluteCount: 0, rpm: 0, xyFeedMmMin: 0, zFeedMmMin: 0, maxDepthMM: 0 }
// What makes two tools the same tool: exactly what the import brings in, and no more.
const TOOL_KEYS = [...Object.keys(TOOL_TEMPLATE), 'vbitAngleDeg', 'cornerRadiusMM', 'chipLoadMM', 'folder']

function toolsIn(v: unknown): Tool[] {
  if (!Array.isArray(v)) return []
  const out: Tool[] = []
  for (const raw of v) {
    const t = wholeLike(TOOL_TEMPLATE, raw)
    if (!t) continue
    const { vbitAngleDeg: angle, cornerRadiusMM: corner, chipLoadMM: chip, folder } = raw as { vbitAngleDeg?: unknown; cornerRadiusMM?: unknown; chipLoadMM?: unknown; folder?: unknown }
    let tool = typeof angle === 'number' && Number.isFinite(angle) ? { ...t, vbitAngleDeg: angle } : t
    if (typeof corner === 'number' && Number.isFinite(corner) && corner >= 0) tool = { ...tool, cornerRadiusMM: corner }
    if (typeof chip === 'number' && Number.isFinite(chip) && chip > 0) tool = { ...tool, chipLoadMM: chip }
    // A file from before the Chip column: rated from its own numbers, as the library is.
    tool = withRatedChip(tool)
    out.push(typeof folder === 'string' && folder.trim() ? { ...tool, folder: folder.trim() } : tool)
  }
  return out
}

const ppKeys = () => Object.keys(usePostProcessorStore.getState().profiles[0] ?? {})

function profilesIn(v: unknown): PostProcessorProfile[] {
  const list = (v as { profiles?: unknown })?.profiles
  const template = usePostProcessorStore.getState().profiles[0]
  if (!Array.isArray(list) || !template) return []
  return list.map((p) => wholeLike(template, p, ['builtin', 'linksAsRapids', 'modalOutput'])).filter((p): p is PostProcessorProfile => !!p)
}

/** The macros in a file that have a name and something to send. */
function macrosIn(v: unknown): Macro[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((raw) => {
    const { id, name, gcode } = (raw ?? {}) as Partial<Record<keyof Macro, unknown>>
    if (typeof name !== 'string' || !name.trim() || typeof gcode !== 'string' || !macroLines(gcode).length) return []
    return [{ id: typeof id === 'string' && id ? id : uid('macro'), name: name.trim(), gcode }]
  })
}

/** The user's macros with a file's joined to them; never overwrites one, and sends nothing. */
export function planMacroMerge(section: unknown): MergeResult<Macro> {
  return mergeByName(useMachineStore.getState().macros, macrosIn(section), () => uid('macro'))
}

/** The post-processor here that a file's machine takes, found by what it does, as `spindleHere`
 *  finds its spindle. Undefined when there is none like it. */
function postHere(id: string, section: unknown): string | undefined {
  const { profiles } = usePostProcessorStore.getState()
  const mine = profiles.find((p) => p.id === id)
  const theirs = profilesIn(section).find((p) => p.id === id)
  if (!theirs) return mine?.id
  const alike = profiles.filter((p) => contentOf(p) === contentOf(theirs))
  return (alike.find((p) => p.id === id) ?? alike.find((p) => p.name === theirs.name) ?? alike[0]
    ?? (mine?.name === theirs.name ? mine : undefined))?.id
}

/**
 * The user's machines with a file's joined to them; never overwrites one, and uses none. Its
 * spindle and post-processor are looked up in the libraries as they are, so those sections come
 * in first. One that is not here is named so that nothing here answers to it: the id could be
 * another's, and choosing the machine then says what it lacks.
 */
export function planMachineMerge(sections: SettingsFile['sections']): MergeResult<MachineDef> {
  const mine = useMachineLibraryStore.getState().machines
  const settled = (m: MachineDef) => JSON.stringify([m.settings, m.postProcessorId])
  const incoming = (Array.isArray(sections.machines) ? sections.machines : []).flatMap((raw): MachineDef[] => {
    const read = normalizeMachineDef(raw)
    if (!read) return []
    const { spindleType } = read.settings
    const m: MachineDef = {
      ...read,
      settings: { ...read.settings, spindleType: spindleHere(spindleType, sections.spindles) ?? `gone:${spindleType}` },
      postProcessorId: postHere(read.postProcessorId, sections.postProcessors) ?? `gone:${read.postProcessorId}`,
    }
    // Another icon does not make it another machine; nor, exported alone, does saying nothing of
    // the controller.
    if (!(raw as { controller?: unknown }).controller) {
      const same = mine.find((x) => x.name === m.name && settled(x) === settled(m))
      if (same) return [{ ...m, look: same.look, controller: same.controller }]
    }
    const known = mine.find((x) => x.name === m.name && settled(x) === settled(m) && JSON.stringify(x.controller) === JSON.stringify(m.controller))
    if (known) return [{ ...m, look: known.look }]
    return [m.name ? m : { ...m, name: 'Imported machine' }]
  })
  return mergeByName(mine, incoming, () => uid('mch'))
}

/**
 * What importing a merge section WOULD do, worked out against the library as it is and
 * changing nothing — the same merge `applySettings` then runs, so the preview and the
 * import cannot disagree.
 */
export function planMerge(file: SettingsFile, key: 'tools' | 'postProcessors'): MergeResult<{ id: string; name: string }> {
  return key === 'tools'
    ? mergeIntoFolders(useToolStore.getState().tools, toolsIn(file.sections.tools), () => uid('tool'), TOOL_KEYS)
    : mergeByName(usePostProcessorStore.getState().profiles, profilesIn(file.sections.postProcessors), () => uid('pp'), ppKeys())
}

/** One line for a merge plan: "2 new, 1 as a copy, 10 already in yours". */
export function planSummary(r: { added: string[]; copied: string[]; same: number }): string {
  return [
    r.added.length && `${r.added.length} new`,
    r.copied.length && `${r.copied.length} as a copy`,
    r.same && `${r.same} already in yours`,
  ].filter(Boolean).join(', ') || 'nothing in it'
}

/** What importing one library section WOULD do, changing nothing. */
export function libraryPlan(file: SettingsFile, key: LibrarySection) {
  return key === 'materials' ? planMaterialMerge(file.sections.materials)
    : key === 'spindles' ? planSpindleMerge(file.sections.spindles)
      : key === 'macros' ? planMacroMerge(file.sections.macros)
        : key === 'machines' ? planMachineMerge(file.sections)
          : planMerge(file, key)
}

/** What each section of `file` holds, as the import dialog lists it. */
export function describeSection(file: SettingsFile, key: SectionKey): string {
  if (key !== 'tools' && key !== 'postProcessors' && key !== 'materials' && key !== 'spindles' && key !== 'macros' && key !== 'machines') return ''
  const r = libraryPlan(file, key)
  const adds = r.added.length + r.copied.length
  // Always both counts, the to-add one even at 0: "13 already in yours · 0 to add" is
  // the answer to "will this give me two of everything?", which is the question asked.
  return [
    r.same && `${r.same} already in yours`,
    `${adds} to add${r.copied.length ? ` (${r.copied.length} as a copy)` : ''}`,
  ].filter(Boolean).join(' · ')
}

/** What REPLACING a library from this file would do, for the import dialog's row. */
export function describeReplace(file: SettingsFile, key: 'tools' | 'postProcessors'): string {
  if (key === 'tools') {
    const p = planToolReplace(toolsIn(file.sections.tools))
    return `yours (${useToolStore.getState().tools.length}) swapped for the file's ${p.incoming}${p.kept.length ? ` · ${p.kept.length} the project uses kept` : ''}`
  }
  const p = planProfileReplace(file)
  return `yours (${usePostProcessorStore.getState().profiles.length}) swapped for the file's ${p.incoming}`
}

/** Whether importing this merge section would add anything at all. */
export function sectionAddsAnything(file: SettingsFile, key: LibrarySection): boolean {
  const r = libraryPlan(file, key)
  return r.added.length + r.copied.length > 0
}

// ─── Replace and restore ──────────────────────────────────────────────────────
// Both swap a whole list for another, so both are planned first, shown in a confirm
// that says exactly what changes, and only then applied — the plan IS what is applied.

export type MergeMode = 'merge' | 'replace'

/** Tool ids the open project's operations cut with. */
function toolIdsInUse(): Set<string> {
  return new Set(useToolpathStore.getState().operations.flatMap(toolIdsOf))
}

const sameTool = (a: Tool, b: Tool) => TOOL_KEYS.every((k) => (a as unknown as Record<string, unknown>)[k] === (b as unknown as Record<string, unknown>)[k]) && a.name === b.name

export interface ToolReplacePlan {
  list: Tool[]
  incoming: number    // tools the new list brings
  added: string[]     // tools of the new list the user does not already have exactly
  kept: string[]      // the user's tools kept because the open project cuts with them
  removed: string[]   // the user's tools that go
}

/**
 * The library as it would be with `target` in place of it. A tool the open project
 * cuts with is KEPT, under its own id — each operation names its tool by id, and a
 * library replaced from under it would leave every one of them with a missing tool. A
 * target tool that happens to share a kept tool's id moves to a fresh one.
 */
export function planToolReplace(target: Tool[]): ToolReplacePlan {
  const inUse = toolIdsInUse()
  const mine = useToolStore.getState().tools
  const kept = mine.filter((t) => inUse.has(t.id) && !target.some((x) => x.id === t.id && sameTool(x, t)))
  const keptIds = new Set(kept.map((t) => t.id))
  const list = [...target.map((t) => (keptIds.has(t.id) ? { ...t, id: uid('tool') } : { ...t })), ...kept]
  // Gone = not kept, and not in the new list exactly. By content, not id: a re-sized
  // `default-1` is replaced by the factory `default-1`, and that is a tool lost.
  return {
    list, incoming: target.length, kept: kept.map((t) => t.name),
    added: target.filter((x) => !mine.some((t) => sameTool(x, t))).map((t) => t.name),
    removed: mine.filter((t) => !keptIds.has(t.id) && !target.some((x) => sameTool(x, t))).map((t) => t.name),
  }
}

// Restoring the defaults is about the user's OWN rack: the folders imported beside it
// are carried across untouched, ids and all.
export const planRestoreTools = () =>
  planToolReplace([...DEFAULT_TOOLS, ...useToolStore.getState().tools.filter((t) => folderOf(t) !== '')])

export function applyToolReplace(plan: ToolReplacePlan) {
  const { selectedToolId } = useToolStore.getState()
  useToolStore.setState({ tools: plan.list, selectedToolId: plan.list.some((t) => t.id === selectedToolId) ? selectedToolId : null })
}

export interface ProfileReplacePlan {
  list: PostProcessorProfile[]
  activeId: string
  incoming: number
  removed: string[]
}

/** The post-processor list as it would be with the file's in place of it. */
export function planProfileReplace(file: SettingsFile): ProfileReplacePlan {
  const target = profilesIn(file.sections.postProcessors).map((p) => ({ ...p }))
  const mine = usePostProcessorStore.getState()
  const fileActive = (file.sections.postProcessors as { activeId?: unknown } | undefined)?.activeId
  const activeId = target.find((p) => p.id === fileActive)?.id ?? target.find((p) => p.id === mine.activeId)?.id ?? target[0]?.id ?? mine.activeId
  return { list: target, activeId, incoming: target.length, removed: mine.profiles.filter((p) => !target.some((t) => t.id === p.id)).map((p) => p.name) }
}

export interface BuiltinRestorePlan {
  list: PostProcessorProfile[]
  reset: string[]      // built-ins the user edited, put back to factory
  returned: string[]   // built-ins the user deleted, brought back
  keptOwn: string[]    // the user's own profiles, untouched
}

/**
 * Every built-in back to factory and every deleted one back; the user's own profiles
 * stay, after the built-ins. Nothing else is touched.
 */
export function planRestoreBuiltins(): BuiltinRestorePlan {
  const mine = usePostProcessorStore.getState().profiles
  const builtinIds = new Set(BUILTIN_PROFILES.map((b) => b.id))
  const own = mine.filter((p) => !builtinIds.has(p.id))
  const reset: string[] = [], returned: string[] = []
  for (const b of BUILTIN_PROFILES) {
    const had = mine.find((p) => p.id === b.id)
    if (!had) returned.push(b.name)
    else if (contentOf(had) !== contentOf(b) || had.name !== b.name) reset.push(had.name === b.name ? b.name : `${had.name} → ${b.name}`)
  }
  return { list: [...BUILTIN_PROFILES.map((b) => ({ ...b })), ...own], reset, returned, keptOwn: own.map((p) => p.name) }
}

const contentOf = (p: PostProcessorProfile) => JSON.stringify(ppKeys().filter((k) => k !== 'id' && k !== 'name' && k !== 'builtin').map((k) => (p as unknown as Record<string, unknown>)[k] ?? null))

export function applyRestoreBuiltins(plan: BuiltinRestorePlan) {
  const { activeId } = usePostProcessorStore.getState()
  usePostProcessorStore.setState({
    profiles: plan.list,
    activeId: plan.list.some((p) => p.id === activeId) ? activeId : plan.list[0].id,
    seededBuiltinIds: [...new Set([...usePostProcessorStore.getState().seededBuiltinIds, ...BUILTIN_PROFILES.map((b) => b.id)])],
  })
}

// How the machine settings read in a confirm: name and unit, so "Max feed 4321 → 3000
// mm/min" says what will change. Shown in mm, as stored.
const MACHINE_LABELS: Record<typeof MACHINE_KEYS[number], [string, string]> = {
  machineName: ['Name', ''], tableLimitWidthMM: ['Table width', 'mm'], tableLimitHeightMM: ['Table depth', 'mm'], tableLimitDepthMM: ['Z travel', 'mm'],
  machineRigidity: ['Rigidity', ''], maxFeedMmMin: ['Max feed', 'mm/min'], minSpindleRpm: ['Min spindle', 'rpm'],
  maxSpindleRpm: ['Max spindle', 'rpm'], spindleType: ['Spindle type', ''], customDialRpm: ['Custom dial', 'rpm'], autoFeedEnabled: ['Auto feeds', ''],
  accelXYMmS2: ['Accel X/Y', 'mm/s²'], accelZMmS2: ['Accel Z', 'mm/s²'], rapidRateXYMmMin: ['Rapid rate X/Y', 'mm/min'], maxRateZMmMin: ['Z max rate', 'mm/min'],
  maxRateADegMin: ['A max rate', '°/min'], accelADegS2: ['Accel A', '°/s²'],
  junctionDeviationMM: ['Junction deviation', 'mm'], machineXDir: ['Machine +X points', ''],
}

// What Restore puts back: every machine setting but its name, which is not a factory value.
const RESTORE_KEYS = MACHINE_KEYS.filter((k) => k !== 'machineName')

/** Each machine setting that differs from the factory value, as "Name: now → default". */
export function planRestoreMachine(): string[] {
  const now = useWorkpieceStore.getState() as unknown as Record<string, unknown>
  const factory = useWorkpieceStore.getInitialState() as unknown as Record<string, unknown>
  const show = (v: unknown) => (typeof v === 'boolean' ? (v ? 'on' : 'off') : Array.isArray(v) ? v.join('/') : String(v))
  // By value: the custom dial is an array, and one reloaded from storage is never the
  // factory's own instance.
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  return RESTORE_KEYS.filter((k) => !same(now[k], factory[k])).map((k) => {
    const [label, unit] = MACHINE_LABELS[k]
    const val = (v: unknown) => (k === 'spindleType' && typeof v === 'string' ? spindleInfo(v).label : show(v))
    return `${label}: ${val(now[k])} → ${val(factory[k])}${unit ? ` ${unit}` : ''}`
  })
}

export function applyRestoreMachine() {
  useWorkpieceStore.setState(pick(useWorkpieceStore.getInitialState(), RESTORE_KEYS))
}

/**
 * The spindle here that a file's machine runs, or undefined when this library has none like it.
 * Found by what it is, since an import may have given it a new id or name, and the
 * file's id may be another spindle here. The same id and name with other speeds is the user's own,
 * edited since the file was saved.
 */
function spindleHere(type: string, section: unknown): string | undefined {
  if (isBuiltinSpindle(type)) return type
  const theirs = (Array.isArray(section) ? section : []).map((v) => normalizeSpindleDef(v)).find((d) => d?.id === type)
  if (!theirs) return librarySpindle(type)?.id
  const alike = useSpindleStore.getState().spindles.filter((d) => sameSpindle({ ...d, name: theirs.name }, theirs))
  const mine = librarySpindle(type)
  return (alike.find((d) => d.id === type) ?? alike.find((d) => d.name === theirs.name) ?? alike[0]
    ?? (mine?.name === theirs.name ? mine : undefined))?.id
}

/** Install the chosen sections. Returns one line per section saying what happened. */
export function applySettings(file: SettingsFile, keys: SectionKey[], modes: Partial<Record<'tools' | 'postProcessors', MergeMode>> = {}): string[] {
  const out: string[] = []
  const s = file.sections
  const merged = (what: string, r: { added: string[]; copied: string[]; same: number }) => {
    const bits = [
      r.added.length && `${r.added.length} added`,
      r.copied.length && `${r.copied.length} brought in as a copy (${r.copied.join(', ')})`,
      r.same && `${r.same} already here`,
    ].filter(Boolean)
    out.push(`${what}: ${bits.join(', ') || 'nothing to add'}`)
  }
  for (const key of keys) {
    if (s[key] === undefined) continue
    switch (key) {
      case 'tools': {
        if (modes.tools === 'replace') {
          const plan = planToolReplace(toolsIn(s.tools))
          if (!plan.incoming) break
          applyToolReplace(plan)
          out.push(`Tools: replaced with the file's ${plan.incoming}${plan.kept.length ? `, ${plan.kept.length} this project uses kept` : ''}`)
          break
        }
        const r = planMerge(file, 'tools')
        useToolStore.setState({ tools: r.list as Tool[] })
        merged('Tools', r)
        break
      }
      case 'postProcessors': {
        if (modes.postProcessors === 'replace') {
          const plan = planProfileReplace(file)
          if (!plan.incoming) break
          usePostProcessorStore.setState({ profiles: plan.list, activeId: plan.activeId })
          out.push(`Post-processors: replaced with the file's ${plan.incoming}`)
          break
        }
        const r = planMerge(file, 'postProcessors')
        // Show the first one that came in, so a shared profile is on screen at once. Not when it
        // came with a machine: it is that one's, and choosing it here would give it to the one in use.
        const first = keys.includes('machines') ? undefined : r.list.find((p) => p.name === (r.added[0] ?? r.copied[0]))
        usePostProcessorStore.setState({ profiles: r.list as PostProcessorProfile[], ...(first ? { activeId: first.id } : {}) })
        merged('Post-processors', r)
        break
      }
      case 'materials': {
        const r = planMaterialMerge(s.materials)
        useMaterialStore.setState({ overrides: r.overrides, custom: r.custom })
        merged('Materials', r)
        break
      }
      case 'spindles': {
        const r = planSpindleMerge(s.spindles)
        useSpindleStore.setState({ spindles: r.spindles })
        merged('Spindles', r)
        break
      }
      case 'macros': {
        const r = planMacroMerge(s.macros)
        useMachineStore.setState({ macros: r.list })
        merged('Macros', r)
        break
      }
      case 'machines': {
        const r = planMachineMerge(s)
        useMachineLibraryStore.setState({ machines: r.list })
        merged('Machines', r)
        break
      }
      case 'machine':
        {
          const v = pickKnown(pick(useWorkpieceStore.getState(), MACHINE_KEYS), s.machine)
          // A spindle of a library this browser does not have (its section left out): keep
          // the one in use rather than name one that is not here.
          if (typeof v.spindleType === 'string') {
            const here = spindleHere(v.spindleType, s.spindles)
            if (here) v.spindleType = here; else delete v.spindleType
          }
          // pickKnown checks it is an array, not that it holds six speeds.
          if ('customDialRpm' in v) v.customDialRpm = normalizeCustomDial(v.customDialRpm)
          useWorkpieceStore.setState(v)
          const w = useWorkpieceStore.getState()
          useWorkpieceStore.setState(clampToChartedRange(w.spindleType, w.minSpindleRpm, w.maxSpindleRpm))
          migrateCustomSpindle()
        }
        out.push('Settings of the machine in use replaced')
        break
      case 'stock': {
        // Through the setters, which record the change: the stock is part of the open
        // document, so this import must be one the user can undo.
        const ws = useWorkpieceStore.getState()
        const v = pickKnown(pick(ws, STOCK_KEYS), s.stock) as Partial<Record<typeof STOCK_KEYS[number], never>>
        // Stock defaults are a flat board's.
        ws.setRotary(null)
        if (v.widthMM !== undefined) ws.setWidth(v.widthMM)
        if (v.heightMM !== undefined) ws.setHeight(v.heightMM)
        if (v.thicknessMM !== undefined) ws.setThickness(v.thicknessMM)
        if (v.units !== undefined) ws.setUnits(v.units)
        if (v.origin !== undefined) ws.setOrigin(v.origin)
        if (v.zOrigin !== undefined) ws.setZOrigin(v.zOrigin)
        // Only a material this library has: the materials section, if ticked, came in first.
        if (v.material !== undefined && materialExists(v.material)) ws.setMaterial(v.material)
        if (v.safeHeightMM !== undefined) ws.setSafeHeight(v.safeHeightMM)
        out.push('Stock defaults replaced')
        break
      }
      case 'formDefaults': {
        const d = s.formDefaults
        if (d && typeof d === 'object' && !Array.isArray(d)) {
          useFormDefaultsStore.setState({ defaults: d as Record<string, Record<string, unknown>> })
          out.push('Last-used form values replaced')
        }
        break
      }
      case 'machineTab':
        // Never mid-connection: the address of a live link is not this file's to change.
        useMachineStore.setState(settingsIn(pick(useMachineStore.getState(), MACHINE_TAB_KEYS.filter((k) => k !== 'address' || useMachineStore.getState().link === 'disconnected')), s.machineTab))
        out.push('Machine tab settings replaced')
        break
      case 'interface':
        {
          const { feedTime, moveLocked, ...ui } = settingsIn(interfaceNow(), s.interface)
          if (feedTime !== undefined) useWorkpieceStore.setState({ feedTime: feedTime as FeedTime })
          useUIStore.setState((now) => ({ ...ui,
            ...(moveLocked === undefined ? {} : now.moveLockedBeforeCam === null ? { moveLocked } : { moveLockedBeforeCam: moveLocked }) }))
        }
        out.push('Interface settings replaced')
        break
    }
  }
  return out
}

// ── Importing a tool set into a folder (the Tool Library's own Import) ────────────────

/** A tool file read and converted, before any folder is chosen for it. */
export interface ToolFileImport {
  fileName: string
  format: 'FreazyKam' | 'Fusion 360'
  tools: Tool[]
  skipped: { name: string; why: string }[]
  notes: string[]
  // What the folder is called unless the user says otherwise: the vendor most of a
  // catalogue comes from, else the file's own name.
  folder: string
}

/**
 * Read a tool file — a `.fkset` with a tools section, or a Fusion 360 tool library —
 * into tools. Pure apart from `mintId`; throws SettingsFileError with a status-bar message.
 */
export function readToolFile(fileName: string, text: string): ToolFileImport {
  const stem = fileName.replace(/\.[^.]*$/, '').trim() || 'Imported'
  let data: unknown
  try { data = JSON.parse(text) } catch { throw new SettingsFileError('it is not a tool set FreazyKam can read (a .fkset or a Fusion 360 tool library)') }
  if (isFusionLibrary(data)) {
    const f = fromFusionLibrary(data, () => uid('tool'))
    // Folders are flat here: the file's tools all land in the one chosen on import.
    return { fileName, format: 'Fusion 360', tools: f.tools, skipped: f.skipped, notes: f.notes, folder: f.vendor ?? stem }
  }
  const file = parseSettings(text)
  if (!file.sections.tools) throw new SettingsFileError('that settings file has no tools in it')
  return { fileName, format: 'FreazyKam', tools: toolsIn(file.sections.tools), skipped: [], notes: [], folder: stem }
}

/** Ask for a tool file and read it. Null (after saying why) when there is nothing usable. */
export function pickToolFile(): Promise<ToolFileImport | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = `${SETTINGS_EXT},.json`
    input.oncancel = () => resolve(null)
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) { resolve(null); return }
      try {
        resolve(readToolFile(file.name, await file.text()))
      } catch (e) {
        useUIStore.getState().showStatus(`Could not import ${file.name} — ${(e as Error).message}.`, 'error')
        resolve(null)
      }
    }
    input.click()
  })
}

/** The folder name as stored: '' for My Tools, however it was typed. */
export const folderKey = (name: string) => (name.trim() === MY_TOOLS ? '' : name.trim())

/** What importing `tools` into `folder` would do — the same merge `applyToolFolderImport` runs. */
export function planToolFolderImport(tools: Tool[], folder: string): MergeResult<Tool> {
  const key = folderKey(folder)
  return mergeIntoFolders(useToolStore.getState().tools, tools.map((t) => withFolder(t, key)), () => uid('tool'), TOOL_KEYS)
}

export function applyToolFolderImport(tools: Tool[], folder: string): MergeResult<Tool> {
  const r = planToolFolderImport(tools, folder)
  useToolStore.setState({ tools: r.list, openFolder: folderKey(folder) })
  return r
}

export interface FolderDeletePlan {
  folder: string
  removed: Tool[]
  kept: Tool[]     // the open project cuts with these — they stay, and so does the folder
}

/** What deleting a folder would do. A tool an operation names by id is never deleted under it. */
export function planDeleteFolder(folder: string): FolderDeletePlan {
  const inUse = toolIdsInUse()
  const tools = useToolStore.getState().tools.filter((t) => folder !== '' && folderOf(t) === folder)
  return { folder, removed: tools.filter((t) => !inUse.has(t.id)), kept: tools.filter((t) => inUse.has(t.id)) }
}

/** False, changing nothing, when it would empty the library (deleteTool's rule: never the last tool). */
export function applyDeleteFolder(plan: FolderDeletePlan): boolean {
  const gone = new Set(plan.removed.map((t) => t.id))
  const s = useToolStore.getState()
  const tools = s.tools.filter((t) => !gone.has(t.id))
  if (tools.length === 0) return false
  useToolStore.setState({
    tools,
    openFolder: tools.some((t) => folderOf(t) === s.openFolder) ? s.openFolder : '',
    selectedToolId: tools.some((t) => t.id === s.selectedToolId) ? s.selectedToolId : null,
  })
  return true
}

/** One folder's tools as a tool set to share — filed loose, the importer names the folder. */
export function exportToolFolder(folder: string) {
  const tools = useToolStore.getState().tools.filter((t) => folderOf(t) === folder).map((t) => withFolder(t, ''))
  const name = folder || 'my-tools'
  downloadText(fileOf({ tools }), `${sanitizeFileName(name, 'tools')}${SETTINGS_EXT}`, 'application/json')
  useUIStore.getState().showStatus(`Exported ${tools.length} tool${tools.length === 1 ? '' : 's'} from "${folder || MY_TOOLS}" — the file is in your downloads.`, 'info')
}
