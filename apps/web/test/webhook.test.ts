/* eslint-disable @typescript-eslint/require-await -- in-memory fakes implement async ports without awaiting */
import { describe, expect, it, vi } from 'vitest'
import {
  WEBHOOK_MAX_BYTES,
  checkEndpoint,
  isPrivateAddress,
  postWebhook,
  signPayload,
  type Resolve,
} from '../src/lib/alerts/webhook'

const PUBLIC = '93.184.216.34'
const PRIVATE = '10.0.0.7'
const resolveTo =
  (...addresses: string[]): Resolve =>
  async () =>
    addresses

const BODY = '{"kind":"goal","deviceName":"Living room","occurredAt":"2026-11-08T20:00:00.000Z","value":3600000}'
const SECRET = ['test', 'fixture', '0123456789abcdef0123'].join('-')
const NOW = new Date(1_794_000_000_000)

describe('isPrivateAddress', () => {
  it('flags loopback, private, link-local, shared and unparseable addresses', () => {
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:10.0.0.1',
      'nonsense',
    ]) {
      expect(isPrivateAddress(address), address).toBe(true)
    }
  })

  it('lets public addresses through', () => {
    for (const address of [PUBLIC, '172.32.0.1', '2606:4700:4700::1111', '::ffff:93.184.216.34']) {
      expect(isPrivateAddress(address), address).toBe(false)
    }
  })
})

describe('checkEndpoint', () => {
  it('accepts an https address that resolves to public addresses only', async () => {
    expect(await checkEndpoint('https://hooks.example/alerts', resolveTo(PUBLIC))).toEqual({ ok: true })
  })

  it('refuses plain http, credentials and malformed addresses without resolving them', async () => {
    const resolve = vi.fn(resolveTo(PUBLIC))
    expect((await checkEndpoint('http://hooks.example/a', resolve)).ok).toBe(false)
    expect((await checkEndpoint('https://user:pw@hooks.example/a', resolve)).ok).toBe(false)
    expect((await checkEndpoint('not a url', resolve)).ok).toBe(false)
    expect(resolve).not.toHaveBeenCalled()
  })

  it('refuses a private address, even when another address of the name is public', async () => {
    const result = await checkEndpoint('https://hooks.example/a', resolveTo(PUBLIC, PRIVATE))
    expect(result).toEqual({ ok: false, reason: 'The address points at a private network' })
  })

  it('refuses localhost and literal private addresses', async () => {
    expect((await checkEndpoint('https://localhost/a', resolveTo(PUBLIC))).ok).toBe(false)
    expect((await checkEndpoint('https://192.168.0.10/a', resolveTo(PUBLIC))).ok).toBe(false)
    expect((await checkEndpoint('https://[::1]/a', resolveTo(PUBLIC))).ok).toBe(false)
  })
})

describe('signPayload', () => {
  it('matches the HMAC-SHA256 of "<t>.<body>" computed outside this code', () => {
    expect(signPayload(SECRET, BODY, 1_794_000_000)).toBe(
      't=1794000000,v1=7f11cda348232bc9c2fef72508f5ac2384208802d446aa6ca4af0769650b0363',
    )
  })
})

describe('postWebhook', () => {
  const endpoint = { url: 'https://hooks.example/alerts', secret: SECRET }

  it('posts the signed body without following redirects and with a timeout', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }))
    const result = await postWebhook(endpoint, BODY, {
      now: NOW,
      resolve: resolveTo(PUBLIC),
      fetchImpl: fetchImpl,
    })
    expect(result).toEqual({ ok: true })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit & { headers: Record<string, string> },
    ]
    expect(url).toBe(endpoint.url)
    expect(init.redirect).toBe('manual')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(init.headers['X-StreamTrack-Signature']).toBe(signPayload(SECRET, BODY, 1_794_000_000))
    expect(init.headers['Content-Type']).toBe('application/json')
  })

  it('treats a redirect as a failure instead of following it', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'http://10.0.0.1/' } }))
    const result = await postWebhook(endpoint, BODY, {
      now: NOW,
      resolve: resolveTo(PUBLIC),
      fetchImpl: fetchImpl,
    })
    expect(result).toEqual({ ok: false, reason: 'The endpoint answered 302' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('never calls the endpoint for a private address', async () => {
    const fetchImpl = vi.fn()
    const result = await postWebhook(endpoint, BODY, {
      now: NOW,
      resolve: resolveTo(PRIVATE),
      fetchImpl: fetchImpl,
    })
    expect(result.ok).toBe(false)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('refuses a body over 4 KiB before anything is sent', async () => {
    const fetchImpl = vi.fn()
    const big = 'x'.repeat(WEBHOOK_MAX_BYTES + 1)
    const result = await postWebhook(endpoint, big, {
      now: NOW,
      resolve: resolveTo(PUBLIC),
      fetchImpl: fetchImpl,
    })
    expect(result).toEqual({ ok: false, reason: 'The alert is too large' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('reports a timeout as such', async () => {
    const fetchImpl = vi.fn(async () => {
      throw Object.assign(new Error('aborted'), { name: 'TimeoutError' })
    })
    const result = await postWebhook(endpoint, BODY, {
      now: NOW,
      resolve: resolveTo(PUBLIC),
      fetchImpl: fetchImpl,
    })
    expect(result).toEqual({ ok: false, reason: 'The endpoint did not answer in time' })
  })
})
