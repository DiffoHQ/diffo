import { useId, useMemo, useRef } from 'react'
import type { LayersAtOpen, LayersPresetSettings } from '../../shared/presets.js'
import { openGithub } from '../starNudge.js'
import type { TelemetryStatus } from '../telemetry.js'
import type { Theme } from '../theme.js'
import { Icon, type IconName } from './Icon.js'
import { LayersPresets, type PresetsReview } from './LayersPresets.js'
import { EmbedContext, Modal, type ModalEmbed } from './Modal.js'
import { Privacy } from './Privacy.js'
import { ReviewerAgents } from './ReviewerAgents.js'
import { Voice } from './Voice.js'

export type SettingsSection =
  | 'appearance'
  | 'voice'
  | 'privacy'
  | 'layering'
  | 'presets'
  | 'reviewers'

/** When the agent layers a review it opens: the choices, and what each means. */
const LAYERS_AT_OPEN_CHOICES: readonly { value: LayersAtOpen; label: string; note: string }[] = [
  {
    value: 'auto',
    label: 'When it helps',
    note: 'The agent layers every change that reads better in order, and says why when it skips one.',
  },
  { value: 'always', label: 'Always', note: 'The agent layers every change it opens.' },
  {
    value: 'request',
    label: 'When I ask',
    note: 'No layers until you ask for them on the Layers tab.',
  },
]

const THEMES: readonly { value: Theme; label: string; icon: IconName }[] = [
  { value: 'system', label: 'System', icon: 'display' },
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
]

export interface SettingsAppearance {
  theme: Theme
  onSetTheme: (theme: Theme) => void
  /** The critter and the page's motion. */
  critter: boolean
  onSetCritter: (on: boolean) => void
}

/**
 * Every setting, in one window: a list of sections on the left, the section
 * in view on the right, under the one title on screen: its own. Voice,
 * Privacy, Layers presets and Reviewer agents are the dialogs they always
 * were, drawn here as sections (see `EmbedContext`), so each keeps its own
 * list, editor and actions. The section in view is the caller's: the gear
 * opens on Appearance, the Layers tab on Layers presets, Add reviewer on
 * Reviewer agents.
 */
export function SettingsWindow({
  section,
  onSection,
  onClose,
  appearance,
  voice,
  privacy,
  layering,
  presets,
  reviewers,
  onShowShortcuts,
}: {
  section: SettingsSection
  onSection: (section: SettingsSection) => void
  onClose: () => void
  appearance: SettingsAppearance
  voice: { voice: string | null; onSave: (next: string | null) => Promise<boolean> }
  /** Absent until the server has said whether usage data is shared. */
  privacy?: { status: TelemetryStatus; onSetEnabled: (on: boolean) => void }
  /** When the agent layers a review it opens. Absent until the settings load. */
  layering?: { atOpen: LayersAtOpen; onSetAtOpen: (when: LayersAtOpen) => void }
  presets: {
    settings: LayersPresetSettings
    onSave: (next: LayersPresetSettings) => Promise<boolean>
    review?: PresetsReview | undefined
  }
  /** Absent where reviewer agents cannot join (a pull request). */
  reviewers?: {
    agentAttached: boolean
    onAdd?: (roles: readonly string[]) => void
  }
  onShowShortcuts: () => void
}) {
  // The section's own way out, when it has one to ask first (Reviewer agents,
  // while the agent is still answering); the window's X goes through it.
  const sectionClose = useRef<(() => void) | null>(null)
  const embed = useMemo<ModalEmbed>(
    () => ({
      setClose: (close) => {
        sectionClose.current = close
      },
    }),
    [],
  )
  type Item = { id: SettingsSection; label: string; icon: IconName }
  const item = (id: SettingsSection, label: string, icon: IconName): Item => ({ id, label, icon })
  const groups: { cap?: string; items: Item[] }[] = [
    {
      items: [
        item('appearance', 'Appearance', 'sun'),
        item('voice', 'Voice', 'chat'),
        ...(privacy ? [item('privacy', 'Privacy', 'lock')] : []),
      ],
    },
    {
      cap: 'Review',
      items: [
        ...(layering ? [item('layering', 'Layer a new review', 'sparkle')] : []),
        item('presets', 'Layers presets', 'list'),
        ...(reviewers ? [item('reviewers', 'Reviewer agents', 'user')] : []),
      ],
    },
  ]
  // A section this review does not have (reviewer agents on a pull request)
  // opens on the first one.
  const shown = groups.some((g) => g.items.some((item) => item.id === section))
    ? section
    : 'appearance'
  return (
    <Modal
      title="Settings"
      className="set-modal"
      bare
      onClose={() => (sectionClose.current ?? onClose)()}
    >
      <nav className="set-nav" aria-label="Settings sections">
        <div className="set-name">Settings</div>
        {groups.map((group) => (
          <div key={group.cap ?? ''} className="set-group">
            {group.cap && <div className="lp-cap">{group.cap}</div>}
            {group.items.map(({ id, label, icon }) => (
              <button
                key={id}
                type="button"
                className="set-item"
                aria-current={shown === id ? 'page' : undefined}
                onClick={() => onSection(id)}
              >
                <Icon name={icon} size="sm" />
                {label}
              </button>
            ))}
          </div>
        ))}
        <div className="set-group set-nav-foot">
          <button type="button" className="set-item" onClick={onShowShortcuts}>
            <Icon name="keys" size="sm" />
            Shortcuts
            <span className="kbd">?</span>
          </button>
          <button type="button" className="set-item" onClick={openGithub}>
            <Icon name="star" size="sm" />
            Star on GitHub
          </button>
        </div>
      </nav>
      <div className="set-pane">
        <EmbedContext.Provider value={embed}>
          {shown === 'appearance' && <Appearance {...appearance} onClose={onClose} />}
          {shown === 'voice' && <Voice {...voice} onClose={onClose} />}
          {shown === 'privacy' && privacy && <Privacy {...privacy} onClose={onClose} />}
          {shown === 'layering' && layering && <Layering {...layering} onClose={onClose} />}
          {shown === 'presets' && <LayersPresets {...presets} onClose={onClose} />}
          {shown === 'reviewers' && reviewers && (
            <ReviewerAgents {...reviewers} onClose={onClose} />
          )}
        </EmbedContext.Provider>
      </div>
    </Modal>
  )
}

