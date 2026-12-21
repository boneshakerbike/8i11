import { describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { latest_sync_run, record_sync_run, run_step, sync_health, type SyncRun } from '@/lib/health/sync-runs';

// 2026-10-13 18:02 UTC = 12:02 Mountain (MDT)
const FINISHED = Date.UTC(2026, 9, 13, 18, 2) / 1000;
const run = (over: Partial<SyncRun> = {}): SyncRun => ({
  job: 'daily', started_at: FINISHED - 20, finished_at: FINISHED, ok: true,
  steps: [{ step: 'oura', ok: true, detail: '1 days synced' }, { step: 'coros', ok: true, detail: '7 days, 3 activities' }],
  ...over,
});

describe('sync_health', () => {
  it('says when it has never run', () => {
    expect(sync_health(null, FINISHED).level).toBe('never');
  });

  it('shows the Mountain Time of a good run', () => {
    expect(sync_health(run(), FINISHED + 3600)).toEqual({ level: 'ok', message: 'Daily sync ran Tue 12:02 PM.' });
  });

  it('names the failed step', () => {
    const h = sync_health(run({ ok: false, steps: [{ step: 'coros', ok: false, detail: 'COROS needs reconnecting' }] }), FINISHED + 60);
    expect(h).toEqual({ level: 'problem', message: 'Daily sync ran Tue 12:02 PM with problems: coros: COROS needs reconnecting' });
  });

  it('calls it a warning, with the specifics kept apart, when every problem is partial', () => {
    const h = sync_health(run({ ok: false, steps: [
      { step: 'oura', ok: true, detail: '1 days synced' },
      { step: 'coros', ok: false, partial: true, detail: '7 days, 17 activities; queryEvoLab recovery: rate limited' },
    ] }), FINISHED + 60);
    expect(h).toEqual({
      level: 'warning',
      message: 'Daily sync ran Tue 12:02 PM. Data saved; a few COROS details were missing.',
      details: 'coros: 7 days, 17 activities; queryEvoLab recovery: rate limited',
    });
  });

  it('stays a problem when any failed step saved nothing', () => {
    const h = sync_health(run({ ok: false, steps: [
      { step: 'oura', ok: false, detail: 'Oura token expired' },
      { step: 'coros', ok: false, partial: true, detail: '7 days, 17 activities; queryEvoLab recovery: rate limited' },
    ] }), FINISHED + 60);
    expect(h.level).toBe('problem');
  });

  describe('with a later COROS pull', () => {
    const failed_daily = run({ ok: false, steps: [
      { step: 'oura', ok: true, detail: '1 days synced' },
      { step: 'coros', ok: false, detail: 'coros: 0 days, 0 activities; querySportRecords: text returned but nothing parsed' },
    ] });
    // 2026-10-14 13:40 UTC = Wed 7:40 AM Mountain
    const LATER = Date.UTC(2026, 9, 14, 13, 40) / 1000;
    const coros = (ok: boolean, finished_at = LATER): SyncRun => ({
      job: 'coros', started_at: finished_at - 10, finished_at, ok,
      steps: [{ step: 'coros', ok, detail: ok ? '7 days, 3 activities' : 'COROS needs reconnecting' }],
    });

    it('clears a midday COROS failure once a later pull succeeds', () => {
      expect(sync_health(failed_daily, LATER + 60, coros(true))).toEqual({
        level: 'ok', message: 'Daily sync ran Tue 12:02 PM. COROS synced again Wed 7:40 AM.',
      });
    });

    it('shows a later failed pull in place of a good midday one', () => {
      expect(sync_health(run(), LATER + 60, coros(false))).toEqual({
        level: 'problem', message: 'Daily sync ran Tue 12:02 PM with problems: coros (Wed 7:40 AM): COROS needs reconnecting',
      });
    });

    it('keeps other failed steps', () => {
      const both = run({ ok: false, steps: [{ step: 'oura', ok: false, detail: 'Oura is not connected' }, failed_daily.steps[1]] });
      expect(sync_health(both, LATER + 60, coros(true))).toEqual({
        level: 'problem', message: 'Daily sync ran Tue 12:02 PM with problems: oura: Oura is not connected',
      });
    });

    it('ignores a pull from before the daily run', () => {
      expect(sync_health(failed_daily, LATER, coros(true, FINISHED - 3600)).level).toBe('problem');
      expect(sync_health(run(), FINISHED + 60, coros(false, FINISHED - 3600)).level).toBe('ok');
    });

    it('stays late when the daily job stopped, however fresh COROS is', () => {
      expect(sync_health(run(), FINISHED + 27 * 3600, coros(true, FINISHED + 26 * 3600)).level).toBe('late');
    });
  });

  it('calls a run older than 26 hours late, even if it was fine', () => {
    const h = sync_health(run(), FINISHED + 27 * 3600);
    expect(h.level).toBe('late');
    expect(h.message).toMatch(/27 hours ago/);
    expect(h.message).toMatch(/around midday/);
  });
});

describe('run log', () => {
  it('returns the newest run for a job', async () => {
    const db = createClient({ url: ':memory:' });
    expect(await latest_sync_run(db, 'daily')).toBeNull();
    await record_sync_run(db, run({ finished_at: 100 }));
    await record_sync_run(db, run({ finished_at: 200, ok: false }));
    expect(await latest_sync_run(db, 'daily')).toMatchObject({ finished_at: 200, ok: false });
  });
});

describe('run_step', () => {
  it('turns an exception into a failed step', async () => {
    const step = await run_step('oura', async () => { throw new Error('token expired'); });
    expect(step).toEqual({ step: 'oura', ok: false, detail: 'token expired' });
  });
});
