import { createHmac } from 'node:crypto'
import { lookup } from 'node:dns/promises'

export const WEBHOOK_TIMEOUT_MS = 5_000
export const WEBHOOK_MAX_BYTES = 4_096
export const SIGNATURE_HEADER = 'X-StreamTrack-Signature'

/** Resolves a host to its addresses. Injected so tests never touch the network. */
export type Resolve = (hostname: string) => Promise<string[]>

export const systemResolve: Resolve = async (hostname) =>
  (await lookup(hostname, { all: true, order: 'verbatim' })).map((entry) => entry.address)

/** Loopback, private, link-local, shared, unspecified and multicast addresses; a webhook must not point at them. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, '')
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip)
  if (mapped?.[1]) return isPrivateAddress(mapped[1])
  if (ip.includes(':')) {
    if (ip === '::' || ip === '::1') return true
    if (/^f[cd]/.test(ip)) return true
    if (/^fe[89ab]/.test(ip)) return true
    if (ip.startsWith('ff')) return true
    return false
  }
  const parts = ip.split('.').map(Number)
  const [a, b] = parts
  if (parts.length !== 4 || a === undefined || b === undefined || parts.some((p) => !Number.isInteger(p) || p > 255)) {
    return true
  }
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  )
}

export type EndpointCheck = { ok: true } | { ok: false; reason: string }

/**
 * Checks a webhook address on save and before every send: https only, a host that resolves, and no address that
 * is private. Every address the name resolves to is checked, not only the first.
 */
export async function checkEndpoint(url: string, resolve: Resolve): Promise<EndpointCheck> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, reason: 'The address is not a valid URL' }
  }
  if (parsed.protocol !== 'https:') return { ok: false, reason: 'The address must use https' }
  if (parsed.username || parsed.password) return { ok: false, reason: 'The address must not contain credentials' }
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  if (host === '' || host === 'localhost' || host.endsWith('.localhost')) {
    return { ok: false, reason: 'The address must not point at this machine' }
  }
  let addresses: string[]
  try {
    addresses = host.includes(':') || /^\d+(\.\d+){3}$/.test(host) ? [host] : await resolve(host)
  } catch {
    return { ok: false, reason: 'The host name does not resolve' }
  }
  if (addresses.length === 0) return { ok: false, reason: 'The host name does not resolve' }
  if (addresses.some(isPrivateAddress)) return { ok: false, reason: 'The address points at a private network' }
  return { ok: true }
}

/** `t=<unix seconds>,v1=<hex hmac-sha256(secret, t + "." + body)>`. The timestamp stops a captured request being replayed. */
export function signPayload(secret: string, body: string, unixSeconds: number): string {
  const signature = createHmac('sha256', secret).update(`${unixSeconds}.${body}`).digest('hex')
  return `t=${unixSeconds},v1=${signature}`
}

export type WebhookResult = { ok: true } | { ok: false; reason: string }

export interface WebhookEndpoint {
  url: string
  secret: string
}

/** Posts one signed alert. Redirects are not followed, the body is small, and the call gives up after 5 seconds. */
export async function postWebhook(
  endpoint: WebhookEndpoint,
  body: string,
  deps: { now: Date; resolve: Resolve; fetchImpl?: typeof fetch },
): Promise<WebhookResult> {
  if (Buffer.byteLength(body, 'utf8') > WEBHOOK_MAX_BYTES) return { ok: false, reason: 'The alert is too large' }
  const check = await checkEndpoint(endpoint.url, deps.resolve)
  if (!check.ok) return check
  const fetchImpl = deps.fetchImpl ?? fetch
  try {
    const response = await fetchImpl(endpoint.url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        [SIGNATURE_HEADER]: signPayload(endpoint.secret, body, Math.floor(deps.now.getTime() / 1000)),
      },
      body,
    })
    if (response.status >= 200 && response.status < 300) return { ok: true }
    return { ok: false, reason: `The endpoint answered ${response.status}` }
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    return { ok: false, reason: timedOut ? 'The endpoint did not answer in time' : 'The endpoint could not be reached' }
  }
}
