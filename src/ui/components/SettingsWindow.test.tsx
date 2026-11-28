// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type ComponentProps, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PRESET_SETTINGS } from '../../shared/presets.js'
import type { TelemetryStatus } from '../telemetry.js'
import { type SettingsSection, SettingsWindow } from './SettingsWindow.js'

afterEach(cleanup)

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ thread: { presetId: '', messages: [] } }))),
  )
})

const telemetry: TelemetryStatus = {
  enabled: true,
  source: 'default',
  notice: 'acknowledged',
  machineId: 'abc',
  dev: false,
  docs: 'https://diffohq.github.io/diffo/telemetry',
}

type Props = ComponentProps<typeof SettingsWindow>

/** The window with the section in the caller's hands, the way App holds it. */
function Held({
  start,
  ...rest
}: Omit<Props, 'section' | 'onSection'> & { start: SettingsSection }) {
  const [section, setSection] = useState(start)
  return <SettingsWindow {...rest} section={section} onSection={setSection} />
}

function show(start: SettingsSection = 'appearance', over: Partial<Props> = {}) {
  const calls = {
    onClose: vi.fn(),
    onSetTheme: vi.fn(),
    onSetCritter: vi.fn(),
    onSaveVoice: vi.fn(async () => true),
    onSetAtOpen: vi.fn(),
    onShowShortcuts: vi.fn(),
  }
  render(
    <Held
      start={start}
      onClose={calls.onClose}
      appearance={{
        theme: 'system',
        onSetTheme: calls.onSetTheme,
        critter: true,
        onSetCritter: calls.onSetCritter,
      }}
      voice={{ voice: null, onSave: calls.onSaveVoice }}
      privacy={{ status: telemetry, onSetEnabled: () => {} }}
      layering={{ atOpen: 'auto', onSetAtOpen: calls.onSetAtOpen }}
      presets={{ settings: DEFAULT_PRESET_SETTINGS, onSave: async () => true }}
      onShowShortcuts={calls.onShowShortcuts}
      {...over}
    />,
  )
  const nav = within(screen.getByRole('navigation', { name: 'Settings sections' }))
  return { ...calls, nav }
}

describe('SettingsWindow', () => {
  it('is one dialog: the sections on the left, the one in view marked', () => {
    const { nav } = show()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(nav.getByRole('button', { name: 'Appearance' }).getAttribute('aria-current')).toBe(
      'page',
    )
    expect(
      nav.getByRole('button', { name: 'Layers presets' }).getAttribute('aria-current'),
    ).toBeNull()
    expect(screen.getByRole('region', { name: 'Appearance' })).toBeTruthy()
  })

  it('has one title on screen: the section in view', () => {
    show()
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Appearance'])
  })

  it('offers the theme trio, the current one marked', () => {
    const { onSetTheme } = show()
    const themes = within(screen.getByRole('radiogroup', { name: 'Theme' }))
    expect(themes.getByRole('radio', { name: 'System' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(themes.getByRole('radio', { name: 'Dark' }))
    expect(onSetTheme).toHaveBeenCalledWith('dark')
  })

  it('switches animations', () => {
    const { onSetCritter } = show()
    const sw = screen.getByRole('switch', { name: 'Animations' })
    expect(sw.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(sw)
    expect(onSetCritter).toHaveBeenCalledWith(false)
  })

  it('shows a dialog as a section: its title and body, no second dialog', () => {
    const { nav } = show()
    fireEvent.click(nav.getByRole('button', { name: 'Privacy' }))
    const privacy = within(screen.getByRole('region', { name: 'Privacy' }))
    expect(privacy.getByRole('switch', { name: /Share anonymous usage data/ })).toBeTruthy()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1)
  })

  it('Layer a new review is a section of its own: three choices, each explained', () => {
    const { onSetAtOpen } = show('layering')
    const when = within(screen.getByRole('radiogroup', { name: 'Layer a new review' }))
    expect(when.getByRole('radio', { name: /^When it helps/ }).getAttribute('aria-checked')).toBe(
      'true',
    )
    expect(when.getByText('No layers until you ask for them on the Layers tab.')).toBeTruthy()
    fireEvent.click(when.getByRole('radio', { name: /^When I ask/ }))
    expect(onSetAtOpen).toHaveBeenCalledWith('request')
    expect(screen.queryByRole('region', { name: 'Layers presets' })).toBeNull()
  })

  it('saving the voice stays in the window and says so', async () => {
    const { onSaveVoice, onClose } = show('voice')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Blunt. Short.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSaveVoice).toHaveBeenCalledWith('Blunt. Short.'))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('leaves out the sections this review does not have, and opens on the first', () => {
    const { nav } = show('reviewers', { privacy: undefined, layering: undefined })
    expect(nav.queryByRole('button', { name: 'Reviewer agents' })).toBeNull()
    expect(nav.queryByRole('button', { name: 'Privacy' })).toBeNull()
    expect(nav.queryByRole('button', { name: 'Layer a new review' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Appearance' })).toBeTruthy()
  })

  it('keeps Shortcuts and the star at the foot of the list', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const { nav, onShowShortcuts } = show()
    fireEvent.click(nav.getByRole('button', { name: /Shortcuts/ }))
    expect(onShowShortcuts).toHaveBeenCalledOnce()
    fireEvent.click(nav.getByRole('button', { name: 'Star on GitHub' }))
    expect(open).toHaveBeenCalledWith(
      'https://github.com/DiffoHQ/diffo',
      '_blank',
      'noopener,noreferrer',
    )
    open.mockRestore()
  })

  it('closes from the X and from Escape', () => {
    const { onClose } = show()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
