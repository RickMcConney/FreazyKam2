import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'module'
import { commands } from '../components/CommandPalette'

vi.mock('./bridge', () => ({ desktop: { files: {} }, reportTheme() {} }))

interface Entry { id?: string; label?: string; role?: string; accelerator?: string; submenu?: Entry[]; click?: (item: unknown, window: unknown) => void }
const { template } = createRequire(import.meta.url)('../../desktop/menu.js')
const run = vi.fn()
const menu = (o: object): Entry[] => template({ mac: true, dev: false, dark: true, recent: ['/a/Door & frame.fkam'], openRecent() {}, clearRecent() {}, run, help() {}, checkForUpdate() {}, ...o })
const flat = (items: Entry[]): Entry[] => items.flatMap((i) => [i, ...flat(i.submenu ?? [])])

describe('the desktop menu bar', () => {
  it('names only commands the app has', () => {
    const known = new Set(commands().map((c) => c.id))
    const ids = flat(menu({})).flatMap((i) => i.id ?? [])
    expect(ids.length).toBeGreaterThan(15)
    expect(ids.filter((id) => !known.has(id))).toEqual([])
  })
  it('passes the command on', () => {
    flat(menu({})).find((i) => i.id === 'undo')!.click!(null, 'w')
    expect(run).toHaveBeenCalledWith('undo', 'w')
  })
  it('offers a reload, which loses the undo history, only in development', () => {
    const roles = (dev: boolean) => flat(menu({ dev })).map((i) => i.role)
    expect(roles(false)).not.toContain('reload')
    expect(roles(true)).toContain('reload')
  })
  it('has no key twice', () => {
    for (const mac of [true, false]) {
      const keys = flat(menu({ mac })).flatMap((i) => i.accelerator ?? [])
      expect(new Set(keys).size).toBe(keys.length)
    }
  })
})
