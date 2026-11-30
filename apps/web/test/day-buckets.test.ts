import { describe, expect, it } from 'vitest'
import { screenByHour, toDayBuckets, totals } from '../src/lib/analytics/aggregate'
import type { Buckets, DayBuckets } from '../src/lib/data/types'

const hourly: Buckets = {
  usage: [
    { deviceId: 'a', day: '2026-11-01', hour: 9, packageName: 'app.one', foregroundMs: 1_000 },
    { deviceId: 'a', day: '2026-11-01', hour: 10, packageName: 'app.one', foregroundMs: 2_000 },
    { deviceId: 'b', day: '2026-11-01', hour: 10, packageName: 'app.one', foregroundMs: 500 },
  ],
  keys: [
    { deviceId: 'a', day: '2026-11-01', hour: 9, keyClass: 'dpad', count: 3 },
    { deviceId: 'a', day: '2026-11-01', hour: 10, keyClass: 'dpad', count: 4 },
  ],
  screen: [
    { deviceId: 'a', day: '2026-11-01', hour: 9, screenOnMs: 60_000 },
    { deviceId: 'a', day: '2026-11-01', hour: 10, screenOnMs: 120_000 },
  ],
}

describe('day-grain buckets', () => {
  it('sums hours into one row per device and day', () => {
    const day: DayBuckets = toDayBuckets(hourly)
    expect(day.usage.find((r) => r.deviceId === 'a')).toEqual({
      deviceId: 'a',
      day: '2026-11-01',
      packageName: 'app.one',
      foregroundMs: 3_000,
    })
    expect(day.keys).toEqual([{ deviceId: 'a', day: '2026-11-01', keyClass: 'dpad', count: 7 }])
    expect(day.screen).toEqual([{ deviceId: 'a', day: '2026-11-01', screenOnMs: 180_000 }])
  })

  it('keeps the totals of the hourly rows', () => {
    expect(totals(toDayBuckets(hourly))).toEqual(totals(hourly))
  })

  it('is rejected by hour views at compile time', () => {
    const day = toDayBuckets(hourly)
    // @ts-expect-error hour-grain views need hourly buckets; day buckets have no hour
    screenByHour(day)
    expect(screenByHour(hourly).length).toBeGreaterThan(0)
  })
})
