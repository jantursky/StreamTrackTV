import type { MailMessage } from '../digest/mail'
import type { AlertKind } from './kinds'

/** What an alert says. `app` is only present when the owner allowed app names. */
export interface AlertPayload {
  kind: AlertKind
  deviceName: string
  occurredAt: string
  value: number | null
  app: string | null
}

/** The one line an alert says, e.g. "Three wrong PINs on Living room". No app name unless it was allowed. */
export function alertText(payload: AlertPayload): string {
  const device = payload.deviceName
  switch (payload.kind) {
    case 'goal':
      return payload.app ? `A limit was reached on ${device} for ${payload.app}` : `A limit was reached on ${device}`
    case 'bedtime':
      return `${device} was on after bedtime`
    case 'wrong_pin':
      return `Three wrong PINs on ${device}`
    case 'silent_tv':
      return `${device} has not synced for 2 days`
  }
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Email for an alert: the line as subject, and the same line as plain and HTML body. */
export function alertMessage(payload: AlertPayload): MailMessage {
  const text = alertText(payload)
  return { subject: `StreamTrack TV: ${text}`, text, html: `<p>${escapeHtml(text)}</p>` }
}

/** The JSON a webhook receives. Same fields as the email; `app` only when allowed. */
export function webhookBody(payload: AlertPayload): string {
  const body: Record<string, unknown> = {
    kind: payload.kind,
    deviceName: payload.deviceName,
    occurredAt: payload.occurredAt,
    value: payload.value,
  }
  if (payload.app !== null) body.app = payload.app
  return JSON.stringify(body)
}
