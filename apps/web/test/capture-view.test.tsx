// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import axe from 'axe-core'
import type { CaptureSnapshot } from 'streamtrack-tv'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaptureWithLink } from '../src/lib/capture/owner'
import { createDemoSource } from '../src/lib/data/demo-source'
import { sharedSource, type DashboardSource } from '../src/lib/data/source'
import type { Device } from '../src/lib/data/types'
import { createTranslator } from '../src/lib/i18n/translate'
import type { Workspace } from '../src/lib/workspace'
import { CaptureView } from '../src/views/CaptureView'
import { isSectionListed } from '../src/views/section'

const NOW = new Date('2026-12-07T20:00:00Z')
const t = createTranslator()

const captures = vi.hoisted(() => ({ rows: [] as CaptureWithLink[] }))
vi.mock('../src/lib/capture/load', () => ({ loadCaptures: () => Promise.resolve(captures.rows) }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/app/capture',
  useSearchParams: () => new URLSearchParams(),
}))

const device = (overrides: Partial<Device> = {}): Device => ({
  id: 'd1',
  name: 'Living room TV',
  model: null,
  memberId: null,
  lastSeenAt: null,
  revokedAt: null,
  captureEnabled: true,
  createdAt: '',
  ...overrides,
})

function sourceWith(devices: Device[]): DashboardSource {
  const demo = createDemoSource()
  return {
    ...demo,
    kind: 'supabase' as DashboardSource['kind'],
    devices: () => Promise.resolve(devices),
    now: () => NOW,
  }
}

async function show(options: { devices?: Device[]; editable?: boolean; params?: Record<string, string> } = {}) {
  const source = sourceWith(options.devices ?? [device()])
  const ws: Workspace = {
    source,
    basePath: '/app',
    editable: options.editable ?? true,
    settings: { ...(await source.settings()), timezone: 'UTC' },
    locale: 'en',
    t,
  }
  const view = await CaptureView({ ws, params: options.params ?? {}, path: '/app/capture' })
  return render(view)
}

const snapshot = (over: Partial<CaptureSnapshot> = {}): CaptureSnapshot => ({
  capturedAt: '2026-12-07T19:59:00Z',
  foreground: { excluded: false, name: 'Netflix', packageName: 'com.netflix.ninja' },
  sessionMs: 42 * 60_000,
  appTodayMs: 90 * 60_000,
  screenOnTodayMs: 3 * 3_600_000,
  keyPressesToday: 1234,
  goal: { state: 'near' },
  ...over,
})

const capture = (over: Partial<CaptureWithLink> = {}): CaptureWithLink => ({
  id: 'c1',
  takenAt: '2026-12-07T19:59:02Z',
  capturedAt: '2026-12-07T19:59:00Z',
  snapshot: snapshot(),
  withheld: null,
  imageUrl: 'https://storage.test/img.jpg?exp=60',
  ...over,
})

beforeEach(() => {
  captures.rows = []
  delete process.env.CAPTURE_ENABLED
})
afterEach(cleanup)

