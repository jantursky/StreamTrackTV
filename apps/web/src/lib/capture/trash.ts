/** Objects of deleted captures wait in `capture_object_trash` until this removes them from Storage. */
export interface TrashPorts {
  /** The oldest queued object paths, at most `limit`. */
  pending(limit: number): Promise<string[]>
  /** Removes the objects from Storage. Throws when Storage refuses, so nothing is cleared. */
  remove(paths: string[]): Promise<void>
  /** Forgets paths whose objects are gone. */
  clear(paths: string[]): Promise<void>
}

export const TRASH_BATCH = 100
const MAX_BATCHES = 20

/** Removes queued objects batch by batch; returns how many were removed. A Storage failure leaves them queued. */
export async function drainCaptureTrash(ports: TrashPorts): Promise<number> {
  let removed = 0
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const paths = await ports.pending(TRASH_BATCH)
    if (paths.length === 0) break
    await ports.remove(paths)
    await ports.clear(paths)
    removed += paths.length
    if (paths.length < TRASH_BATCH) break
  }
  return removed
}
