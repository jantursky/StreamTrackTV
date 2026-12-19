// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CaptureNow, type CaptureNowLabels } from '../src/components/client/CaptureNow'
import { DeleteCapture } from '../src/components/client/DeleteCapture'
import { createTranslator } from '../src/lib/i18n/translate'

const refresh = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

const t = createTranslator()
const labels: CaptureNowLabels = {
  button: t('capture.button'),
  requesting: t('capture.requesting'),
  waiting: t('capture.waiting'),
  done: t('capture.done'),
  refused: 'Refused: {reason}.',
  expired: t('capture.expired'),
  cancelled: t('capture.cancelled'),
  rateLimited: t('capture.rateLimited'),
  failed: t('capture.failed'),
  disabledNow: t('capture.disabledNow'),
  reasons: { screen_off: 'the screen was off' },
}

interface Reply {
  status: number
  body?: unknown
}
function stubFetch(replies: Reply[]) {
  const calls: { url: string; init?: RequestInit }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, init })
      const reply = replies.shift() ?? { status: 200, body: { status: 'pending' } }
      return Promise.resolve(new Response(JSON.stringify(reply.body ?? {}), { status: reply.status }))
    }),
  )
  return calls
}

const status = () => screen.getByTestId('capture-status').textContent
const press = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Capture now' }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}
const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

beforeEach(() => {
  vi.useFakeTimers()
  refresh.mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('CaptureNow', () => {
  it('sends the request, announces waiting, and shows the capture when the TV answers', async () => {
    const calls = stubFetch([
      { status: 200, body: { id: 'req1', status: 'waiting' } },
      { status: 200, body: { id: 'req1', status: 'waiting', reason: null, captureId: null } },
      { status: 200, body: { id: 'req1', status: 'done', reason: null, captureId: 'c1' } },
    ])
    render(<CaptureNow deviceId="d1" labels={labels} />)
    await press()
    expect(calls[0]?.url).toBe('/api/v1/capture/request')
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ deviceId: 'd1' }))
    expect(status()).toBe('Waiting for the TV…')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Capture now' }).disabled).toBe(true)
    await tick(2000)
    expect(status()).toBe('Waiting for the TV…')
    await tick(2000)
    expect(status()).toBe('Capture received.')
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(calls[2]?.url).toBe('/api/v1/capture/request/req1')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Capture now' }).disabled).toBe(false)
  })

  it('announces a refusal with the reason in words', async () => {
    stubFetch([
      { status: 200, body: { id: 'req1' } },
      { status: 200, body: { status: 'refused', reason: 'screen_off' } },
    ])
    render(<CaptureNow deviceId="d1" labels={labels} />)
    await press()
    await tick(2000)
    expect(status()).toBe('Refused: the screen was off.')
    expect(refresh).not.toHaveBeenCalled()
  })

  it('says the TV did not answer when the request expires, and when the TV turned capture off', async () => {
    stubFetch([
      { status: 200, body: { id: 'a' } },
      { status: 200, body: { status: 'expired' } },
    ])
    render(<CaptureNow deviceId="d1" labels={labels} />)
    await press()
    await tick(2000)
    expect(status()).toBe(labels.expired)
    cleanup()
    stubFetch([
      { status: 200, body: { id: 'b' } },
      { status: 200, body: { status: 'cancelled' } },
    ])
    render(<CaptureNow deviceId="d1" labels={labels} />)
    await press()
    await tick(2000)
    expect(status()).toBe(labels.cancelled)
  })

  it('gives up after a while even when the server keeps saying waiting', async () => {
    stubFetch([{ status: 200, body: { id: 'a' } }])
    render(<CaptureNow deviceId="d1" labels={labels} giveUpMs={5000} />)
    await press()
    await tick(8000)
    expect(status()).toBe(labels.expired)
  })

  it('tells the owner when the TV does not allow capture, when limits hit and when it fails', async () => {
    for (const [code, text] of [
      [409, labels.disabledNow],
      [429, labels.rateLimited],
      [500, labels.failed],
    ] as const) {
      stubFetch([{ status: code }])
      render(<CaptureNow deviceId="d1" labels={labels} />)
      await press()
      expect(status()).toBe(text)
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Capture now' }).disabled).toBe(false)
      cleanup()
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    )
    render(<CaptureNow deviceId="d1" labels={labels} />)
    await press()
    expect(status()).toBe(labels.failed)
  })

  it('keeps asking after a poll that failed to arrive', async () => {
    stubFetch([{ status: 200, body: { id: 'a' } }])
    render(<CaptureNow deviceId="d1" labels={labels} />)
    await press()
    vi.mocked(fetch).mockRejectedValueOnce(new Error('blip'))
    await tick(2000)
    expect(status()).toBe('Waiting for the TV…')
    await tick(2000)
    expect(vi.mocked(fetch).mock.calls.length).toBe(3)
  })
})

describe('DeleteCapture', () => {
  const deleteLabels = { delete: 'Delete', deleting: 'Deleting…', failed: 'The capture could not be deleted.' }

  it('deletes the capture and reloads the list', async () => {
    const calls = stubFetch([{ status: 200, body: { deleted: true } }])
    render(<DeleteCapture captureId="c1" labels={deleteLabels} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(calls[0]?.url).toBe('/api/v1/capture/c1')
    expect(calls[0]?.init?.method).toBe('DELETE')
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('announces a failed delete and keeps the button usable', async () => {
    stubFetch([{ status: 404 }])
    render(<DeleteCapture captureId="c1" labels={deleteLabels} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByRole('status').textContent).toBe(deleteLabels.failed)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Delete' }).disabled).toBe(false)
    expect(refresh).not.toHaveBeenCalled()
  })
})
