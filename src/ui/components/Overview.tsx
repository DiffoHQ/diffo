import type { ReviewThread } from '../../shared/review.js'
import { messageOwner } from '../artifacts.js'
import { linkPaths, type RefLinks, refClickTarget } from '../layers.js'
import { Icon } from './Icon.js'
import { Markdown } from './Markdown.js'

/** What the card offers once there are layers to go to. */
export interface OverviewStart {
  /** The button's words: the rail calls its first group Key changes only once
   * the agent set some layers aside as background. */
  label: string
  onRead: () => void
  onFiles: () => void
  files: number
}

/**
 * The head of a pull request's Overview: its title, and under it the agent's
 * brief — what the pull request is for and what is different once it merges
 * (shared/brief.ts). It is the first thing the reviewer reads, so it holds
 * only that. The list of changes is the rail's, and the author's description
 * folds under the card once the brief is there.
 *
 * The card is a layer's card in the same classes: the Overview is where the
 * reading starts, and it should look like the steps that follow it.
 *
 * Three states. The brief is in: its text, and its picture when it has one.
 * The agent is still reading the change (`pending`): two placeholder lines
 * and a line saying so, so the pane never looks finished while it is not.
 * Neither: the title alone, over the description.
 */
export function Overview({
  title,
  brief,
  pending = false,
  links,
  onComment,
  start,
}: {
  title: string
  brief?: ReviewThread | undefined
  pending?: boolean
  /** Makes a file the brief names a jump into the review, as in any guide. */
  links?: RefLinks | undefined
  /** Opens the comment box for the whole pull request. */
  onComment?: (() => void) | undefined
  start?: OverviewStart | undefined
}) {
  const message = brief?.messages[0]
  const onClick = (e: React.MouseEvent) => {
    const ref = links ? refClickTarget(e.target as Element) : null
    if (!ref || !links) return
    e.preventDefault()
    links.onJump(ref.path, ref.line)
  }
  return (
    <section className="ch-head ov-head" aria-label={`Overview: ${title}`}>
      <div className="ch-head-top">
        <div className="ch-head-kicker">Overview</div>
        {onComment && (
          <button type="button" className="btn btn-ghost btn-sm ch-head-ask" onClick={onComment}>
            <Icon name="chat" size="sm" />
            Comment on the pull request
          </button>
        )}
      </div>
      <h2>{title}</h2>
      {(message || pending) && (
        <div className="ch-head-body">
          <div className="ch-head-about">
            {message && brief ? (
              // biome-ignore lint/a11y/noStaticElementInteractions: click delegation for the links inside rendered markdown
              // biome-ignore lint/a11y/useKeyWithClickEvents: the links themselves are focusable and keyboard-activated
              <div onClick={onClick}>
                <Markdown
                  className="cmt-body markdown ch-summary ov-brief"
                  text={links ? linkPaths(message.text, links.paths) : message.text}
                  {...(links ? { paths: links.paths } : {})}
                  artifactOwner={messageOwner(brief.id, message.id)}
                />
              </div>
            ) : (
              <div className="ov-wait" role="status">
                <span className="lo-ghost" style={{ width: '92%' }} aria-hidden="true" />
                <span className="lo-ghost" style={{ width: '64%' }} aria-hidden="true" />
                <span className="ov-wait-line">
                  <span className="ch-working" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  Your agent is reading the change
                </span>
              </div>
            )}
          </div>
        </div>
      )}
      {start && (
        <div className="ch-head-order ov-start">
          <button type="button" className="btn btn-primary" onClick={start.onRead}>
            {start.label}
            <span className="kbd ov-start-kbd" aria-hidden="true">
              ]
            </span>
          </button>
          <button type="button" className="btn btn-ghost" onClick={start.onFiles}>
            {start.files === 1 ? 'The 1 file' : `All ${start.files} files`}
          </button>
        </div>
      )}
    </section>
  )
}
