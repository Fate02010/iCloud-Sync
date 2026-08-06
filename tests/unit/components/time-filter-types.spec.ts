import { describe, expect, test } from 'vitest'
import { toTimeFilterValue } from '@/components/filters/time-filter-types'

describe('toTimeFilterValue', () => {
  test('将年份转换为 UTC 年度半开区间', () => {
    expect(toTimeFilterValue('year', '2025')).toEqual({
      mode: 'year',
      year: 2025,
      dateFrom: '2025-01-01',
      dateTo: '2026-01-01',
    })
  })

  test('将月份转换为 UTC 月度半开区间', () => {
    expect(toTimeFilterValue('month', '2024-12')).toEqual({
      mode: 'month',
      year: 2024,
      month: 12,
      dateFrom: '2024-12-01',
      dateTo: '2025-01-01',
    })
  })

  test('将日期范围的结束日期转换为次日的排他边界', () => {
    expect(toTimeFilterValue('range', ['2025-02-01', '2025-02-28'])).toEqual({
      mode: 'range',
      dateFrom: '2025-02-01',
      dateTo: '2025-03-01',
    })
  })

  test('拒绝不完整、无效或倒置的日期输入', () => {
    expect(toTimeFilterValue('month', '2025-13')).toEqual({ mode: 'all' })
    expect(toTimeFilterValue('range', ['2025-02-01', '2025-01-31'])).toEqual({ mode: 'all' })
    expect(toTimeFilterValue('range', null)).toEqual({ mode: 'all' })
  })
})
