/**
 * Heavy strength days Bill logs himself: the Today page buttons, or telling
 * the coach. The scorecard counts a logged day as one heavy session when COROS
 * has no heavy session that day, so a lift the watch missed or read as
 * mobility still counts, and one the watch did record is not counted twice.
 *
 * One row per day. Only the date and how it was logged are stored.
 */

import type { Client } from '@libsql/client';
import { shift_date } from '@/lib/coaching/day';

export type StrengthLogSource = 'button' | 'coach';

/** This week's days so far, for the Today page buttons (GET /api/coaching/strength). */
export interface StrengthWeek {
  today: string;
  days: Array<{ date: string; logged: boolean; coros_heavy: boolean }>;
}

/** How far back a day can be logged: the 7 days before today. Never ahead. */
export const LOG_DAYS_BACK = 7;

const ensured = new WeakSet<Client>();

export async function ensure_strength_log(db: Client): Promise<void> {
  if (ensured.has(db)) return;
  await db.execute(
    `CREATE TABLE IF NOT EXISTS strength_log (
      date TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`,
  );
  ensured.add(db);
}

/**
 * The date as YYYY-MM-DD when it is a real calendar day from LOG_DAYS_BACK
 * days ago through today, otherwise null.
 */
export function loggable_date(date: unknown, today: string): string | null {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
  return date <= today && date >= shift_date(today, LOG_DAYS_BACK) ? date : null;
}

/** Log a heavy strength day. Logging a day twice keeps the first entry. */
export async function log_heavy_strength(db: Client, date: string, source: StrengthLogSource): Promise<void> {
  await ensure_strength_log(db);
  await db.execute({
    sql: 'INSERT INTO strength_log (date, source, created_at) VALUES (?, ?, ?) ON CONFLICT(date) DO NOTHING',
    args: [date, source, Math.floor(Date.now() / 1000)],
  });
}

/** Remove a logged day. True when there was one. */
export async function unlog_heavy_strength(db: Client, date: string): Promise<boolean> {
  await ensure_strength_log(db);
  const result = await db.execute({ sql: 'DELETE FROM strength_log WHERE date = ?', args: [date] });
  return result.rowsAffected > 0;
}

/** Logged days from start through end, oldest first. */
export async function get_logged_strength(db: Client, start: string, end: string): Promise<string[]> {
  await ensure_strength_log(db);
  const result = await db.execute({
    sql: 'SELECT date FROM strength_log WHERE date >= ? AND date <= ? ORDER BY date',
    args: [start, end],
  });
  return result.rows.map(row => String(row.date));
}
