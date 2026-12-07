import { SCHEMA_VERSION, LIMITS } from 'streamtrack-tv'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  handleCapturePoll,
  handleCaptureSettings,
  handleCaptureUpload,
  type CaptureDeviceDeps,
} from '../src/lib/capture/device'
import { CAPTURE_RATE_LIMITS } from '../src/lib/capture/limits'
import { sha256 } from '../src/lib/security/tokens'
import { MemoryCaptureStore, MemoryImages } from './helpers/capture'
import { MemoryIngestStore, MemoryLimiter, jsonRequest } from './helpers/memory'

const NOW = new Date('2026-12-07T20:00:00Z')
const USER = '00000000-0000-4000-8000-0000000000aa'
const DEVICE = '00000000-0000-4000-8000-0000000000d1'
const TOKEN = 'device-token-'.padEnd(40, 'x')
const auth = { authorization: `Bearer ${TOKEN}` }
const URL_BASE = 'https://x/api/v1/capture'

const snapshot = {
  capturedAt: NOW.toISOString(),
  foreground: { excluded: false, name: 'Netflix', packageName: 'com.netflix.ninja' },
  sessionMs: 600_000,
  appTodayMs: 1_200_000,
  screenOnTodayMs: 3_600_000,
  keyPressesToday: 50,
  goal: { state: 'none' },
}
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])

