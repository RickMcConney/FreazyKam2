import { describe, it, expect } from 'vitest'
import { rank } from './CommandPalette'

const item = (label: string, group = 'Add toolpath', keywords?: string) => ({ id: label, label, group, keywords, run: () => {} })

describe('the ⌘K search', () => {
  const items = [item('Profile'), item('Pocket', 'Add toolpath', 'clear the area inside a shape'), item('Tool library', 'Workshop', 'bits cutters'), item('Corner plate', 'Object')]
  it('finds by label, group and keywords, every word somewhere', () => {
    expect(rank(items, 'pocket').map((i) => i.label)).toEqual(['Pocket'])
    expect(rank(items, 'cutters').map((i) => i.label)).toEqual(['Tool library'])
    expect(rank(items, 'add pro').map((i) => i.label)).toEqual(['Profile'])
    expect(rank(items, 'xyz')).toEqual([])
  })
  it('puts a label that starts with the query before one that only contains it', () => {
    expect(rank([item('Corner plate', 'Object'), item('Corners', 'Path tools'), item('Round corner', 'Object')], 'corner').map((i) => i.label))
      .toEqual(['Corner plate', 'Corners', 'Round corner'])
  })
  it('an empty query keeps everything in order', () => {
    expect(rank(items, '  ')).toEqual(items)
  })
})
