'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

interface DeleteCaptureProps {
  captureId: string
  labels: { delete: string; deleting: string; failed: string }
}

/** Deletes one capture and its image, then reloads the list. */
export function DeleteCapture({ captureId, labels }: DeleteCaptureProps) {
  const router = useRouter()
  const [state, setState] = useState<'idle' | 'deleting' | 'failed'>('idle')

  async function remove() {
    setState('deleting')
    try {
      const response = await fetch(`/api/v1/capture/${captureId}`, { method: 'DELETE' })
      if (!response.ok) {
        setState('failed')
        return
      }
      router.refresh()
    } catch {
      setState('failed')
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button type="button" className="btn-ghost" disabled={state === 'deleting'} onClick={() => void remove()}>
        {state === 'deleting' ? labels.deleting : labels.delete}
      </button>
      <p role="status" aria-live="polite" className="text-small text-error empty:hidden">
        {state === 'failed' ? labels.failed : ''}
      </p>
    </div>
  )
}
