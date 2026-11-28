import { useCallback, useState } from 'react'
import type { MapSize } from './changesetMap.js'

/**
 * How the changeset map is drawn: what its colors say, and what its areas
 * count. One choice for every review, kept in localStorage; absent means never
 * chosen, and the map opens on how each file changed, sized by every line.
 */

/** `change`: how each file changed, all-new to all-gone. `review`: what you
 * have read, what moved since your last review, what waits on you. `steps`:
 * which of the agent's layers each file reads in. */
export type MapColor = 'change' | 'review' | 'steps'

const KEY_COLOR = 'diffo:ui:mapColor'
const KEY_SIZE = 'diffo:ui:mapSize'

function load<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const stored = localStorage.getItem(key)
    return (allowed as readonly string[]).includes(stored ?? '') ? (stored as T) : fallback
  } catch {
    return fallback
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // no storage: the choice lasts the session
  }
}

function usePref<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T,
): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => load(key, allowed, fallback))
  const pick = useCallback(
    (next: T) => {
      store(key, next)
      setValue(next)
    },
    [key],
  )
  return [value, pick]
}

export function useMapColor(): [MapColor, (next: MapColor) => void] {
  return usePref<MapColor>(KEY_COLOR, ['change', 'review', 'steps'], 'change')
}

export function useMapSize(): [MapSize, (next: MapSize) => void] {
  return usePref<MapSize>(KEY_SIZE, ['lines', 'code'], 'lines')
}
