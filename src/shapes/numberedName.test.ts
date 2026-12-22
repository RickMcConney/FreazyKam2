import { describe, it, expect } from 'vitest'
import { numberedName } from './placeShape'

describe('naming a new object', () => {
  it('numbers from the second on', () => {
    expect(numberedName('Circle', [])).toBe('Circle')
    expect(numberedName('Circle', ['Circle'])).toBe('Circle 2')
    expect(numberedName('Circle', ['Circle', 'Circle 2'])).toBe('Circle 3')
  })

  it('goes past the highest, so a deleted number does not come back beside later ones', () => {
    expect(numberedName('Circle', ['Circle', 'Circle 3'])).toBe('Circle 4')
    expect(numberedName('Circle', ['Circle 2'])).toBe('Circle 3')
  })

  it('counts its own kind only, not names that merely start alike', () => {
    expect(numberedName('Gear', ['Circle', 'Gear Teeth', 'Gearbox', 'Gear 2 Teeth', 'Gear copy'])).toBe('Gear')
  })
})