describe('CaptureView', () => {
  it('explains how capture works and how to turn it on when the TV has not enabled it', async () => {
    await show({ devices: [device({ captureEnabled: false })] })
    expect(screen.getByTestId('capture-not-enabled').textContent).toContain('Remote capture')
    expect(screen.queryByRole('button', { name: 'Capture now' })).toBeNull()
    expect(screen.getByText('No captures yet.')).toBeTruthy()
    expect(screen.getByText(/removed after 24 hours/)).toBeTruthy()
  })

  it('offers Capture now for a TV that allows it, with an announced status line', async () => {
    await show()
    expect(screen.getByRole('button', { name: 'Capture now' })).toBeTruthy()
    expect(screen.getByRole('status').getAttribute('aria-live')).toBe('polite')
    expect(screen.getByText('No captures yet.')).toBeTruthy()
  })

  it('says there is no TV when none is paired, and skips revoked ones', async () => {
    await show({ devices: [] })
    expect(screen.getByText('No TV is paired yet.')).toBeTruthy()
    cleanup()
    await show({ devices: [device({ revokedAt: '2026-12-01T00:00:00Z' })] })
    expect(screen.getByText('No TV is paired yet.')).toBeTruthy()
  })

  it('shows a capture with its image text alternative, figures and a delete button', async () => {
    captures.rows = [capture()]
    await show()
    const card = screen.getByTestId('capture')
    const image = within(card).getByRole('img')
    expect(image.getAttribute('alt')).toBe('Screenshot of the TV, Netflix in front, at Dec 7, 2026, 7:59:00 PM')
    expect(within(card).getByText('Netflix')).toBeTruthy()
    expect(within(card).getByText('42 min')).toBeTruthy()
    expect(within(card).getByText('1,234')).toBeTruthy()
    expect(within(card).getByText('Close to the goal')).toBeTruthy()
    expect(within(card).getByRole('button', { name: 'Delete' })).toBeTruthy()
    expect(screen.queryByTestId('capture-age')).toBeNull()
  })

  it('labels a capture older than a few minutes with its age', async () => {
    captures.rows = [capture({ takenAt: '2026-12-07T19:30:00Z', capturedAt: '2026-12-07T19:30:00Z' })]
    await show()
    expect(screen.getByTestId('capture-age').textContent).toBe('30 minutes ago')
  })

  it('shows the server time when the TV clock is far off', async () => {
    captures.rows = [capture({ capturedAt: '2026-01-01T00:00:00Z' })]
    await show()
    expect(screen.getByRole('time').getAttribute('datetime')).toBe('2026-12-07T19:59:02Z')
  })

  it('says why there is no image, in words', async () => {
    captures.rows = [capture({ imageUrl: null, withheld: 'protected_content' })]
    await show()
    expect(screen.getByTestId('capture-no-image').textContent).toBe('No image: protected content.')
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('shows an excluded app without a name and an unknown app as such', async () => {
    captures.rows = [
      capture({
        id: 'a',
        snapshot: snapshot({ foreground: { excluded: true } }),
        imageUrl: null,
        withheld: 'excluded_app',
      }),
      capture({ id: 'b', snapshot: snapshot({ foreground: null }) }),
    ]
    await show()
    const [first, second] = screen.getAllByTestId('capture')
    expect(within(first!).getByText('Excluded app')).toBeTruthy()
    expect(first!.textContent).not.toContain('Netflix')
    expect(within(second!).getByText('No app detected')).toBeTruthy()
  })

  it('has no accessibility violations a headless check can find', async () => {
    captures.rows = [capture(), capture({ id: 'c2', imageUrl: null, withheld: 'screen_off' })]
    const { container } = await show()
    const result = await axe.run(container, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'],
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    })
    expect(result.violations.map((v) => ({ rule: v.id, nodes: v.nodes.map((n) => n.target.join(' ')) }))).toEqual([])
  })

  it('is not found for the demo, a share link or a deployment with capture turned off', async () => {
    await expect(show({ editable: false })).rejects.toThrow('NEXT_NOT_FOUND')
    process.env.CAPTURE_ENABLED = 'false'
    await expect(show()).rejects.toThrow('NEXT_NOT_FOUND')
  })
})

describe('isSectionListed', () => {
  const owner = { editable: true, source: sourceWith([]) }
  const demo = { editable: false, source: createDemoSource() }
  const shared = { editable: false, source: sharedSource(createDemoSource(), null) }

  it('lists Capture only for the signed-in owner', () => {
    expect(isSectionListed('capture', owner)).toBe(true)
    expect(isSectionListed('capture', demo)).toBe(false)
    expect(isSectionListed('capture', shared)).toBe(false)
  })

  it('hides Capture for the owner when the deployment turns it off', () => {
    process.env.CAPTURE_ENABLED = 'false'
    expect(isSectionListed('capture', owner)).toBe(false)
  })

  it('keeps hiding Security from share links and lists the other sections', () => {
    expect(isSectionListed('security', shared)).toBe(false)
    expect(isSectionListed('security', owner)).toBe(true)
    expect(isSectionListed('apps', shared)).toBe(true)
  })
})
