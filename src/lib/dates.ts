export const BUSINESS_TIME_ZONE = 'Asia/Phnom_Penh'

const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** Today's business date as YYYY-MM-DD (Asia/Phnom_Penh), matching SQL business_today(). */
export function businessToday(now: Date = new Date()): string {
  return dayFormat.format(now)
}

/** YYYY-MM-DD plus a number of days (calendar arithmetic, no time zone involved). */
export function addDays(date: string, days: number): string {
  const [y = 1970, m = 1, d = 1] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

const TERM_DAYS: Record<string, number> = { days_7: 7, days_15: 15, days_30: 30 }

/** Mirrors SQL due_date_for(). */
export function dueDateFor(date: string, terms: string): string {
  return addDays(date, TERM_DAYS[terms] ?? 0)
}

/** "7 Dec 2026" style date for lists and documents. */
export function formatDate(date: string, locale: string): string {
  const [y = 1970, m = 1, d = 1] = date.slice(0, 10).split('-').map(Number)
  return new Intl.DateTimeFormat(locale === 'km' ? 'km-KH' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)))
}

/** "7 Dec" style date for chart axes, where the year is clear from the context. */
export function formatDayMonth(date: string, locale: string): string {
  const [y = 1970, m = 1, d = 1] = date.slice(0, 10).split('-').map(Number)
  return new Intl.DateTimeFormat(locale === 'km' ? 'km-KH' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)))
}
