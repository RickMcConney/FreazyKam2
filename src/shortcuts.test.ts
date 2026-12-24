import { describe, it, expect } from 'vitest'
import { SHORTCUTS, matchShortcut, applies, withShortcut } from './shortcuts'

const where = ['anywhere', 'canvas', 'design', 'edit', 'simulate'] as const
const steps = ['design', 'simulate', 'machine'] as const

describe('shortcut table', () => {
  it('no two shortcuts answer the same key in the same place', () => {
    for (const step of steps) for (const canvas of [true, false]) {
      const seen = new Map<string, string>()
      for (const s of SHORTCUTS) {
        if (!applies(s.where, { step, canvas })) continue
        for (const k of s.keys) {
          const sig = `${s.mod ? 'mod+' : ''}${s.mod && s.shift ? 'shift+' : ''}${k}`
          expect(seen.get(sig), `${sig} in ${step}${canvas ? ' (canvas)' : ''}: ${seen.get(sig)} and ${s.id}`).toBeUndefined()
          seen.set(sig, s.id)
        }
      }
    }
  })

  it('ids are unique and every place is known', () => {
    expect(new Set(SHORTCUTS.map((s) => s.id)).size).toBe(SHORTCUTS.length)
    for (const s of SHORTCUTS) expect(where).toContain(s.where)
  })

  const key = (k: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }> = {}) =>
    ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, ...mods })

  it('S opens the shapes and G is snap; Ctrl/⌘+G still groups', () => {
    const design = { step: 'design' as const, canvas: true }
    expect(matchShortcut(key('s'), design)?.id).toBe('shapes')
    expect(matchShortcut(key('g'), design)?.id).toBe('snap')
    expect(matchShortcut(key('g', { metaKey: true }), design)?.id).toBe('group')
    expect(matchShortcut(key('G', { ctrlKey: true, shiftKey: true }), design)?.id).toBe('ungroup')
    expect(matchShortcut(key('s', { metaKey: true }), design)?.id).toBe('save')
  })

  it('drawing tools only in Design; Delete not on the Machine step', () => {
    expect(matchShortcut(key('p'), { step: 'simulate', canvas: true })).toBeNull()
    expect(matchShortcut(key('g'), { step: 'simulate', canvas: true })?.id).toBe('snap')
    expect(matchShortcut(key('Delete'), { step: 'machine', canvas: false })).toBeNull()
    expect(matchShortcut(key('Delete'), { step: 'design', canvas: true })?.id).toBe('delete')
  })

  it('Space plays only in Simulate: in Design it is held to pan', () => {
    expect(matchShortcut(key(' '), { step: 'design', canvas: true })).toBeNull()
    expect(matchShortcut(key(' '), { step: 'machine', canvas: false })).toBeNull()
    expect(matchShortcut(key(' '), { step: 'simulate', canvas: true })?.id).toBe('play')
    expect(matchShortcut(key(' '), { step: 'simulate', canvas: false })?.id).toBe('play')
  })

  it('tooltips carry the key', () => {
    expect(withShortcut('Pen', 'pen')).toBe('Pen (P)')
  })
})
