import type { CaptureWithLink } from '@/lib/capture/owner'
import { isOlderThanAFewMinutes, shownTime } from '@/lib/capture/present'
import { DeleteCapture } from '../client/DeleteCapture'
import { formatDuration, formatNumber, formatRelative } from '@/lib/i18n/format'
import type { MessageKey, Translate } from '@/lib/i18n/translate'

interface CaptureCardProps {
  capture: CaptureWithLink
  t: Translate
  locale: string
  timeZone: string
  now: Date
}

const REASONS = {
  protected_content: 'capture.reasons.protected_content',
  not_captured_here: 'capture.reasons.not_captured_here',
  screen_off: 'capture.reasons.screen_off',
  android_version: 'capture.reasons.android_version',
  excluded_app: 'capture.reasons.excluded_app',
  no_capability: 'capture.reasons.no_capability',
} as const satisfies Record<string, MessageKey>

const GOALS = {
  none: 'capture.goals.none',
  under: 'capture.goals.under',
  near: 'capture.goals.near',
  reached: 'capture.goals.reached',
} as const satisfies Record<string, MessageKey>

/** One capture: the image (or why there is none), the app and the day's figures, and Delete. */
export function CaptureCard({ capture, t, locale, timeZone, now }: CaptureCardProps) {
  const { snapshot } = capture
  const shown = shownTime(capture.takenAt, capture.capturedAt)
  const clock = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium', timeZone }).format(
    new Date(shown),
  )
  const app =
    snapshot.foreground === null
      ? null
      : snapshot.foreground.excluded
        ? t('capture.excludedApp')
        : snapshot.foreground.name
  const reason = capture.withheld === null ? null : t(REASONS[capture.withheld])
  const alt = app === null ? t('capture.imageAltNoApp', { time: clock }) : t('capture.imageAlt', { app, time: clock })

  return (
    <li className="card flex flex-col gap-4" data-testid="capture">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-body-lg">
          <time dateTime={shown}>{clock}</time>
        </h3>
        {isOlderThanAFewMinutes(shown, now) && (
          <span className="text-small text-muted" data-testid="capture-age">
            {formatRelative(shown, now, locale)}
          </span>
        )}
      </div>

      {/* The image is a 60 second signed link, not an asset Next.js can optimize. */}
      {capture.imageUrl !== null ? (
        <img src={capture.imageUrl} alt={alt} className="w-full rounded-card border border-line" />
      ) : (
        <p className="rounded-card border border-line p-4 text-muted" data-testid="capture-no-image">
          {t('capture.noImage', { reason: reason ?? t('capture.reasons.not_captured_here') })}
        </p>
      )}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-small sm:grid-cols-3">
        <div>
          <dt>{t('capture.foreground')}</dt>
          <dd className="text-ink">{app ?? t('capture.noApp')}</dd>
        </div>
        <div>
          <dt>{t('capture.session')}</dt>
          <dd className="text-ink">{formatDuration(snapshot.sessionMs, t)}</dd>
        </div>
        <div>
          <dt>{t('capture.appToday')}</dt>
          <dd className="text-ink">{formatDuration(snapshot.appTodayMs, t)}</dd>
        </div>
        <div>
          <dt>{t('capture.screenToday')}</dt>
          <dd className="text-ink">{formatDuration(snapshot.screenOnTodayMs, t)}</dd>
        </div>
        <div>
          <dt>{t('capture.keys')}</dt>
          <dd className="text-ink">{formatNumber(snapshot.keyPressesToday, locale)}</dd>
        </div>
        <div>
          <dt>{t('capture.goal')}</dt>
          <dd className="text-ink">{t(GOALS[snapshot.goal.state])}</dd>
        </div>
      </dl>

      <DeleteCapture
        captureId={capture.id}
        labels={{ delete: t('capture.delete'), deleting: t('capture.deleting'), failed: t('capture.deleteFailed') }}
      />
    </li>
  )
}
