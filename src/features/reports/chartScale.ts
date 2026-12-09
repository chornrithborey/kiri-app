/**
 * Round axis ticks (USD cents) covering min..max, about `target` steps of 1, 2 or 5 × 10ⁿ
 * dollars. Always includes 0 when the range crosses it, so the baseline is a tick.
 */
export function niceTicks(min: number, max: number, target = 4): number[] {
  const low = Math.min(min, 0)
  const high = max > low ? Math.max(max, 0) : low + 10_000 // nothing to show: $0–$100
  const raw = (high - low) / target
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = Math.max(100, [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? 10 * power)
  const first = Math.floor(low / step) * step
  const last = Math.ceil(high / step) * step
  const ticks: number[] = []
  for (let tick = first; tick <= last; tick += step) ticks.push(tick)
  return ticks
}

export interface AxisLabel {
  index: number
  /** Where the text is anchored, and how it is anchored. */
  x: number
  anchor: 'start' | 'middle' | 'end'
}

/**
 * X-axis labels that fit without touching: the latest slot is always labelled, then going
 * back, a label is kept only when it leaves `gap` px to the one after it. A label that would
 * run past the plot edge is anchored to that edge instead.
 */
export function fitAxisLabels(
  centres: readonly number[],
  widths: readonly number[],
  plot: { left: number; right: number },
  gap = 8,
): AxisLabel[] {
  const kept: AxisLabel[] = []
  let limit = Number.POSITIVE_INFINITY // left edge of the label kept last
  for (let index = centres.length - 1; index >= 0; index--) {
    const centre = centres[index] ?? 0
    const width = widths[index] ?? 0
    let left = centre - width / 2
    let anchor: AxisLabel['anchor'] = 'middle'
    let x = centre
    if (left + width > plot.right) {
      left = plot.right - width
      anchor = 'end'
      x = plot.right
    } else if (left < plot.left) {
      left = plot.left
      anchor = 'start'
      x = plot.left
    }
    if (left + width + gap > limit) continue
    kept.push({ index, x, anchor })
    limit = left
  }
  return kept.reverse()
}
