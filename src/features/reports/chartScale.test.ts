import { describe, expect, it } from 'vitest'
import { fitAxisLabels, niceTicks } from './chartScale'

describe('niceTicks (USD cents)', () => {
  it('starts at zero and steps by round dollar amounts', () => {
    expect(niceTicks(0, 123_456)).toEqual([0, 50_000, 100_000, 150_000])
    expect(niceTicks(0, 80_000)).toEqual([0, 20_000, 40_000, 60_000, 80_000])
  })

  it('includes zero and goes below it when profit is negative', () => {
    const ticks = niceTicks(-30_000, 90_000)
    expect(ticks).toContain(0)
    expect(ticks[0]).toBeLessThanOrEqual(-30_000)
    expect(ticks.at(-1)).toBeGreaterThanOrEqual(90_000)
  })

  it('shows $0–$100 when there is nothing to plot', () => {
    expect(niceTicks(0, 0)).toEqual([0, 5_000, 10_000])
  })

  it('never steps by less than a dollar', () => {
    expect(niceTicks(0, 150)).toEqual([0, 100, 200])
  })
})

describe('fitAxisLabels', () => {
  const plot = { left: 0, right: 300 }

  it('labels every slot when there is room', () => {
    const labels = fitAxisLabels([30, 90, 150, 210, 270], [40, 40, 40, 40, 40], plot)
    expect(labels.map((l) => l.index)).toEqual([0, 1, 2, 3, 4])
    expect(labels.every((l) => l.anchor === 'middle')).toBe(true)
  })

  it('always labels the latest slot, pins it to the edge, and drops labels that would touch it', () => {
    // 30 slots of 10 px; labels 44 px wide. The last one is pinned to the right edge.
    const centres = Array.from({ length: 30 }, (_, i) => i * 10 + 5)
    const labels = fitAxisLabels(centres, centres.map(() => 44), plot)
    const last = labels.at(-1)
    expect(last).toEqual({ index: 29, x: 300, anchor: 'end' })
    // No two kept labels overlap (8 px gap).
    for (let i = 1; i < labels.length; i++) {
      const a = labels[i - 1]!
      const b = labels[i]!
      const right = (l: typeof a): number => (l.anchor === 'end' ? l.x : l.anchor === 'start' ? l.x + 44 : l.x + 22)
      const left = (l: typeof a): number => right(l) - 44
      expect(right(a) + 8).toBeLessThanOrEqual(left(b))
    }
    expect(labels.length).toBeGreaterThanOrEqual(5)
  })

  it('pins a first label that would run past the left edge', () => {
    expect(fitAxisLabels([5], [40], plot)).toEqual([{ index: 0, x: 0, anchor: 'start' }])
  })
})
