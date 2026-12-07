import { SCHEMA_VERSION } from 'streamtrack-tv'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { POST as settingsRoute } from '../src/app/api/v1/capture/settings/route'
import { GET as listRoute } from '../src/app/api/v1/capture/route'
import { captureEnabled } from '../src/lib/env'
import { CAPTURE_RATE_LIMITS, SIGNED_URL_SECONDS } from '../src/lib/capture/limits'
import {
  handleCaptureDelete,
  handleCaptureList,
  handleCaptureRequest,
  handleCaptureStatus,
  type CaptureOwnerDeps,
} from '../src/lib/capture/owner'
import { MemoryCaptureStore, MemoryImages, MemoryOwnerCaptures } from './helpers/capture'
import { MemoryLimiter, jsonRequest } from './helpers/memory'

const NOW = new Date('2026-12-07T20:00:00Z')
const OWNER = '00000000-0000-4000-8000-0000000000aa'
const OTHER = '00000000-0000-4000-8000-0000000000bb'
const DEVICE = '00000000-0000-4000-8000-0000000000d1'

function setup(userId: string | null = OWNER) {
  const store = new MemoryCaptureStore(() => NOW)
  store.addDevice(DEVICE, OWNER, true)
  const images = new MemoryImages()
  const limiter = new MemoryLimiter()
  const deps: CaptureOwnerDeps = {
    userId,
    store,
    captures: new MemoryOwnerCaptures(store, userId ?? OTHER),
    images,
    limiter,
    now: () => NOW,
  }
  return { deps, store, images, limiter }
}
const body = (deviceId: string) => jsonRequest('https://x/api/v1/capture/request', { deviceId })
const snapshot = {
  capturedAt: NOW.toISOString(),
  foreground: null,
  sessionMs: 0,
  appTodayMs: 0,
  screenOnTodayMs: 0,
  keyPressesToday: 0,
  goal: { state: 'none' as const },
}

async function stored(ctx: ReturnType<typeof setup>, withImage: boolean) {
  const opened = await ctx.store.open(DEVICE, OWNER)
  const requestId = opened.status === 'ok' ? opened.id : ''
  await ctx.store.claim(DEVICE)
  const captureId = `00000000-0000-4000-8000-00000000c0${withImage ? '01' : '02'}`
  const path = withImage ? `${OWNER}/${DEVICE}/${captureId}.jpg` : null
  if (path) await ctx.images.put(path, new Uint8Array([1]))
  await ctx.store.store({
    captureId,
    requestId,
    deviceId: DEVICE,
    capturedAt: snapshot.capturedAt,
    snapshot,
    imagePath: path,
    withheld: withImage ? null : 'protected_content',
  })
  return { captureId, path }
}

describe('owner capture requests', () => {
  it('opens a request for the owner and shows the same one on a second press', async () => {
    const ctx = setup()
    const first = (await (await handleCaptureRequest(body(DEVICE), ctx.deps)).json()) as { id: string; status: string }
    const second = (await (await handleCaptureRequest(body(DEVICE), ctx.deps)).json()) as { id: string }
    expect(first.status).toBe('waiting')
    expect(second.id).toBe(first.id)
    expect(ctx.store.requests).toHaveLength(1)
  })

  it('answers not found to a visitor, a share link and another account', async () => {
    for (const userId of [null, OTHER]) {
      const ctx = setup(userId)
      const response = await handleCaptureRequest(body(DEVICE), ctx.deps)
      expect(response.status).toBe(404)
      expect(ctx.store.requests).toHaveLength(0)
    }
  })

  it('refuses while the TV has not turned capture on', async () => {
    const ctx = setup()
    ctx.store.enabled.set(DEVICE, false)
    const response = await handleCaptureRequest(body(DEVICE), ctx.deps)
    expect(response.status).toBe(409)
    expect(ctx.store.requests).toHaveLength(0)
  })

  it('validates the body and limits requests per device', async () => {
    const ctx = setup()
    expect((await handleCaptureRequest(body('not-a-uuid'), ctx.deps)).status).toBe(400)
    for (let n = 0; n < CAPTURE_RATE_LIMITS.request.limit; n += 1) await handleCaptureRequest(body(DEVICE), ctx.deps)
    expect((await handleCaptureRequest(body(DEVICE), ctx.deps)).status).toBe(429)
  })

  it('reports where a request stands, only to its owner', async () => {
    const ctx = setup()
    const opened = (await (await handleCaptureRequest(body(DEVICE), ctx.deps)).json()) as { id: string }
    const waiting = (await (await handleCaptureStatus(opened.id, ctx.deps)).json()) as { status: string }
    expect(waiting.status).toBe('waiting')
    ctx.store.requests[0]!.expiresAt = +NOW - 1
    expect(await (await handleCaptureStatus(opened.id, ctx.deps)).json()).toMatchObject({ status: 'expired' })
    expect((await handleCaptureStatus(opened.id, setup(OTHER).deps)).status).toBe(404)
    expect((await handleCaptureStatus('nope', ctx.deps)).status).toBe(404)
    expect((await handleCaptureStatus(opened.id, setup(null).deps)).status).toBe(404)
  })
})

