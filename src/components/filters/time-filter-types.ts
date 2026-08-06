export type TimeFilterMode = 'all' | 'year' | 'month' | 'range'

export type TimePickerValue = string | [string, string] | null

export type TimeFilterValue =
  | { mode: 'all' }
  | { mode: 'year'; year: number; dateFrom: string; dateTo: string }
  | { mode: 'month'; year: number; month: number; dateFrom: string; dateTo: string }
  | { mode: 'range'; dateFrom: string; dateTo: string }

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const YEAR_PATTERN = /^\d{4}$/
const MONTH_PATTERN = /^(\d{4})-(\d{2})$/

export function toTimeFilterValue(mode: TimeFilterMode, value: TimePickerValue): TimeFilterValue {
  if (mode === 'year' && typeof value === 'string' && YEAR_PATTERN.test(value)) {
    const year = Number(value)
    return {
      mode,
      year,
      dateFrom: formatUtcDate(year, 0, 1),
      dateTo: formatUtcDate(year + 1, 0, 1),
    }
  }

  if (mode === 'month' && typeof value === 'string') {
    const match = MONTH_PATTERN.exec(value)
    if (match) {
      const year = Number(match[1])
      const monthIndex = Number(match[2]) - 1
      if (monthIndex >= 0 && monthIndex <= 11) {
        const nextYear = monthIndex === 11 ? year + 1 : year
        const nextMonthIndex = monthIndex === 11 ? 0 : monthIndex + 1
        return {
          mode,
          year,
          month: monthIndex + 1,
          dateFrom: formatUtcDate(year, monthIndex, 1),
          dateTo: formatUtcDate(nextYear, nextMonthIndex, 1),
        }
      }
    }
  }

  if (mode === 'range' && Array.isArray(value) && value.length === 2) {
    const [dateFrom, inclusiveDateTo] = value
    if (isValidUtcDay(dateFrom) && isValidUtcDay(inclusiveDateTo) && dateFrom <= inclusiveDateTo) {
      return {
        mode,
        dateFrom,
        dateTo: addUtcDays(inclusiveDateTo, 1),
      }
    }
  }

  return { mode: 'all' }
}

function isValidUtcDay(value: string): boolean {
  if (!DAY_PATTERN.test(value)) return false

  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function addUtcDays(value: string, days: number): string {
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day + days))
  return formatUtcDate(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
}

function formatUtcDate(year: number, monthIndex: number, day: number): string {
  const date = new Date(Date.UTC(year, monthIndex, day))
  return date.toISOString().slice(0, 10)
}
