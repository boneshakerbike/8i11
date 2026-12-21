/**
 * Log of the daily health sync, and the one-line status the Health and
 * COROS pages show. The point: nobody should need Vercel logs to know whether
 * the job ran. A missing run is as visible as a failed one.
 */

import type { Client } from '@libsql/client';

export interface SyncStep {
  step: string;
  ok: boolean;
  detail: string;
  /** Not ok, but the main data was saved: only some extras are missing. */
  partial?: boolean;
}

export interface SyncRun {
  job: string;
  started_at: number;
  finished_at: number;
  ok: boolean;
  steps: SyncStep[];
}

/** The daily job runs at 18:00 UTC; allow a couple of hours of slack before calling it late. */
export const STALE_AFTER_HOURS = 26;
const KEEP_RUNS = 120;

async function ensure(db: Client): Promise<void> {
  await db.execute(`CREATE TABLE IF NOT EXISTS health_sync_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    finished_at INTEGER NOT NULL,
    ok INTEGER NOT NULL,
    steps_json TEXT NOT NULL
  )`);
}

export async function record_sync_run(db: Client, run: SyncRun): Promise<void> {
  await ensure(db);
  await db.execute({
    sql: 'INSERT INTO health_sync_runs (job, started_at, finished_at, ok, steps_json) VALUES (?, ?, ?, ?, ?)',
    args: [run.job, run.started_at, run.finished_at, run.ok ? 1 : 0, JSON.stringify(run.steps)],
  });
  await db.execute({
    sql: 'DELETE FROM health_sync_runs WHERE job = ? AND id NOT IN (SELECT id FROM health_sync_runs WHERE job = ? ORDER BY id DESC LIMIT ?)',
    args: [run.job, run.job, KEEP_RUNS],
  });
}

export async function latest_sync_run(db: Client, job: string): Promise<SyncRun | null> {
  await ensure(db);
  const r = await db.execute({ sql: 'SELECT * FROM health_sync_runs WHERE job = ? ORDER BY id DESC LIMIT 1', args: [job] });
  const row = r.rows[0];
  if (!row) return null;
  return {
    job: String(row.job),
    started_at: Number(row.started_at),
    finished_at: Number(row.finished_at),
    ok: Number(row.ok) === 1,
    steps: JSON.parse(String(row.steps_json)) as SyncStep[],
  };
}

export interface SyncHealth {
  /** warning: every problem was partial, so the data itself arrived. */
  level: 'ok' | 'warning' | 'problem' | 'late' | 'never';
  message: string;
  /** For a warning: what was missing, shown only when asked for. */
  details?: string;
}

const mt_time = (s: number) => new Date(s * 1000).toLocaleString('en-US', {
  timeZone: 'America/Denver', weekday: 'short', hour: 'numeric', minute: '2-digit',
});

/**
 * The job name for a COROS pull outside the daily job: Sync now, and the
 * pulls when the Coach page opens or a session starts.
 */
export const COROS_JOB = 'coros';

/**
 * One line for the page. Late beats failed: a job that stopped running is the
 * bigger problem. When a COROS pull ran after the daily job (`coros_run`), its
 * result replaces the daily job's COROS step, so a later good pull clears a
 * midday failure and a later failed pull is shown. Lateness still follows the
 * daily job alone, since only it syncs Oura and computes trends. When every
 * problem is partial (the data was saved, some extras were not), the level is
 * a warning, not a problem.
 */
export function sync_health(run: SyncRun | null, now_s: number, coros_run: SyncRun | null = null): SyncHealth {
  if (!run) return { level: 'never', message: 'Daily sync has not run yet. It runs each day at noon Mountain Time.' };
  const hours = Math.floor((now_s - run.finished_at) / 3600);
  if (hours >= STALE_AFTER_HOURS) {
    return { level: 'late', message: `Daily sync last ran ${hours} hours ago (${mt_time(run.finished_at)}). It should run every day around midday.` };
  }
  const daily_coros = run.steps.find(s => s.step === 'coros');
  const later = coros_run && coros_run.finished_at > run.finished_at ? coros_run : null;
  const later_coros = later?.steps.find(s => s.step === 'coros');
  const steps = later && later_coros
    ? run.steps.map(s => (s.step === 'coros' ? { ...later_coros, step: `coros (${mt_time(later.finished_at)})` } : s))
    : run.steps;
  const failed = steps.filter(s => !s.ok);
  const listed = failed.map(s => `${s.step}: ${s.detail}`).join('; ');
  if (failed.length > 0 && failed.every(s => s.partial)) {
    return { level: 'warning', message: `Daily sync ran ${mt_time(run.finished_at)}. Data saved; a few COROS details were missing.`, details: listed };
  }
  if (failed.length > 0) {
    return { level: 'problem', message: `Daily sync ran ${mt_time(run.finished_at)} with problems: ${listed}` };
  }
  const recovered = later && later_coros?.ok && daily_coros && !daily_coros.ok ? ` COROS synced again ${mt_time(later.finished_at)}.` : '';
  return { level: 'ok', message: `Daily sync ran ${mt_time(run.finished_at)}.${recovered}` };
}

/** Run one step; an exception becomes a failed step instead of stopping the others. */
export async function run_step(step: string, fn: () => Promise<Omit<SyncStep, 'step'>>): Promise<SyncStep> {
  try {
    return { step, ...(await fn()) };
  } catch (err) {
    return { step, ok: false, detail: err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300) };
  }
}
