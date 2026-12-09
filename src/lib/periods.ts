import { addDays, businessToday } from './dates'

// Report periods in business dates (YYYY-MM-DD, Asia/Phnom_Penh). Weeks run Monday to Sunday.
export type PeriodPreset = 'today' | 'this_week' | 'last_week' | 'this_month' | 'last_month' | 'custom'
export const PERIOD_PRESETS: readonly PeriodPreset[] = ['today', 'this_week', 'last_week', 'this_month', 'last_month', 'custom']

export interface Period {
  /** First day, inclusive. */
  from: string
  /** Last day, inclusive. */
  to: string
}

const parts = (date: string): [number, number, number] => {
  const [y = 1970, m = 1, d = 1] = date.split('-').map(Number)
  return [y, m, d]
}
const iso = (y: number, m: number, d: number): string => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10)

/** Monday of the week the date is in. */
export function weekStart(date: string): string {
  const [y, m, d] = parts(date)
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 = Sunday
  return addDays(date, -((weekday + 6) % 7))
}

/** The dates a preset covers, seen from `today`. Whole weeks and months, also when not over yet. */
export function presetPeriod(preset: Exclude<PeriodPreset, 'custom'>, today: string = businessToday()): Period {
  const [y, m] = parts(today)
  switch (preset) {
    case 'today':
      return { from: today, to: today }
    case 'this_week': {
      const from = weekStart(today)
      return { from, to: addDays(from, 6) }
    }
    case 'last_week': {
      const from = addDays(weekStart(today), -7)
      return { from, to: addDays(from, 6) }
    }
    case 'this_month':
      return { from: iso(y, m, 1), to: iso(y, m + 1, 0) }
    case 'last_month':
      return { from: iso(y, m - 1, 1), to: iso(y, m, 0) }
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** A custom range is usable when both ends are dates and it runs forwards. */
export function isValidPeriod(period: Period): boolean {
  return ISO_DATE.test(period.from) && ISO_DATE.test(period.to) && period.from <= period.to
}

export const inPeriod = (date: string, period: Period): boolean => date >= period.from && date <= period.to
