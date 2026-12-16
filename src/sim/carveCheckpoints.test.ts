import { describe, it, expect } from 'vitest'
import { CarveCheckpoints } from './carveCheckpoints'

const grid = (v: number) => new Float32Array([v])

describe('CarveCheckpoints — which states of the stock are kept', () => {
  it('keeps every tool change, and hands back the one nearest before a point', () => {
    const c = new CarveCheckpoints([10, 20], 4)
    for (let at = 1; at <= 25; at++) if (c.due(at)) c.save(at, grid(at), null)
    expect([5, 10, 15, 20, 99].map((i) => c.before(i)?.at ?? null)).toEqual([null, 10, 10, 20, 20])
    expect(c.before(15)!.topZ[0]).toBe(10)
  })

  it('keeps a copy: carving on does not change it', () => {
    const c = new CarveCheckpoints([1], 4), live = grid(5), mark = new Uint8Array([7])
    c.save(1, live, mark)
    live[0] = 0; mark[0] = 0
    expect([c.before(1)!.topZ[0], c.before(1)!.damage![0]]).toEqual([5, 7])
  })

  it('adds states in between by time spent carving, and not again on ground already covered', () => {
    const c = new CarveCheckpoints([], 4, 500)
    c.spent(400); expect(c.due(5)).toBe(false)
    c.spent(200); expect(c.due(6)).toBe(true)
    c.save(6, grid(0), null)
    c.spent(600)
    expect([c.due(4), c.due(6), c.due(9)]).toEqual([false, false, true])
  })

  it('stays inside its memory, and the states in between never take a tool change\'s place', () => {
    const c = new CarveCheckpoints([50, 100], 10, 0, 40)   // room for four
    for (let at = 1; at <= 120; at++) { c.spent(1); if (c.due(at)) c.save(at, grid(at), null) }
    expect(c.count).toBeLessThanOrEqual(4)
    expect([c.before(50)!.at, c.before(100)!.at]).toEqual([50, 100])
  })

  it('spreads the states in between over a long run instead of crowding its start', () => {
    const c = new CarveCheckpoints([1000], 10, 1, 100)   // room for ten, 1000 ms of carving
    for (let at = 1; at <= 1000; at++) { c.spent(1); if (c.due(at)) c.save(at, grid(at), null) }
    expect(c.count).toBeLessThanOrEqual(10)
    // Nowhere is more than a quarter of the run from a state behind it.
    for (let at = 1; at <= 1000; at++) expect(at - (c.before(at)?.at ?? 0)).toBeLessThanOrEqual(250)
  })

  it('with more tool changes than room, still keeps the finished part', () => {
    const c = new CarveCheckpoints([1, 2, 3, 4, 5], 10, 0, 30)
    for (let at = 1; at <= 5; at++) if (c.due(at)) c.save(at, grid(at), null)
    expect([c.count, c.before(99)!.at]).toEqual([3, 5])
  })
})
