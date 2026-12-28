import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fileToSaveTo, useCurrentFile } from './currentFile'
import { openFreazyKamText, useOpenedSettings } from './openFile'
import { newProject } from './projectLoad'
import { PROJECT_VERSION } from './projectSave'
import { SETTINGS_FORMAT } from './settingsMerge'
import { usePathsStore } from '../store/pathsStore'
import { useProjectStore } from '../store/projectStore'
import { useUIStore } from '../store/uiStore'

vi.mock('../cam/regenerate', async (real) => ({ ...await real<object>(), regenerateAll() {} }))

const project = (id: string) => JSON.stringify({
  version: PROJECT_VERSION, name: 'inside', workpiece: {}, tools: [], operations: [],
  paths: [{ id, name: id, d: 'M0 0 L10 0 L10 10 Z', visible: true, color: '#fff' }],
})
const settings = (sections: object) => JSON.stringify({ format: SETTINGS_FORMAT, version: 1, savedAt: '', sections })
const ids = () => usePathsStore.getState().paths.map((p) => p.id)
const status = () => useUIStore.getState().statusMessage

beforeEach(() => { newProject(); useOpenedSettings.setState({ settings: null, tools: null }) })

describe('opening a FreazyKam file goes by what is in it', () => {
  it('a project replaces the drawing and takes the file’s name', () => {
    openFreazyKamText(project('a'), 'door.fkam', { id: '1', name: 'door.fkam' })
    expect(ids()).toEqual(['a'])
    expect(useProjectStore.getState().name).toBe('door')
    expect(useCurrentFile.getState().file?.id).toBe('1')
  })
  it('a tool set asks for its folder, and leaves the drawing and its file alone', () => {
    openFreazyKamText(project('a'), 'door.fkam', { id: '1', name: 'door.fkam' })
    openFreazyKamText(settings({ tools: [] }), 'bits.fkset', { id: '2', name: 'bits.fkset' })
    expect(useOpenedSettings.getState().tools?.folder).toBe('bits')
    expect(useOpenedSettings.getState().settings).toBeNull()
    expect(ids()).toEqual(['a'])
    expect(useCurrentFile.getState().file?.id).toBe('1')
  })
  it('any other settings ask which parts, whatever the extension', () => {
    openFreazyKamText(settings({ tools: [], machine: {} }), 'mine.json')
    expect(Object.keys(useOpenedSettings.getState().settings!.sections)).toEqual(['tools', 'machine'])
    expect(useOpenedSettings.getState().tools).toBeNull()
  })
  it('a damaged file is reported, with the drawing as it was', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    openFreazyKamText(project('a'), 'a.fkam')
    for (const text of ['{', '[]', '{"paths":[{}]}', settings({}).replace('{}', '3')]) openFreazyKamText(text, 'bad.fkam')
    expect(ids()).toEqual(['a'])
    expect(JSON.stringify(status())).toContain('Could not open bad.fkam')
  })
})

describe('a file from disk over unsaved work', () => {
  it('asks first, and opens on the user’s word', () => {
    usePathsStore.getState().addPaths([{ id: 'mine', name: 'mine', d: 'M0 0 L5 5', visible: true, color: '#fff' }])
    openFreazyKamText(project('a'), 'a.fkam', { id: '1', name: 'a.fkam' })
    expect(ids()).toEqual(['mine'])
    useUIStore.getState().confirmDiscard!.proceed()
    expect(ids()).toEqual(['a'])
    expect(useCurrentFile.getState().file?.id).toBe('1')
  })
})

describe('Save writes to the project’s own file', () => {
  const file = { id: '1', name: 'door v1.2.fkam' }
  it('unless there is none, or the project was renamed', () => {
    expect(fileToSaveTo(null, 'door')).toBeNull()
    expect(fileToSaveTo(file, 'door v1.2')).toBe(file)
    expect(fileToSaveTo(file, 'door v2')).toBeNull()
  })
  it('also when the name has characters a file cannot', () => {
    expect(fileToSaveTo({ id: '1', name: 'half_quarter.fkam' }, 'half/quarter')).not.toBeNull()
  })
  it('and never after another project took its place', () => {
    openFreazyKamText(project('a'), 'a.fkam', file)
    newProject()
    expect(useCurrentFile.getState().file).toBeNull()
  })
})
