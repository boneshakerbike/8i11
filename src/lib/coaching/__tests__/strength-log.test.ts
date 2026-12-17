import { describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { get_logged_strength, log_heavy_strength, loggable_date, unlog_heavy_strength } from '@/lib/coaching/strength-log';
import { LOG_STRENGTH_TOOL, run_coach_tool, today_line } from '@/lib/coaching/coach-tools';

const TODAY = '2026-12-17'; // a Thursday

describe('loggable_date', () => {
  it('takes today and up to 7 days back', () => {
    expect(loggable_date(TODAY, TODAY)).toBe(TODAY);
    expect(loggable_date('2026-12-10', TODAY)).toBe('2026-12-10');
  });

  it('refuses the future, older days, impossible days and anything not YYYY-MM-DD', () => {
    for (const d of ['2026-12-18', '2026-12-09', '2026-02-30', '12/15/2026', '2026-12-1', '', null, 20261215]) {
      expect(loggable_date(d, TODAY)).toBeNull();
    }
  });
});

describe('strength log', () => {
  it('logs, lists and removes days', async () => {
    const db = createClient({ url: ':memory:' });
    await log_heavy_strength(db, '2026-12-15', 'button');
    await log_heavy_strength(db, '2026-12-14', 'coach');
    await log_heavy_strength(db, '2026-12-15', 'coach'); // twice keeps one
    expect(await get_logged_strength(db, '2026-12-14', TODAY)).toEqual(['2026-12-14', '2026-12-15']);
    expect(await get_logged_strength(db, '2026-12-15', TODAY)).toEqual(['2026-12-15']);

    expect(await unlog_heavy_strength(db, '2026-12-15')).toBe(true);
    expect(await unlog_heavy_strength(db, '2026-12-15')).toBe(false);
    expect(await get_logged_strength(db, '2026-12-14', TODAY)).toEqual(['2026-12-14']);
  });
});

describe('coach tool', () => {
  it('logs the day the coach names', async () => {
    const db = createClient({ url: ':memory:' });
    const outcome = await run_coach_tool(db, 'log_heavy_strength', { date: '2026-12-15' }, TODAY);
    expect(outcome).toEqual({ content: 'Logged heavy strength for Tue, Dec 15. The scorecard now counts it.', is_error: false, logged: '2026-12-15' });
    expect(await get_logged_strength(db, '2026-12-14', TODAY)).toEqual(['2026-12-15']);
  });

  it('returns an error the coach can read for a bad date or an unknown tool, and logs nothing', async () => {
    const db = createClient({ url: ':memory:' });
    expect(await run_coach_tool(db, 'log_heavy_strength', { date: '2026-12-25' }, TODAY)).toMatchObject({ is_error: true });
    expect(await run_coach_tool(db, 'log_heavy_strength', null, TODAY)).toMatchObject({ is_error: true });
    expect(await run_coach_tool(db, 'delete_everything', { date: TODAY }, TODAY)).toEqual({ content: 'Unknown tool: delete_everything', is_error: true });
    expect(await get_logged_strength(db, '2026-12-01', TODAY)).toEqual([]);
  });

  it('names today for the coach, and keeps the tool to one date field', () => {
    expect(today_line(TODAY)).toBe('Today is Thursday, 2026-12-17 (Mountain Time).');
    expect(LOG_STRENGTH_TOOL.input_schema).toMatchObject({ required: ['date'], additionalProperties: false });
  });
});
