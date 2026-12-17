/**
 * API route: /api/coaching/strength
 * Heavy strength days Bill logs himself (src/lib/coaching/strength-log.ts).
 * GET: this week's days so far, each with whether it is logged and whether
 * COROS already has a heavy session that day. POST { date } logs a day,
 * DELETE { date } removes it; both answer with the same week. Owner only (or
 * the Admin PIN on a preview).
 */

import { NextRequest, NextResponse } from 'next/server'
import { getToken } from 'next-auth/jwt'
import { OWNER_SIGN_IN_HINT, is_owner_or_preview_admin } from '@/lib/owner'
import { get_client } from '@/lib/db'
import { mt_date_str, shift_date } from '@/lib/coaching/day'
import { week_start } from '@/lib/health/scorecard'
import { get_coros_activities } from '@/lib/coros/data'
import { STRENGTH_SPORT_TYPE, strength_kind } from '@/lib/coros/classify'
import {
  get_logged_strength, log_heavy_strength, loggable_date, unlog_heavy_strength, type StrengthWeek,
} from '@/lib/coaching/strength-log'

async function strength_week(today: string): Promise<StrengthWeek> {
  const start = week_start(today)
  const db = get_client()
  const [logged, activities] = await Promise.all([
    get_logged_strength(db, start, today),
    get_coros_activities(db, start, today),
  ])
  const coros_heavy = new Set(activities
    .filter(a => a.sport_type === STRENGTH_SPORT_TYPE && strength_kind(a) === 'heavy')
    .map(a => a.date))
  const days: StrengthWeek['days'] = []
  for (let d = start; d <= today; d = shift_date(d, -1)) {
    days.push({ date: d, logged: logged.includes(d), coros_heavy: coros_heavy.has(d) })
  }
  return { today, days }
}

async function change(request: NextRequest, action: 'log' | 'unlog') {
  if (!is_owner_or_preview_admin(await getToken({ req: request }))) {
    return NextResponse.json({ error: OWNER_SIGN_IN_HINT }, { status: 403 })
  }
  const today = mt_date_str()
  const body = await request.json().catch(() => ({})) as { date?: unknown }
  const date = loggable_date(body.date, today)
  if (!date) return NextResponse.json({ error: 'date must be YYYY-MM-DD, today or the 7 days before' }, { status: 400 })
  try {
    if (action === 'log') await log_heavy_strength(get_client(), date, 'button')
    else await unlog_heavy_strength(get_client(), date)
    return NextResponse.json(await strength_week(today))
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 })
  }
}

export async function GET(request: NextRequest) {
  if (!is_owner_or_preview_admin(await getToken({ req: request }))) {
    return NextResponse.json({ error: OWNER_SIGN_IN_HINT }, { status: 403 })
  }
  try {
    return NextResponse.json(await strength_week(mt_date_str()))
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  return change(request, 'log')
}

export async function DELETE(request: NextRequest) {
  return change(request, 'unlog')
}
