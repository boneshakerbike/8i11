/**
 * The Mr Bear photo frame's daily facts (GET /api/frame/today).
 * Plain text, one fact per line, fields separated by a TAB. A line is left out
 * when its data is missing. Pure: data in, lines out.
 *
 * Only these facts leave the app. Never add weight, back pain or coach chat:
 * visitors can see the frame.
 */

import { RIDE_DAY_SPORT_TYPES } from '@/lib/coros/classify';
import { primary_sleep } from '@/lib/health/oura-derive';
import type { ScorecardSummary } from '@/lib/health/scorecard';

export const MAX_ON_THIS_DAY = 10;

const FEET_PER_METER = 3.28084;
const METERS_PER_MILE = 1609.344;

/** A field may not contain a TAB or a line break: it would break the format. */
const field = (text: string) => text.replace(/[\t\r\n]+/g, ' ').trim();

const finite = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Posts from today's month and day in past years, newest year first, at most 10. */
export function on_this_day_lines(posts: Array<{ year: number; local_date: string; title: string }>, today: string): string[] {
  const this_year = Number(today.slice(0, 4));
  return posts
    .filter(p => p.year < this_year && field(p.title))
    .sort((a, b) => b.local_date.localeCompare(a.local_date))
    .slice(0, MAX_ON_THIS_DAY)
    .map(p => `onthisday\t${p.year}\t${field(p.title)}`);
}

/**
 * Yesterday's rides added together: miles with one decimal, feet climbed as a
 * whole number. Feet is empty when any ride's climbing is unknown (custom
 * e-MTB rides have none), since a partial total would read as the whole day.
 */
export function ride_line(activities: Array<{ sport_type: number; distance_m: unknown; ascent_m: unknown }>): string | null {
  const rides = activities.filter(a => RIDE_DAY_SPORT_TYPES.has(a.sport_type));
  const distances = rides.map(r => finite(r.distance_m)).filter((m): m is number => m != null);
  if (distances.length === 0) return null;
  const miles = (distances.reduce((s, m) => s + m, 0) / METERS_PER_MILE).toFixed(1);
  const ascents = rides.map(r => finite(r.ascent_m));
  const feet = ascents.every(m => m != null)
    ? String(Math.round((ascents as number[]).reduce((s, m) => s + m, 0) * FEET_PER_METER))
    : '';
  return `ride\t${miles}\t${feet}`;
}

/** Today's primary sleep (last night, never a nap) and the readiness score, empty if Oura has none yet. */
export function sleep_line(sleep_periods: unknown, readiness: unknown): string | null {
  const night = primary_sleep(Array.isArray(sleep_periods) ? (sleep_periods as Array<{ type?: unknown; total_sleep_duration?: unknown }>) : null);
  const seconds = finite(night?.total_sleep_duration);
  if (seconds == null || seconds <= 0) return null;
  const min = Math.round(seconds / 60);
  const duration = `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
  const score = finite(readiness);
  return `sleep\t${duration}\t${score != null ? Math.round(score) : ''}`;
}

/** The weekly scorecard as counts: on track, total judged, still to do. */
export function week_line(s: Pick<ScorecardSummary, 'ok' | 'judged' | 'to_do'>): string | null {
  if (s.judged === 0 && s.to_do === 0) return null;
  return `week\t${s.ok}\t${s.judged}\t${s.to_do}`;
}
