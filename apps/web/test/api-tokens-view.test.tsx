// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createDemoSource } from '../src/lib/data/demo-source'
import { createTranslator } from '../src/lib/i18n/translate'
import type { Workspace } from '../src/lib/workspace'
import { SecurityView } from '../src/views/SecurityView'
import { SettingsView } from '../src/views/SettingsView'

const t = createTranslator()

async function workspace(): Promise<Workspace> {
  const source = createDemoSource()
  return { source, basePath: '/demo', editable: false, settings: await source.settings(), locale: 'en', t }
}

afterEach(cleanup)

describe('API tokens and alerts in the demo', () => {
  it('shows the security page token section with no tokens and no value', async () => {
    const ws = await workspace()
    render(await SecurityView({ ws, params: {}, path: '/demo/security' }))
    expect(screen.getByRole('region', { name: 'API tokens' })).toBeTruthy()
    expect(screen.queryByTestId('api-token-list')).toBeNull()
    expect(screen.getByText('No tokens yet.')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/stp_/)
  })

  it('shows the alerts section read-only, with every kind off and no webhook secret', async () => {
    const ws = await workspace()
    render(await SettingsView({ ws, params: {}, path: '/demo/settings' }))
    const alerts = screen.getByRole('region', { name: 'Alerts' })
    expect(alerts).toBeTruthy()
    expect(screen.getByText('Alerts are set up in your own account.')).toBeTruthy()
    for (const box of within(alerts).getAllByRole('checkbox')) {
      expect((box as HTMLInputElement).checked).toBe(false)
      expect(box.closest('fieldset')?.disabled).toBe(true)
    }
    expect(screen.queryByText(/whsec_/)).toBeNull()
    expect(screen.queryByTestId('failed-deliveries')).toBeNull()
  })

  it('shows the token manager read-only in the demo, with its create form disabled', async () => {
    const ws = await workspace()
    render(await SettingsView({ ws, params: {}, path: '/demo/settings' }))
    const manager = screen.getByRole('region', { name: 'API tokens' })
    expect(within(manager).getByRole('button', { name: 'Create token' }).closest('fieldset')?.disabled).toBe(true)
  })
})
