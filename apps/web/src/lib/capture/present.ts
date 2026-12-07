/** The TV's own clock is shown only when it agrees with the server's within this long. */
export const CLOCK_TOLERANCE_MS = 5 * 60_000
/** A capture older than this gets its age next to the time. */
export const SHOW_AGE_AFTER_MS = 3 * 60_000

/** The time to show: the TV's `capturedAt` when it is plausible, else the server's `takenAt`. */
export function shownTime(takenAt: string, capturedAt: string): string {
  const skew = Math.abs(Date.parse(takenAt) - Date.parse(capturedAt))
  return skew <= CLOCK_TOLERANCE_MS ? capturedAt : takenAt
}

export function isOlderThanAFewMinutes(shown: string, now: Date): boolean {
  return now.getTime() - Date.parse(shown) > SHOW_AGE_AFTER_MS
}
