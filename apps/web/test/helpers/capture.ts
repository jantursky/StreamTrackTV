import type { CaptureRefusedReason } from 'streamtrack-tv'
import type {
  CaptureImages,
  CaptureRow,
  CaptureStore,
  NewCapture,
  OpenResult,
  OwnerCaptures,
  RequestStatus,
} from '../../src/lib/capture/ports'

interface MemoryRequest {
  id: string
  deviceId: string
  userId: string
  status: RequestStatus['status']
  reason: string | null
  expiresAt: number
  captureId: string | null
}

/** The rules of the capture SQL functions, in memory: one open request per device, expiry, claim once. */
export class MemoryCaptureStore implements CaptureStore {
  readonly enabled = new Map<string, boolean>()
  readonly owners = new Map<string, string>()
  readonly requests: MemoryRequest[] = []
  readonly captures: (NewCapture & { userId: string })[] = []
  private counter = 0
  constructor(private readonly now: () => Date) {}

  addDevice(deviceId: string, userId: string, enabled = false) {
    this.owners.set(deviceId, userId)
    this.enabled.set(deviceId, enabled)
  }

  private expire(deviceId: string) {
    for (const r of this.requests) {
      if (r.deviceId === deviceId && (r.status === 'pending' || r.status === 'claimed') && r.expiresAt <= +this.now()) {
        r.status = 'expired'
      }
    }
  }

  private find(id: string) {
    return this.requests.find((r) => r.id === id)
  }

  setEnabled(deviceId: string, enabled: boolean): Promise<boolean> {
    if (!this.owners.has(deviceId)) return Promise.resolve(false)
    this.enabled.set(deviceId, enabled)
    if (!enabled) {
      for (const r of this.requests) {
        if (r.deviceId === deviceId && (r.status === 'pending' || r.status === 'claimed')) r.status = 'cancelled'
      }
    }
    return Promise.resolve(true)
  }

  open(deviceId: string, userId: string): Promise<OpenResult> {
    if (this.owners.get(deviceId) !== userId) return Promise.resolve({ status: 'not_found' })
    if (this.enabled.get(deviceId) !== true) return Promise.resolve({ status: 'disabled' })
    this.expire(deviceId)
    const open = this.requests.find(
      (r) => r.deviceId === deviceId && (r.status === 'pending' || r.status === 'claimed'),
    )
    if (open) return Promise.resolve({ status: 'ok', id: open.id })
    const id = `00000000-0000-4000-8000-${String(++this.counter).padStart(12, '0')}`
    this.requests.push({
      id,
      deviceId,
      userId,
      status: 'pending',
      reason: null,
      expiresAt: +this.now() + 60_000,
      captureId: null,
    })
    return Promise.resolve({ status: 'ok', id })
  }

  status(requestId: string, userId: string): Promise<RequestStatus | null> {
    const r = this.find(requestId)
    if (r?.userId !== userId) return Promise.resolve(null)
    this.expire(r.deviceId)
    return Promise.resolve({ id: r.id, status: r.status, reason: r.reason, captureId: r.captureId })
  }

  claim(deviceId: string): Promise<{ id: string; expiresAt: string } | null> {
    this.expire(deviceId)
    if (this.enabled.get(deviceId) !== true) return Promise.resolve(null)
    const r = this.requests.find((x) => x.deviceId === deviceId && x.status === 'pending')
    if (!r) return Promise.resolve(null)
    r.status = 'claimed'
    return Promise.resolve({ id: r.id, expiresAt: new Date(r.expiresAt).toISOString() })
  }

  isOpen(requestId: string, deviceId: string): Promise<boolean> {
    this.expire(deviceId)
    const r = this.find(requestId)
    return Promise.resolve(r?.deviceId === deviceId && r.status === 'claimed')
  }

  refuse(requestId: string, deviceId: string, reason: CaptureRefusedReason): Promise<boolean> {
    this.expire(deviceId)
    const r = this.find(requestId)
    if (r?.deviceId !== deviceId || (r.status !== 'pending' && r.status !== 'claimed')) return Promise.resolve(false)
    r.status = 'refused'
    r.reason = reason
    return Promise.resolve(true)
  }

  store(capture: NewCapture): Promise<boolean> {
    this.expire(capture.deviceId)
    const r = this.find(capture.requestId)
    if (r?.deviceId !== capture.deviceId || r.status !== 'claimed') return Promise.resolve(false)
    r.status = 'done'
    r.captureId = capture.captureId
    this.captures.push({ ...capture, userId: r.userId })
    return Promise.resolve(true)
  }
}

export class MemoryImages implements CaptureImages {
  readonly objects = new Map<string, Uint8Array>()
  readonly signed: { path: string; seconds: number }[] = []
  failPut = false

  put(path: string, bytes: Uint8Array): Promise<void> {
    if (this.failPut) return Promise.reject(new Error('storage down'))
    this.objects.set(path, bytes)
    return Promise.resolve()
  }

  remove(paths: string[]): Promise<void> {
    for (const path of paths) this.objects.delete(path)
    return Promise.resolve()
  }

  signedUrl(path: string, seconds: number): Promise<string | null> {
    this.signed.push({ path, seconds })
    return Promise.resolve(this.objects.has(path) ? `https://storage.test/${path}?exp=${seconds}` : null)
  }
}

/** The owner's own rows only, as row level security would give them. */
export class MemoryOwnerCaptures implements OwnerCaptures {
  constructor(
    private readonly store: MemoryCaptureStore,
    private readonly userId: string,
  ) {}

  list(deviceId: string): Promise<CaptureRow[]> {
    return Promise.resolve(
      this.store.captures
        .filter((c) => c.deviceId === deviceId && c.userId === this.userId)
        .map((c) => ({
          id: c.captureId,
          takenAt: '2026-12-07T20:00:05Z',
          capturedAt: c.capturedAt,
          snapshot: c.snapshot,
          imagePath: c.imagePath,
          withheld: c.withheld,
        })),
    )
  }

  delete(captureId: string): Promise<{ imagePath: string | null } | null> {
    const index = this.store.captures.findIndex((c) => c.captureId === captureId && c.userId === this.userId)
    if (index === -1) return Promise.resolve(null)
    const [removed] = this.store.captures.splice(index, 1)
    return Promise.resolve({ imagePath: removed?.imagePath ?? null })
  }
}