describe('owner capture list and delete', () => {
  it('lists captures with a 60 second image link and without shared caching', async () => {
    const ctx = setup()
    const { path } = await stored(ctx, true)
    await ctx.store.open(DEVICE, OWNER)
    await ctx.store.claim(DEVICE)
    const response = await handleCaptureList(DEVICE, ctx.deps)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const { captures } = (await response.json()) as { captures: { imageUrl: string | null }[] }
    expect(captures).toHaveLength(1)
    expect(captures[0]?.imageUrl).toBe(`https://storage.test/${path}?exp=${SIGNED_URL_SECONDS}`)
    expect(ctx.images.signed).toEqual([{ path, seconds: 60 }])
  })

  it('gives no link for a withheld image or an object that is gone', async () => {
    const ctx = setup()
    await stored(ctx, false)
    const { captures } = (await (await handleCaptureList(DEVICE, ctx.deps)).json()) as {
      captures: { imageUrl: string | null; withheld: string | null }[]
    }
    expect(captures[0]).toMatchObject({ imageUrl: null, withheld: 'protected_content' })
  })

  it('hides captures from other accounts and visitors', async () => {
    const ctx = setup()
    await stored(ctx, true)
    expect(await (await handleCaptureList(DEVICE, setup(OTHER).deps)).json()).toEqual({ captures: [] })
    expect((await handleCaptureList(DEVICE, { ...ctx.deps, userId: null })).status).toBe(404)
    expect((await handleCaptureList(null, ctx.deps)).status).toBe(404)
    expect((await handleCaptureList('nope', ctx.deps)).status).toBe(404)
  })

  it('deletes a capture and its image, and answers not found afterwards', async () => {
    const ctx = setup()
    const { captureId, path } = await stored(ctx, true)
    expect(
      (await handleCaptureDelete(captureId, { ...ctx.deps, captures: new MemoryOwnerCaptures(ctx.store, OTHER) }))
        .status,
    ).toBe(404)
    expect(ctx.images.objects.has(path ?? '')).toBe(true)
    expect((await handleCaptureDelete(captureId, ctx.deps)).status).toBe(200)
    expect(ctx.images.objects.has(path ?? '')).toBe(false)
    expect((await handleCaptureDelete(captureId, ctx.deps)).status).toBe(404)
    expect((await handleCaptureDelete(captureId, { ...ctx.deps, userId: null })).status).toBe(404)
  })
})

describe('the CAPTURE_ENABLED flag', () => {
  const saved = process.env.CAPTURE_ENABLED
  beforeEach(() => {
    delete process.env.CAPTURE_ENABLED
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.CAPTURE_ENABLED
    else process.env.CAPTURE_ENABLED = saved
  })

  it('is on unless the deployment turns it off', () => {
    expect(captureEnabled({})).toBe(true)
    expect(captureEnabled({ CAPTURE_ENABLED: 'true' })).toBe(true)
    expect(captureEnabled({ CAPTURE_ENABLED: 'false' })).toBe(false)
    expect(captureEnabled({ CAPTURE_ENABLED: '0' })).toBe(false)
    expect(captureEnabled({ CAPTURE_ENABLED: ' FALSE ' })).toBe(false)
  })

  it('makes the device and owner routes answer not found while it is off', async () => {
    process.env.CAPTURE_ENABLED = 'false'
    const device = await settingsRoute(
      jsonRequest('https://x/api/v1/capture/settings', { schemaVersion: SCHEMA_VERSION, enabled: true }),
    )
    expect(device.status).toBe(404)
    const owner = await listRoute(new Request(`https://x/api/v1/capture?device=${DEVICE}`))
    expect(owner.status).toBe(404)
  })
})
