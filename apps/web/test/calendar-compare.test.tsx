// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemoSource } from '../src/lib/data/demo-source'
import { createTranslator } from '../src/lib/i18n/translate'
import type { Workspace } from '../src/lib/workspace'
import { CalendarView } from '../src/views/CalendarView'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  usePathname: () => '/demo/calendar',
  useSearchParams: () => new URLSearchParams(),
}))

// Links need the app router; a plain anchor is enough to render the view.
vi.mock('next/link', async () => {
  const { createElement } = await import('react')
  return {
    default: ({ href, children, className }: { href: unknown; children: React.ReactNode; className?: string }) =>
      createElement('a', { href: String(href), className }, children),
  }
})

const t = createTranslator()

function workspace() {
  const source = createDemoSource()
  const spies = {
    buckets: vi.spyOn(source, 'buckets'),
    dayBuckets: vi.spyOn(source, 'dayBuckets'),
  }
  const ws: Workspace = {
    source,
    basePath: '/demo',
    editable: false,
    settings: undefined as never,
    locale: 'en',
    t,
  }
  return { ws, spies }
}

afterEach(cleanup)

async function compare(params: Record<string, string>) {
  const { ws, spies } = workspace()
  ws.settings = await ws.source.settings()
  render(await CalendarView({ ws, params, path: '/demo/calendar' }))
  return { block: screen.getByTestId('compare'), spies }
}

describe('calendar compare grain', () => {
  it('reads the per-day rollup for a side over 31 days and hides the hour-of-day chart', async () => {
    const { block, spies } = await compare({ a: '2026-01-01..2026-11-07', b: '2026-11-02..2026-11-08' })
    expect(spies.dayBuckets.mock.calls.map((call) => call[0])).toEqual([
      expect.objectContaining({ from: '2026-01-01', to: '2026-11-07' }),
    ])
    expect(spies.buckets.mock.calls.map((call) => call[0])).not.toContainEqual(
      expect.objectContaining({ from: '2026-01-01', to: '2026-11-07' }),
    )
    expect(within(block).queryByText(t('overview.hourly'))).toBeNull()
    expect(within(block).getAllByText(t('kpi.screenOn')).length).toBeGreaterThan(0)
  })

  it('keeps the hour-of-day chart when both sides are short', async () => {
    const { block, spies } = await compare({ a: '2026-11-01..2026-11-07', b: '2026-11-02..2026-11-08' })
    expect(spies.dayBuckets).not.toHaveBeenCalled()
    expect(within(block).getAllByText(t('overview.hourly')).length).toBeGreaterThan(0)
  })
})
