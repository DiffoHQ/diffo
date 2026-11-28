import { memo, type RefObject, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { renderArtifactsIn } from '../artifacts.js'
import { MAP_FENCE, mapFenceColor } from '../changesetMap.js'
import { useMapData } from '../mapContext.js'
import type { MapColor } from '../mapPref.js'
import { renderMarkdown, renderMarkdownDoc } from '../markdown.js'
import { linkDiagramRefs, renderMermaidIn } from '../mermaid.js'
import { MapCard } from './ChangesetMap.js'

/** Where a ```changeset-map fence stood: an empty box the map card portals into. */
interface MapSlot {
  node: HTMLElement
  key: string
  color: MapColor | undefined
}

let slotIds = 0

/** Turns each ```changeset-map fence into an empty slot, once, and returns every
 * slot under `el`. The card itself is React (see `MapCard`): it draws the live
 * review, so it cannot be built here the way an artifact's frame is. */
function mapSlotsIn(el: HTMLElement): MapSlot[] {
  for (const code of el.querySelectorAll<HTMLElement>(`pre > code.language-${MAP_FENCE}`)) {
    const pre = code.parentElement!
    const slot = document.createElement('div')
    slot.className = 'cmap-slot'
    slot.dataset.mapSlot = String(++slotIds)
    const color = mapFenceColor(code.textContent ?? '')
    if (color) slot.dataset.mapColor = color
    pre.replaceWith(slot)
  }
  return [...el.querySelectorAll<HTMLElement>('.cmap-slot')].map((node) => ({
    node,
    key: node.dataset.mapSlot ?? '',
    color: node.dataset.mapColor as MapColor | undefined,
  }))
}

const sameSlots = (a: readonly MapSlot[], b: readonly MapSlot[]) =>
  a.length === b.length && a.every((s, i) => s.node === b[i]!.node)

/** The sanitised HTML, on its own so the map cards' state never re-renders it
 * (see the note on `Markdown`). */
const Html = memo(function Html({
  html,
  className,
  bodyRef,
}: {
  html: string
  className: string
  bodyRef: RefObject<HTMLDivElement | null>
}) {
  return (
    // biome-ignore lint/security/noDangerouslySetInnerHtml: renderMarkdown sanitises through DOMPurify
    <div ref={bodyRef} className={className} dangerouslySetInnerHTML={{ __html: html }} />
  )
})

/**
 * The one way comment text becomes DOM: sanitised markdown, then the mermaid
 * pass over the result. Thread messages and the composer preview both render
 * through here so a diagram looks the same in both places.
 *
 * `docPath` switches to the document profile — for previewing a repo file,
 * whose images and relative paths a comment must never carry.
 *
 * `paths` turns the picture into navigation: once a diagram has rendered, a
 * node naming one of these files is tagged as a jump (see `linkDiagramRefs`).
 * The prose half — code spans — is the caller's, through `linkPaths`, because
 * it has to happen before sanitising.
 *
 * `memo` is load-bearing, not an optimisation: React 19 re-applies
 * `dangerouslySetInnerHTML` on every update even when `__html` is unchanged,
 * which tears the upgraded mermaid figure back to its raw fence — so typing in
 * a reply box made every diagram in the card re-render and the page jump.
 * Bailing out here keeps the DOM untouched unless the text itself changed.
 * The same holds for artifact frames, which a re-apply would reload.
 *
 * A ```changeset-map fence becomes the map card, drawn from the live review —
 * in anyone's text, since it runs nothing of the writer's. Not in a repo
 * file's preview (`docPath`), and not outside a review, where it stays code.
 */
export const Markdown = memo(function Markdown({
  text,
  className,
  docPath,
  paths,
  artifactOwner,
}: {
  text: string
  className: string
  docPath?: string
  paths?: readonly string[]
  /** Who wrote this text, as `messageOwner` / `layerOwner` encode it — set
   * only for the agent's text. Only then do its artifacts render (anything
   * else shows the fence as code), and their breakage is reported back. */
  artifactOwner?: string
}) {
  const body = useRef<HTMLDivElement>(null)
  const html = docPath === undefined ? renderMarkdown(text) : renderMarkdownDoc(text, docPath)
  const maps = useMapData() !== null && docPath === undefined
  const [slots, setSlots] = useState<MapSlot[]>([])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the pass re-runs when the rendered HTML changes — `text` is its input by proxy
  useEffect(() => {
    const el = body.current
    if (!el) return
    const pass = async () => {
      // Only the agent's own text becomes pages. A fence anywhere else — a
      // repo README, a pull request's comments, the reviewer's own — stays code.
      if (artifactOwner) renderArtifactsIn(el, artifactOwner)
      if (maps) {
        const found = mapSlotsIn(el)
        setSlots((had) => (sameSlots(had, found) ? had : found))
      }
      await renderMermaidIn(el)
      if (paths) linkDiagramRefs(el, paths)
    }
    void pass()
    // A live update can make React rewrite this subtree back to the raw fence
    // between the pass's async steps; the observer re-runs it until the DOM
    // settles. No feedback loop: an upgraded (or failed) fence no longer
    // matches, so the re-run is a no-op.
    const settle = new MutationObserver(() => {
      void pass()
    })
    settle.observe(el, { childList: true, subtree: true })
    return () => settle.disconnect()
  }, [html, paths, artifactOwner, maps])
  return (
    <>
      <Html html={html} className={className} bodyRef={body} />
      {slots.map((slot) => createPortal(<MapCard color={slot.color} />, slot.node, slot.key))}
    </>
  )
})
