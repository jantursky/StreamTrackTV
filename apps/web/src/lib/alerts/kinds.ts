import { addDays, startOfWeek } from '../time/days'
import { evaluateGoal } from '../analytics/goals'
import type { AppInfo, Buckets, Device, Goal, ScreenRow, SecurityEventRecord, UsageRow } from '../data/types'

export const ALERT_KINDS = ['goal', 'bedtime', 'wrong_pin', 'silent_tv'] as const
export type AlertKind = (typeof ALERT_KINDS)[number]

/** Which alerts the owner turned on, and the quiet hours and bedtime window they set. Times are local minutes. */
export interface AlertSettings {
  goalReached: boolean
  bedtimeScreenOn: boolean
  wrongPin: boolean
  silentTv: boolean
  quietStart: number | null
  quietEnd: number | null
  bedtimeStart: number | null
  bedtimeEnd: number | null
  emailEnabled: boolean
  appNamesInAlerts: boolean
}

export const NO_ALERTS: AlertSettings = {
  goalReached: false,
  bedtimeScreenOn: false,
  wrongPin: false,
  silentTv: false,
  quietStart: null,
  quietEnd: null,
  bedtimeStart: null,
  bedtimeEnd: null,
  emailEnabled: false,
  appNamesInAlerts: false,
}

/** One thing worth telling the owner about, before channels and quiet hours are applied. */
export interface Candidate {
  kind: AlertKind
  /** Same key for the same situation, so a second evaluation finds the row already there. */
  dedupeKey: string
  occurredAt: string
  value: number | null
  /** Only set when the owner allowed app names. */
  app: string | null
}

export const MINUTES_PER_DAY = 1440
/** A device that has not synced for this long is reported. The daily cron cannot do better than a day. */
export const SILENT_AFTER_MS = 48 * 3_600_000
/** Three wrong PINs within this window, counted from the first of them, make an alert. */
const WRONG_PIN_COUNT = 3
const WRONG_PIN_WINDOW_MS = 24 * 3_600_000
/** A burst is only news while it is recent; older bursts were already visible on the dashboard. */
const WRONG_PIN_FRESH_MS = 2 * 3_600_000

/** Parses `HH:MM` or `HH:MM:SS` from Postgres `time` into minutes of the day; `null` when unset. */
export function minuteOf(value: string | null): number | null {
  if (value === null) return null
  const match = /^(\d{2}):(\d{2})/.exec(value)
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

/** Hour bucket `h` covers [h*60, h*60+60) of its local day. */
function overlaps(hour: number, from: number, to: number): boolean {
  return hour * 60 < to && hour * 60 + 60 > from
}

/** Whether a window crosses midnight, e.g. 22:00 to 07:00. Equal bounds make an empty window. */
function windowParts(start: number, end: number): [number, number][] {
  return start < end
    ? [[start, end]]
    : [
        [start, MINUTES_PER_DAY],
        [0, end],
      ]
}

/**
 * Screen time inside the bedtime window, one candidate per night. The night of a window that crosses midnight is
 * the day its evening part falls on, so the early-morning hours belong to the night before.
 */
export function bedtimeCandidates(
  screen: readonly ScreenRow[],
  window: { start: number; end: number },
  deviceId: string,
  occurredAt: string,
): Candidate[] {
  if (window.start === window.end) return []
  const parts = windowParts(window.start, window.end)
  const nights = new Map<string, number>()
  for (const row of screen) {
    if (row.deviceId !== deviceId || row.screenOnMs <= 0) continue
    if (!parts.some(([from, to]) => overlaps(row.hour, from, to))) continue
    const eveningHour = row.hour * 60 >= window.start
    const night = window.start < window.end || eveningHour ? row.day : addDays(row.day, -1)
    nights.set(night, (nights.get(night) ?? 0) + row.screenOnMs)
  }
  return [...nights].map(([night, ms]) => ({
    kind: 'bedtime',
    dedupeKey: night,
    occurredAt,
    value: ms,
    app: null,
  }))
}

/**
 * Goals that are over now. A goal is about the household, so it is reported by the device that brought it over:
 * a device goal by that device, a member goal by a device of that member, an app or category goal only when the
 * device used such an app in the window.
 */
export function goalCandidates(input: {
  goals: readonly Goal[]
  buckets: Buckets
  devices: readonly Device[]
  apps: (packageName: string) => AppInfo
  today: string
  device: Device
  occurredAt: string
  appNames: boolean
}): Candidate[] {
  const candidates: Candidate[] = []
  const deviceUsage = (window: { from: string; to: string }): UsageRow[] =>
    input.buckets.usage.filter((r) => r.deviceId === input.device.id && r.day >= window.from && r.day <= window.to)
  for (const goal of input.goals) {
    const progress = evaluateGoal(goal, input.buckets, {
      today: input.today,
      devices: input.devices,
      resolve: input.apps,
    })
    if (progress.status !== 'over') continue
    const window =
      goal.period === 'day'
        ? { from: input.today, to: input.today }
        : { from: startOfWeek(input.today), to: input.today }
    const relevant =
      goal.scope === 'device'
        ? goal.target === input.device.id
        : goal.scope === 'member'
          ? goal.target === input.device.memberId
          : deviceUsage(window).some((r) =>
              goal.scope === 'app' ? r.packageName === goal.target : input.apps(r.packageName).category === goal.target,
            )
    if (!relevant) continue
    const app = input.appNames && goal.scope === 'app' ? input.apps(goal.target).label : null
    candidates.push({
      kind: 'goal',
      dedupeKey: `${goal.id}:${window.from}`,
      occurredAt: input.occurredAt,
      value: progress.used,
      app,
    })
  }
  return candidates
}

/** Three wrong PINs within a day, reported once: the key is the event id of the third one. */
export function wrongPinCandidates(events: readonly SecurityEventRecord[], now: Date): Candidate[] {
  const recent = events
    .filter((e) => e.type === 'pin_wrong' && now.getTime() - Date.parse(e.at) < WRONG_PIN_WINDOW_MS)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  if (recent.length < WRONG_PIN_COUNT) return []
  const third = recent[WRONG_PIN_COUNT - 1]
  if (third === undefined || now.getTime() - Date.parse(third.at) > WRONG_PIN_FRESH_MS) return []
  return [{ kind: 'wrong_pin', dedupeKey: third.id, occurredAt: third.at, value: recent.length, app: null }]
}

/**
 * A TV that has not synced for two days. The key is the last sync truncated to the hour, so a TV that comes
 * back and goes silent again is reported again.
 */
export function silentCandidates(device: Pick<Device, 'lastSeenAt'>, now: Date): Candidate[] {
  if (device.lastSeenAt === null) return []
  const lastSeen = Date.parse(device.lastSeenAt)
  if (now.getTime() - lastSeen < SILENT_AFTER_MS) return []
  const hour = new Date(Math.floor(lastSeen / 3_600_000) * 3_600_000).toISOString()
  return [{ kind: 'silent_tv', dedupeKey: hour, occurredAt: device.lastSeenAt, value: null, app: null }]
}

/** Which of the owner's kinds are switched on. */
export function enabledKind(settings: AlertSettings, kind: AlertKind): boolean {
  switch (kind) {
    case 'goal':
      return settings.goalReached
    case 'bedtime':
      return settings.bedtimeScreenOn
    case 'wrong_pin':
      return settings.wrongPin
    case 'silent_tv':
      return settings.silentTv
  }
}
