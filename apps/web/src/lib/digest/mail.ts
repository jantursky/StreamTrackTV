import type { MailConfig } from '../env'

const RESEND_ENDPOINT = 'https://api.resend.com/emails'

/** What any mail of the app says: the digest, an owner alert, and so on. */
export interface MailMessage {
  subject: string
  text: string
  html: string
}

/** Sends one email through the Resend HTTP API with plain fetch; throws on a non-2xx answer. */
export async function sendMail(
  config: MailConfig,
  to: string,
  message: MailMessage,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const response = await fetchImpl(RESEND_ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: config.from,
      to: [to],
      subject: message.subject,
      text: message.text,
      html: message.html,
    }),
  })
  if (!response.ok) throw new Error(`Mail provider answered ${response.status}`)
}
