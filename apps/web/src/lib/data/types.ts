import type { KeyClass, LoggedEventType } from 'streamtrack-tv'

export const CATEGORIES = ['streaming', 'video', 'music', 'live-tv', 'games', 'kids', 'system', 'other'] as const
export type Category = (typeof CATEGORIES)[number]

export function isCategory(value: string): value is Category {
  return (CATEGORIES as readonly string[]).includes(value)
}

export interface Device {
  id: string
  name: string
  model: string | null
  memberId: string | null
  lastSeenAt: string | null
  revokedAt: string | null
  createdAt: string
  /** True when the TV owner turned Remote capture on, on the TV. */
  captureEnabled: boolean
}

export interface Member {
  id: string
  name: string
}

/** What the user and the TV told us about an app; the catalog fills in the rest. */
export interface AppRecord {
  packageName: string
  label: string | null
  category: Category | null
}

export interface AppInfo {
  packageName: string
  label: string
  category: Category
}

export interface UsageRow {
  deviceId: string
  day: string
  hour: number
  packageName: string
  foregroundMs: number
}

export interface KeyRow {
  deviceId: string
  day: string
  hour: number
  keyClass: KeyClass
  count: number
}

export interface ScreenRow {
  deviceId: string
  day: string
  hour: number
  screenOnMs: number
}

export interface Buckets {
  usage: UsageRow[]
  keys: KeyRow[]
  screen: ScreenRow[]
}

/** The same buckets summed over the hours of each day. Rows have no hour, so hour views cannot take them. */
export interface DayUsageRow {
  deviceId: string
  day: string
  packageName: string
  foregroundMs: number
}

export interface DayKeyRow {
  deviceId: string
  day: string
  keyClass: KeyClass
  count: number
}

export interface DayScreenRow {
  deviceId: string
  day: string
  screenOnMs: number
}

export interface DayBuckets {
  usage: DayUsageRow[]
  keys: DayKeyRow[]
  screen: DayScreenRow[]
}

export const GOAL_SCOPES = ['device', 'member', 'app', 'category'] as const
export type GoalScope = (typeof GOAL_SCOPES)[number]
export const GOAL_METRICS = ['screen_on', 'app_time', 'keypresses'] as const
export type GoalMetric = (typeof GOAL_METRICS)[number]
export const GOAL_PERIODS = ['day', 'week'] as const
export type GoalPeriod = (typeof GOAL_PERIODS)[number]

/**
 * A limit on one metric. `target` is a device id, member id, package name or category, depending on
 * `scope`. Time limits are in milliseconds, keypress limits are counts.
 */
export interface Goal {
  id: string
  scope: GoalScope
  target: string
  metric: GoalMetric
  period: GoalPeriod
  limit: number
}

/** Where the time zone of an account comes from: chosen in settings, the last synced TV, or neither. */
export type TimeZoneSource = 'account' | 'device' | 'default'

export interface Settings {
  timezone: string
  timezoneSource: TimeZoneSource
  locale: string
  retentionDays: number
  digestEnabled: boolean
}

export interface ShareLink {
  id: string
  deviceId: string | null
  expiresAt: string
  createdAt: string
}

/** One entry of the security log of a TV. `at` is the TV's clock, `receivedAt` the server's. */
export interface SecurityEventRecord {
  id: string
  deviceId: string
  type: LoggedEventType
  at: string
  receivedAt: string
  /** Wrong tries so far (`pin_wrong`) or the wait in seconds (`pin_wait_started`). */
  value: number | null
  /** Why a capture was refused or withheld (`capture_refused`, `capture_done`); `null` for other events. */
  detail: string | null
}

export interface SecurityEventFilter {
  /** `null` means every TV. */
  deviceIds: readonly string[] | null
  /** `null` means every type. */
  types: readonly LoggedEventType[] | null
  limit: number
}
