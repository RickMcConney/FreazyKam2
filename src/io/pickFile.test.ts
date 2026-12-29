import { describe, it, expect } from 'vitest'
import { acceptFor } from './pickFile'
import { stripExt } from './currentFile'

describe('files on an iPad', () => {
  it('the picker names no extensions there, as iPadOS greys out the ones it does not know', () => {
    expect(acceptFor('.fkam', { platform: 'MacIntel', maxTouchPoints: 5 })).toBe('')
    expect(acceptFor('.fkam', { platform: 'iPad', maxTouchPoints: 5 })).toBe('')
  })
  it('it does on a computer, a touch screen on Windows too', () => {
    expect(acceptFor('.fkam', { platform: 'MacIntel', maxTouchPoints: 0 })).toBe('.fkam')
    expect(acceptFor('.fkam', { platform: 'Win32', maxTouchPoints: 10 })).toBe('.fkam')
  })
  it('a file it saved as .fkam.json is named without either', () => {
    expect(stripExt('Sign v1.2.fkam.json')).toBe('Sign v1.2')
    expect(stripExt('Sign v1.2.fkam')).toBe('Sign v1.2')
    expect(stripExt('Bits.fkset.json')).toBe('Bits')
    expect(stripExt('Bits.json')).toBe('Bits')
  })
})
