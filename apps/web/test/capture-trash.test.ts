import { describe, expect, it } from 'vitest'
import { drainCaptureTrash, TRASH_BATCH, type TrashPorts } from '../src/lib/capture/trash'

function fakePorts(initial: string[], failRemove = false) {
  const queue = [...initial]
  const removed: string[] = []
  const ports: TrashPorts = {
    pending: (limit) => Promise.resolve(queue.slice(0, limit)),
    remove(paths) {
      if (failRemove) return Promise.reject(new Error('storage down'))
      removed.push(...paths)
      return Promise.resolve()
    },
    clear(paths) {
      for (const path of paths) queue.splice(queue.indexOf(path), 1)
      return Promise.resolve()
    },
  }
  return { ports, queue, removed }
}

describe('drainCaptureTrash', () => {
  it('removes the objects of expired captures and empties the queue', async () => {
    const { ports, queue, removed } = fakePorts(['u/d/a.jpg', 'u/d/b.jpg'])
    expect(await drainCaptureTrash(ports)).toBe(2)
    expect(removed).toEqual(['u/d/a.jpg', 'u/d/b.jpg'])
    expect(queue).toEqual([])
  })

  it('works through more than one batch', async () => {
    const paths = Array.from({ length: TRASH_BATCH + 5 }, (_, n) => `u/d/${n}.jpg`)
    const { ports, queue } = fakePorts(paths)
    expect(await drainCaptureTrash(ports)).toBe(TRASH_BATCH + 5)
    expect(queue).toEqual([])
  })

  it('keeps the queue when Storage fails, so the next run tries again', async () => {
    const { ports, queue } = fakePorts(['u/d/a.jpg'], true)
    await expect(drainCaptureTrash(ports)).rejects.toThrow('storage down')
    expect(queue).toEqual(['u/d/a.jpg'])
  })

  it('does nothing when nothing is queued', async () => {
    expect(await drainCaptureTrash(fakePorts([]).ports)).toBe(0)
  })
})
