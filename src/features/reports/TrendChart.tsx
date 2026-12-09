import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { formatUsdCompact } from '@/lib/money'
import { fitAxisLabels, niceTicks } from './chartScale'

// Revenue (columns) and net profit (line) share one USD axis. Colours: categorical slots 1
// and 2 of the dataviz reference palette, validated together on the white card (the orange
// line is under 3:1, so every value is also in the readout and the table view).
export const REVENUE_COLOR = '#257de0'
export const REVENUE_SELECTED = '#1757ac'
export const PROFIT_COLOR = '#f47230'
const GRID = '#e7e7e7'
const BASELINE = '#c2c2c2'
const CROSSHAIR = '#94a3b8'
const INK = '#475569' // slate-600, the app's secondary text

const PLOT_HEIGHT = 168
const TOP = 10
const AXIS_BAND = 24
const LEFT = 48
const RIGHT = 10
// Width of a 12 px axis label, estimated so labels can be spaced before they are drawn.
const labelWidth = (text: string): number => text.length * 7 + 2

export interface TrendPoint {
  revenue: number
  netProfit: number
}

interface TrendChartProps {
  points: readonly TrendPoint[]
  /** Short x-axis label per point. */
  axisLabels: readonly string[]
  selected: number
  onSelect: (index: number) => void
  /** Accessible name; the readout (describedBy) carries the selected values. */
  label: string
  describedBy: string
  dimmed?: boolean
}

/** Column with a 4 px rounded data end and a square end on the baseline. */
function columnPath(x: number, width: number, base: number, end: number): string {
  const height = Math.abs(base - end)
  if (height < 0.5) return ''
  const r = Math.min(4, width / 2, height)
  if (end < base) {
    return `M${x},${base}V${end + r}Q${x},${end} ${x + r},${end}H${x + width - r}Q${x + width},${end} ${x + width},${end + r}V${base}Z`
  }
  return `M${x},${base}V${end - r}Q${x},${end} ${x + r},${end}H${x + width - r}Q${x + width},${end} ${x + width},${end - r}V${base}Z`
}

export function TrendChart({ points, axisLabels, selected, onSelect, label, describedBy, dimmed }: TrendChartProps) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(320)

  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    setWidth(element.clientWidth || 320)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width) || 320)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const count = points.length
  const values = points.flatMap((point) => [point.revenue, point.netProfit])
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values))
  const low = ticks[0] ?? 0
  const high = ticks[ticks.length - 1] ?? 1
  const y = (value: number): number => TOP + ((high - value) / (high - low || 1)) * PLOT_HEIGHT
  const plotWidth = Math.max(width - LEFT - RIGHT, 1)
  const slot = plotWidth / Math.max(count, 1)
  const centre = (index: number): number => LEFT + slot * index + slot / 2
  const barWidth = Math.max(2, Math.min(24, slot - 2)) // 2 px surface gap between columns
  const zero = y(0)
  const xLabels = fitAxisLabels(
    points.map((_, index) => centre(index)),
    axisLabels.map(labelWidth),
    { left: 0, right: width - 2 },
  )
  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${centre(index)},${y(point.netProfit)}`).join('')
  const current = points[selected]

  const pick = (event: PointerEvent<SVGRectElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    const index = Math.floor(((event.clientX - rect.left) / rect.width) * count)
    onSelect(Math.min(count - 1, Math.max(0, index)))
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const next =
      event.key === 'ArrowLeft' ? selected - 1
      : event.key === 'ArrowRight' ? selected + 1
      : event.key === 'Home' ? 0
      : event.key === 'End' ? count - 1
      : null
    if (next == null) return
    event.preventDefault()
    onSelect(Math.min(count - 1, Math.max(0, next)))
  }

  return (
    <div
      ref={box}
      role="group"
      tabIndex={0}
      aria-label={label}
      aria-describedby={describedBy}
      onKeyDown={onKeyDown}
      className="rounded-lg transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
      style={{ opacity: dimmed ? 0.5 : 1 }}
    >
      <svg width={width} height={TOP + PLOT_HEIGHT + AXIS_BAND} aria-hidden="true" className="block">
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={LEFT} x2={width - RIGHT} y1={y(tick)} y2={y(tick)} stroke={tick === 0 ? BASELINE : GRID} strokeWidth={1} />
            <text x={LEFT - 6} y={y(tick)} dy="0.32em" textAnchor="end" fontSize={12} fill={INK} className="tabular-nums">
              {formatUsdCompact(tick)}
            </text>
          </g>
        ))}

        {current && <line x1={centre(selected)} x2={centre(selected)} y1={TOP} y2={TOP + PLOT_HEIGHT} stroke={CROSSHAIR} strokeWidth={1} />}

        {points.map((point, index) => (
          <path
            key={index}
            d={columnPath(centre(index) - barWidth / 2, barWidth, zero, y(point.revenue))}
            fill={index === selected ? REVENUE_SELECTED : REVENUE_COLOR}
          />
        ))}

        <path d={line} fill="none" stroke={PROFIT_COLOR} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {current && (
          <circle cx={centre(selected)} cy={y(current.netProfit)} r={4.5} fill={PROFIT_COLOR} stroke="#ffffff" strokeWidth={2} />
        )}

        {xLabels.map(({ index, x, anchor }) => (
          <text key={index} x={x} y={TOP + PLOT_HEIGHT + 17} textAnchor={anchor} fontSize={12} fill={INK}>
            {axisLabels[index]}
          </text>
        ))}

        {/* The whole plot is the pointer target; it snaps to the nearest day or week. */}
        <rect
          x={LEFT}
          y={TOP}
          width={plotWidth}
          height={PLOT_HEIGHT + AXIS_BAND}
          fill="transparent"
          style={{ touchAction: 'pan-y', cursor: 'crosshair' }}
          onPointerDown={pick}
          onPointerMove={pick}
        />
      </svg>
    </div>
  )
}
