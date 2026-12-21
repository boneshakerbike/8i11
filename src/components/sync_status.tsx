'use client'

/**
 * One line saying whether the daily health sync ran. Shown on the pages Bill
 * opens anyway, so a stopped job is noticed without checking Vercel logs.
 * Red for a sync that failed or stopped; amber, with the specifics folded
 * away, when the data arrived but a few extras did not.
 */

import { useEffect, useState } from 'react'
import Link from 'next/link'
import type { SyncHealth } from '@/lib/health/sync-runs'

interface Status {
  health: SyncHealth
  coros_connected: boolean
}

/**
 * `refresh`: bump to reload, e.g. after the COROS pull that runs when the page
 * opens. `syncing`: that pull is running, so the last result would be stale.
 */
export default function SyncStatus({ refresh = 0, syncing = false }: { refresh?: number; syncing?: boolean }) {
  const [status, setStatus] = useState<Status | null>(null)

  useEffect(() => {
    fetch('/api/coaching/sync-status')
      .then(r => (r.ok ? r.json() : null))
      .then(setStatus)
      .catch(() => setStatus(null))
  }, [refresh])

  if (syncing) {
    return (
      <p role="status" className="text-xs text-gray-500 mb-3 flex items-center gap-1.5">
        <span className="inline-block w-1.5 h-1.5 rounded-full bg-gray-500 animate-pulse" aria-hidden="true" />
        Syncing COROS...
      </p>
    )
  }
  if (!status) return null
  const { health, coros_connected } = status

  if (health.level === 'warning' && coros_connected) {
    return (
      <details role="status" className="mb-3 px-3 py-2 rounded border border-amber-500/40 bg-amber-500/10 text-xs text-amber-200">
        <summary className="cursor-pointer">{health.message} Details</summary>
        <p className="mt-1 text-amber-200/80 break-words">{health.details}</p>
      </details>
    )
  }
  // Never having run is expected before the first midday run, not a problem
  const calm = (health.level === 'ok' || health.level === 'never') && coros_connected

  if (calm) {
    return (
      <p className="text-xs text-gray-500 mb-3 flex items-center gap-1.5">
        <span className={`inline-block w-1.5 h-1.5 rounded-full ${health.level === 'ok' ? 'bg-green-500' : 'bg-gray-500'}`} aria-hidden="true" />
        {health.message}
      </p>
    )
  }

  return (
    <div role="status" className="mb-3 px-3 py-2 rounded border border-red-500/40 bg-red-500/10 text-xs text-red-300 space-y-1">
      {health.level !== 'ok' && <p>{health.message}</p>}
      {!coros_connected && (
        <p>
          COROS is not connected, so training data is not syncing.{' '}
          <Link href="/health/coros" className="underline hover:text-red-200">Connect COROS</Link>
        </p>
      )}
    </div>
  )
}