function setup() {
  const devices = new MemoryIngestStore()
  devices.devices.push({ id: DEVICE, userId: USER, tokenHash: sha256(TOKEN) })
  const store = new MemoryCaptureStore(() => NOW)
  store.addDevice(DEVICE, USER, true)
  const images = new MemoryImages()
  const limiter = new MemoryLimiter()
  let n = 0
  const deps: CaptureDeviceDeps = {
    store,
    images,
    devices,
    limiter,
    now: () => NOW,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}c`.slice(0, 36),
  }
  return { deps, store, images, limiter }
}

const upload = (metadata: unknown, image?: Uint8Array | string, headers: Record<string, string> = auth) => {
  const form = new FormData()
  form.set('metadata', typeof metadata === 'string' ? metadata : JSON.stringify(metadata))
  if (image !== undefined) form.set('image', new Blob([image as BlobPart], { type: 'image/jpeg' }), 'c.jpg')
  return new Request(`${URL_BASE}/upload`, { method: 'POST', headers, body: form })
}
const captured = (requestId: string, extra: object = {}) => ({
  schemaVersion: SCHEMA_VERSION,
  requestId,
  outcome: 'captured',
  snapshot,
  hasImage: true,
  ...extra,
})

describe('POST /api/v1/capture/settings', () => {
  let ctx: ReturnType<typeof setup>
  beforeEach(() => {
    ctx = setup()
  })

  it('needs a device token', async () => {
    const body = { schemaVersion: SCHEMA_VERSION, enabled: true }
    expect((await handleCaptureSettings(jsonRequest(`${URL_BASE}/settings`, body), ctx.deps)).status).toBe(401)
    const wrong = { authorization: 'Bearer nope'.padEnd(40, 'y') }
    expect((await handleCaptureSettings(jsonRequest(`${URL_BASE}/settings`, body, wrong), ctx.deps)).status).toBe(401)
  })

  it('turns capture off and cancels the request that was waiting', async () => {
    const opened = await ctx.store.open(DEVICE, USER)
    const body = { schemaVersion: SCHEMA_VERSION, enabled: false }
    const response = await handleCaptureSettings(jsonRequest(`${URL_BASE}/settings`, body, auth), ctx.deps)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ enabled: false })
    expect(ctx.store.enabled.get(DEVICE)).toBe(false)
    const id = opened.status === 'ok' ? opened.id : ''
    expect((await ctx.store.status(id, USER))?.status).toBe('cancelled')
  })

  it('rejects an unknown field and a wrong type', async () => {
    const bad = { schemaVersion: SCHEMA_VERSION, enabled: 'yes' }
    expect((await handleCaptureSettings(jsonRequest(`${URL_BASE}/settings`, bad, auth), ctx.deps)).status).toBe(400)
    const extra = { schemaVersion: SCHEMA_VERSION, enabled: true, note: 'x' }
    expect((await handleCaptureSettings(jsonRequest(`${URL_BASE}/settings`, extra, auth), ctx.deps)).status).toBe(400)
  })

  it('is rate limited per device', async () => {
    const body = { schemaVersion: SCHEMA_VERSION, enabled: true }
    for (let n = 0; n < CAPTURE_RATE_LIMITS.settings.limit; n += 1) {
      await handleCaptureSettings(jsonRequest(`${URL_BASE}/settings`, body, auth), ctx.deps)
    }
    const response = await handleCaptureSettings(jsonRequest(`${URL_BASE}/settings`, body, auth), ctx.deps)
    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).not.toBeNull()
  })
})

describe('POST /api/v1/capture/poll', () => {
  const poll = (ctx: ReturnType<typeof setup>) =>
    handleCapturePoll(jsonRequest(`${URL_BASE}/poll`, { schemaVersion: SCHEMA_VERSION }, auth), ctx.deps)

  it('answers none when nothing waits, and hands a request to the TV once', async () => {
    const ctx = setup()
    expect(await (await poll(ctx)).json()).toEqual({ status: 'none' })
    const opened = await ctx.store.open(DEVICE, USER)
    const first = (await (await poll(ctx)).json()) as { status: string; requestId: string }
    expect(first.status).toBe('request')
    expect(first.requestId).toBe(opened.status === 'ok' ? opened.id : '')
    expect(await (await poll(ctx)).json()).toEqual({ status: 'none' })
  })

  it('does not hand out an expired request, and none while capture is off', async () => {
    const ctx = setup()
    await ctx.store.open(DEVICE, USER)
    ctx.store.requests[0]!.expiresAt = +NOW - 1
    expect(await (await poll(ctx)).json()).toEqual({ status: 'none' })
    expect(ctx.store.requests[0]?.status).toBe('expired')
    await ctx.store.open(DEVICE, USER)
    await ctx.store.setEnabled(DEVICE, false)
    expect(await (await poll(ctx)).json()).toEqual({ status: 'none' })
  })

  it('is rate limited per device', async () => {
    const ctx = setup()
    for (let n = 0; n < CAPTURE_RATE_LIMITS.poll.limit; n += 1) await poll(ctx)
    expect((await poll(ctx)).status).toBe(429)
  })
})

describe('POST /api/v1/capture/upload', () => {
  async function claimed(ctx: ReturnType<typeof setup>) {
    const opened = await ctx.store.open(DEVICE, USER)
    await ctx.store.claim(DEVICE)
    return opened.status === 'ok' ? opened.id : ''
  }

  it('stores the snapshot and the image of a claimed request', async () => {
    const ctx = setup()
    const id = await claimed(ctx)
    const response = await handleCaptureUpload(upload(captured(id), JPEG), ctx.deps)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ stored: true })
    expect(ctx.store.captures).toHaveLength(1)
    const stored = ctx.store.captures[0]!
    expect(stored.imagePath).toBe(`${USER}/${DEVICE}/${stored.captureId}.jpg`)
    expect(ctx.images.objects.has(stored.imagePath ?? '')).toBe(true)
    expect((await ctx.store.status(id, USER))?.status).toBe('done')
  })

  it('stores a snapshot without an image when the TV gives a reason', async () => {
    const ctx = setup()
    const id = await claimed(ctx)
    const meta = captured(id, { hasImage: false, withheld: 'protected_content' })
    expect((await handleCaptureUpload(upload(meta), ctx.deps)).status).toBe(200)
    expect(ctx.store.captures[0]).toMatchObject({ imagePath: null, withheld: 'protected_content' })
    expect(ctx.images.objects.size).toBe(0)
  })

  it('records a refusal and stores nothing', async () => {
    const ctx = setup()
    const id = await claimed(ctx)
    const meta = { schemaVersion: SCHEMA_VERSION, requestId: id, outcome: 'refused', reason: 'screen_off' }
    const response = await handleCaptureUpload(upload(meta), ctx.deps)
    expect(await response.json()).toEqual({ stored: false })
    expect(ctx.store.captures).toHaveLength(0)
    expect(await ctx.store.status(id, USER)).toMatchObject({ status: 'refused', reason: 'screen_off' })
  })

  it('answers 413 for an image over 400 KiB and stores nothing', async () => {
    const ctx = setup()
    const id = await claimed(ctx)
    const big = new Uint8Array(LIMITS.maxCaptureImageBytes + 1)
    big.set(JPEG)
    const response = await handleCaptureUpload(upload(captured(id), big), ctx.deps)
    expect(response.status).toBe(413)
    expect(ctx.store.captures).toHaveLength(0)
    expect(ctx.images.objects.size).toBe(0)
  })

  it('answers 413 early when the declared length is over the limit', async () => {
    const ctx = setup()
    const id = await claimed(ctx)
    const request = upload(captured(id), JPEG, { ...auth, 'content-length': '999999' })
    expect((await handleCaptureUpload(request, ctx.deps)).status).toBe(413)
  })

  it('refuses anything that is not a JPEG', async () => {
    const ctx = setup()
    const id = await claimed(ctx)
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
    const response = await handleCaptureUpload(upload(captured(id), png), ctx.deps)
    expect(response.status).toBe(415)
    expect(ctx.store.captures).toHaveLength(0)
    expect(ctx.images.objects.size).toBe(0)
  })

  it('rejects unknown snapshot fields, a mismatched hasImage and a non-multipart body', async () => {
    const ctx = setup()
    const id = await claimed(ctx)
    const extra = captured(id, { snapshot: { ...snapshot, screenText: 'secret' } })
    expect((await handleCaptureUpload(upload(extra, JPEG), ctx.deps)).status).toBe(400)
    expect(
      (await handleCaptureUpload(upload(captured(id, { hasImage: false, withheld: 'screen_off' }), JPEG), ctx.deps))
        .status,
    ).toBe(400)
    expect((await handleCaptureUpload(upload(captured(id)), ctx.deps)).status).toBe(400)
    expect((await handleCaptureUpload(upload('not json', JPEG), ctx.deps)).status).toBe(400)
    const json = jsonRequest(`${URL_BASE}/upload`, {}, auth)
    expect((await handleCaptureUpload(json, ctx.deps)).status).toBe(400)
    expect(ctx.store.captures).toHaveLength(0)
  })

  it('refuses an upload for a request that is not open, and removes the stored image', async () => {
    const ctx = setup()
    const id = await claimed(ctx)
    ctx.store.requests[0]!.expiresAt = +NOW - 1
    const response = await handleCaptureUpload(upload(captured(id), JPEG), ctx.deps)
    expect(response.status).toBe(404)
    expect(ctx.images.objects.size).toBe(0)
    const stranger = captured('00000000-0000-4000-8000-0000000000ff')
    expect((await handleCaptureUpload(upload(stranger, JPEG), ctx.deps)).status).toBe(404)
  })

  it('removes the stored image when the database refuses the capture', async () => {
    const ctx = setup()
    const id = await claimed(ctx)
    ctx.store.store = () => Promise.reject(new Error('db down'))
    await expect(handleCaptureUpload(upload(captured(id), JPEG), ctx.deps)).rejects.toThrow('db down')
    expect(ctx.images.objects.size).toBe(0)
  })

  it('needs the device token and is rate limited', async () => {
    const ctx = setup()
    const id = await claimed(ctx)
    expect((await handleCaptureUpload(upload(captured(id), JPEG, {}), ctx.deps)).status).toBe(401)
    for (let n = 0; n < CAPTURE_RATE_LIMITS.upload.limit; n += 1)
      await handleCaptureUpload(upload('x', undefined), ctx.deps)
    expect((await handleCaptureUpload(upload(captured(id), JPEG), ctx.deps)).status).toBe(429)
  })
})