function Appearance({
  theme,
  onSetTheme,
  critter,
  onSetCritter,
  onClose,
}: SettingsAppearance & { onClose: () => void }) {
  const themeId = useId()
  const motionId = useId()
  return (
    <Modal title="Appearance" onClose={onClose}>
      <div className="set-rows">
        <div className="set-row">
          <div className="set-row-text">
            <span className="set-row-name" id={themeId}>
              Theme
            </span>
            <span className="set-row-note">System follows your computer.</span>
          </div>
          <div className="src-seg set-seg" role="radiogroup" aria-labelledby={themeId}>
            {THEMES.map(({ value, label, icon }) => (
              // biome-ignore lint/a11y/useSemanticElements: styled chips; a native radio cannot carry this treatment
              <button
                key={value}
                type="button"
                role="radio"
                className="src-chip"
                aria-checked={theme === value}
                onClick={() => onSetTheme(value)}
              >
                <Icon name={icon} size="sm" />
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="set-row">
          <div className="set-row-text">
            <span className="set-row-name" id={motionId}>
              Animations
            </span>
            <span className="set-row-note">The critter in the header, and motion in the page.</span>
          </div>
          <button
            type="button"
            className={`pane-sw set-sw${critter ? ' pane-sw-on' : ''}`}
            role="switch"
            aria-checked={critter}
            aria-labelledby={motionId}
            onClick={() => onSetCritter(!critter)}
          >
            <span className="pane-track" aria-hidden="true">
              <i />
            </span>
          </button>
        </div>
      </div>
    </Modal>
  )
}

/** When the agent layers a review it opens: the three choices, each with
 * what it means. */
function Layering({
  atOpen,
  onSetAtOpen,
  onClose,
}: {
  atOpen: LayersAtOpen
  onSetAtOpen: (when: LayersAtOpen) => void
  onClose: () => void
}) {
  return (
    <Modal title="Layer a new review" onClose={onClose}>
      <p className="cov-note">
        Layers are the change split into steps to read in order. This is when your agent writes them
        for a review it opens.
      </p>
      <div className="set-choices" role="radiogroup" aria-label="Layer a new review">
        {LAYERS_AT_OPEN_CHOICES.map((choice) => (
          // biome-ignore lint/a11y/useSemanticElements: a styled row; a native radio cannot carry this treatment
          <button
            key={choice.value}
            type="button"
            role="radio"
            className="set-choice"
            aria-checked={atOpen === choice.value}
            onClick={() => onSetAtOpen(choice.value)}
          >
            <span className="set-radio" aria-hidden="true" />
            <span className="set-row-text">
              <span className="set-row-name">{choice.label}</span>
              <span className="set-row-note">{choice.note}</span>
            </span>
          </button>
        ))}
      </div>
    </Modal>
  )
}
