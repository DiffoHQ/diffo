import { useQuery, useQueryClient } from '@tanstack/react-query'

/** Mirrors the server's TelemetryStatus (src/server/telemetry.ts). */
export interface TelemetryStatus {
  enabled: boolean
  source: 'default' | 'setting' | 'env'
  variable?: string
  notice: 'pending' | 'shown' | 'acknowledged'
  machineId: string | null
  dev: boolean
  docs: string
}

type TelemetryPut = { enabled: boolean } | { notice: 'shown' | 'acknowledged' }

/**
 * The usage-data state, shared across every repo's server like the theme.
 * `null` while loading, and when the server has none to show (an old server,
 * a dev client without its proxy): the page then shows nothing about it.
 */
export function useTelemetry() {
  const client = useQueryClient()
  const query = useQuery<TelemetryStatus | null>({
    queryKey: ['telemetry'],
    queryFn: async () => {
      try {
        const res = await fetch('/api/telemetry')
        if (!res.ok) return null
        return (await res.json()) as TelemetryStatus
      } catch {
        return null
      }
    },
    staleTime: Number.POSITIVE_INFINITY,
  })
  const put = async (body: TelemetryPut): Promise<void> => {
    try {
      const res = await fetch('/api/telemetry', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (res.ok) client.setQueryData(['telemetry'], (await res.json()) as TelemetryStatus)
    } catch {
      // the next load asks again
    }
  }
  return {
    status: query.data ?? null,
    markShown: () => void put({ notice: 'shown' }),
    acknowledge: () => void put({ notice: 'acknowledged' }),
    setEnabled: (on: boolean) => void put({ enabled: on }),
  }
}

/** Every way into the file explorer — mirrors `EXPLORER_FROM` on the server. */
export type ExplorerFrom =
  | 'header'
  | 'file'
  | 'shortcut'
  | 'search'
  | 'definition'
  | 'usage'
  | 'palette'
  | 'link'
  | 'thread'

/**
 * Tell this review's server how the file explorer was reached, or that a name
 * was followed to its definition. Counted there and reported once with the
 * review's finish, only when usage data is on: fixed words and counts, never
 * a path or a name. Fire and forget.
 */
export function noteExplorer(body: { from: ExplorerFrom } | { definition: true }): void {
  void fetch('/api/telemetry/explorer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {})
}
