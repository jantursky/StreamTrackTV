'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

export interface CaptureNowLabels {
  button: string
  requesting: string
  waiting: string
  done: string
  /** Contains `{reason}`. */
  refused: string
  expired: string
  cancelled: string
  rateLimited: string
  failed: string
  disabledNow: string
  /** Reason code to words, for a refusal. */
  reasons: Readonly<Record<string, string>>
}

interface CaptureNowProps {
  deviceId: string
  labels: CaptureNowLabels
  /** How often the answer is asked for; the server expires a request after 60 seconds. */
  pollMs?: number
  /** Stops asking after this long, whatever the server says. */
  giveUpMs?: number
}

type Phase = 'idle' | 'requesting' | 'waiting' | 'finished'

/** The Capture now button and the announced status of the request it opens. */
export function CaptureNow({ deviceId, labels, pollMs = 2000, giveUpMs = 90_000 }: CaptureNowProps) {
  const router = useRouter()
  const [phase, setPhase] = useState<Phase>('idle')
  const [requestId, setRequestId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const startedAt = useRef(0)

  async function press() {
    setPhase('requesting')
    setMessage(labels.requesting)
    try {
      const response = await fetch('/api/v1/capture/request', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ deviceId }),
      })
      if (response.status === 409) {
        finish(labels.disabledNow)
        return
      }
      if (response.status === 429) {
        finish(labels.rateLimited)
        return
      }
      if (!response.ok) {
        finish(labels.failed)
        return
      }
      const body = (await response.json()) as { id: string }
      startedAt.current = Date.now()
      setRequestId(body.id)
      setPhase('waiting')
      setMessage(labels.waiting)
    } catch {
      finish(labels.failed)
    }
  }

  function finish(text: string, refresh = false) {
    setPhase('finished')
    setRequestId(null)
    setMessage(text)
    if (refresh) router.refresh()
  }

  useEffect(() => {
    if (phase !== 'waiting' || requestId === null) return
    const timer = setInterval(() => {
      void (async () => {
        if (Date.now() - startedAt.current > giveUpMs) {
          finish(labels.expired)
          return
        }
        try {
          const response = await fetch(`/api/v1/capture/request/${requestId}`)
          if (!response.ok) {
            finish(labels.failed)
            return
          }
          const body = (await response.json()) as { status: string; reason: string | null }
          if (body.status === 'done') finish(labels.done, true)
          else if (body.status === 'expired') finish(labels.expired)
          else if (body.status === 'cancelled') finish(labels.cancelled)
          else if (body.status === 'refused') {
            const reason = (body.reason === null ? undefined : labels.reasons[body.reason]) ?? labels.failed
            finish(labels.refused.replace('{reason}', reason))
          }
        } catch {
          // A missed answer is asked for again on the next tick.
        }
      })()
    }, pollMs)
    return () => {
      clearInterval(timer)
    }
  }, [phase, requestId, pollMs, giveUpMs])

  const busy = phase === 'requesting' || phase === 'waiting'
  return (
    <div className="flex flex-col gap-2">
      <div>
        <button type="button" className="btn-primary" disabled={busy} aria-busy={busy} onClick={() => void press()}>
          {labels.button}
        </button>
      </div>
      <p role="status" aria-live="polite" className="text-small text-muted empty:hidden" data-testid="capture-status">
        {message}
      </p>
    </div>
  )
}
