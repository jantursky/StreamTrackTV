import type { CaptureRefusedReason, CaptureSnapshot, CaptureWithheldReason } from 'streamtrack-tv'

export type OpenResult = { status: 'ok'; id: string } | { status: 'disabled' } | { status: 'not_found' }

export type RequestState = 'pending' | 'claimed' | 'done' | 'refused' | 'expired' | 'cancelled'

export interface RequestStatus {
  id: string
  status: RequestState
  reason: string | null
  /** The capture the request produced, once it is done. */
  captureId: string | null
}

export interface NewCapture {
  captureId: string
  requestId: string
  deviceId: string
  capturedAt: string
  snapshot: CaptureSnapshot
  imagePath: string | null
  withheld: CaptureWithheldReason | null
}

/** Request and capture state behind the service role. Implemented over Supabase, and in memory for tests. */
export interface CaptureStore {
  /** The TV owner's switch; `false` for an unknown or revoked device. Turning it off cancels waiting requests. */
  setEnabled(deviceId: string, enabled: boolean): Promise<boolean>
  /** Opens a request for the owner of the device, or returns the one that is open. */
  open(deviceId: string, userId: string): Promise<OpenResult>
  /** The owner's view of one request; `null` when it is not theirs. */
  status(requestId: string, userId: string): Promise<RequestStatus | null>
  /** The TV takes the oldest waiting request of its device, once. */
  claim(deviceId: string): Promise<{ id: string; expiresAt: string } | null>
  /** True while the device holds the request and its time has not run out. */
  isOpen(requestId: string, deviceId: string): Promise<boolean>
  refuse(requestId: string, deviceId: string, reason: CaptureRefusedReason): Promise<boolean>
  /** Stores the capture and closes the request; `false` when the request is no longer open. */
  store(capture: NewCapture): Promise<boolean>
}

export interface CaptureRow {
  id: string
  takenAt: string
  capturedAt: string
  snapshot: CaptureSnapshot
  imagePath: string | null
  withheld: CaptureWithheldReason | null
}

/** What the signed-in owner reads and deletes, through row level security. */
export interface OwnerCaptures {
  list(deviceId: string): Promise<CaptureRow[]>
  /** Deletes one capture; returns its image path, or `null` when there is no such capture of theirs. */
  delete(captureId: string): Promise<{ imagePath: string | null } | null>
}

/** The private bucket, through the service role. */
export interface CaptureImages {
  put(path: string, bytes: Uint8Array): Promise<void>
  remove(paths: string[]): Promise<void>
  /** A link that works for `seconds`; `null` when the object is gone. */
  signedUrl(path: string, seconds: number): Promise<string | null>
}
