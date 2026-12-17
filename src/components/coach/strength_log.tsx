'use client'

/**
 * Log heavy strength by hand: one button per day of this week so far, for a
 * session COROS missed or read as mobility. A day COROS already counts as
 * heavy shows as done and cannot be toggled. Data: /api/coaching/strength.
 */

import { useEffect, useState } from 'react'
import type { StrengthWeek } from '@/lib/coaching/strength-log'

const weekday = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })

/** `refresh`: bump to reload (e.g. the coach logged a day). `onChange`: called after a day is logged or removed here. */
export default function StrengthLog({ refresh = 0, onChange }: { refresh?: number; onChange?: () => void }) {
  const [week, setWeek] = useState<StrengthWeek | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/coaching/strength')
      .then(async res => {
        const json = await res.json()
        if (!res.ok) return setError(json.error ?? `HTTP ${res.status}`)
        setError(null)
        setWeek(json)
      })
      .catch(err => setError(err instanceof Error ? err.message : String(err)))
  }, [refresh])

  async function toggle(date: string, logged: boolean) {
    setBusy(date)
    setError(null)
    try {
      const res = await fetch('/api/coaching/strength', {
        method: logged ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`)
      setWeek(json)
      onChange?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  if (!week && !error) return null

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-lg mb-5 px-4 py-2">
      <div className="text-sm text-gray-200">Heavy strength done</div>
      <div className="text-xs text-gray-500 mb-2">Tap a day to log a session COROS missed. Tap again to undo.</div>
      {week && (
        <div className="flex flex-wrap gap-1.5">
          {week.days.map(d => {
            const label = d.date === week.today ? 'Today' : weekday(d.date)
            if (d.coros_heavy) {
              return (
                <span key={d.date} title="COROS recorded heavy strength" className="text-xs px-2.5 py-1 rounded border whitespace-nowrap text-green-300 bg-green-950 border-green-800">
                  {label} ✓
                </span>
              )
            }
            return (
              <button
                key={d.date}
                onClick={() => toggle(d.date, d.logged)}
                disabled={busy !== null}
                aria-pressed={d.logged}
                className={`text-xs px-2.5 py-1 rounded border whitespace-nowrap transition-colors disabled:opacity-60 ${d.logged
                  ? 'text-emerald-200 bg-emerald-900 border-emerald-700'
                  : 'text-gray-300 bg-zinc-800 border-zinc-600 hover:text-white'}`}
              >
                {label}{d.logged ? ' ✓' : ''}
              </button>
            )
          })}
        </div>
      )}
      {error && <p className="text-xs text-red-400 mt-1">Strength log: {error}</p>}
    </div>
  )
}
