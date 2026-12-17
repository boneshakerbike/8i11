import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createClient } from '@libsql/client';

const getToken = vi.fn();
const db = createClient({ url: ':memory:' });

vi.mock('next-auth/jwt', () => ({ getToken: (...a: unknown[]) => getToken(...a) }));
vi.mock('@/lib/db', () => ({ get_client: () => db }));
vi.mock('@/lib/coaching/day', async importActual => ({
  ...(await importActual<typeof import('@/lib/coaching/day')>()),
  mt_date_str: () => '2026-12-17',
}));

import { DELETE, GET, POST } from '@/app/api/coaching/strength/route';
import { ensure_strength_log } from '@/lib/coaching/strength-log';
import { save_coros_activities, save_strength_laps } from '@/lib/coros/data';
import { OWNER_SIGN_IN_HINT } from '@/lib/owner';

const URL = 'https://8i11.vercel.app/api/coaching/strength';
const send = (method: 'POST' | 'DELETE', date: unknown) => new NextRequest(URL, { method, body: JSON.stringify({ date }) });

describe('/api/coaching/strength', () => {
  beforeEach(async () => {
    getToken.mockReset();
    await ensure_strength_log(db);
    await db.execute('DELETE FROM strength_log');
  });

  it('refuses anyone but the owner', async () => {
    getToken.mockResolvedValue({ provider: 'guest-pin', sub: 'guest' });
    for (const res of [await GET(new NextRequest(URL)), await POST(send('POST', '2026-12-15')), await DELETE(send('DELETE', '2026-12-15'))]) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: OWNER_SIGN_IN_HINT });
    }
  });

  it('lists this week so far, logs and removes a day, and shows a COROS heavy day as done', async () => {
    getToken.mockResolvedValue({ provider: 'github', login: 'boneshakerbike' });
    // A made-up heavy session on Monday
    await save_coros_activities(db, [{
      label_id: '300000000000000001', sport_type: 402, sport_name: 'Strength', date: '2026-12-14', start_ts: 1765700000,
      end_ts: null, duration_s: 2400, distance_m: null, sets: 8, avg_hr: null, calories: null, avg_speed_kmh: null, location: null,
    }]);
    await save_strength_laps(db, '300000000000000001', { exercises: ['Goblet Squat'], working_sets: 8, loaded_sets: 6 });

    const logged = await (await POST(send('POST', '2026-12-16'))).json();
    expect(logged.days).toEqual([
      { date: '2026-12-14', logged: false, coros_heavy: true },
      { date: '2026-12-15', logged: false, coros_heavy: false },
      { date: '2026-12-16', logged: true, coros_heavy: false },
      { date: '2026-12-17', logged: false, coros_heavy: false },
    ]);
    expect((await (await GET(new NextRequest(URL))).json()).days[2].logged).toBe(true);

    const removed = await (await DELETE(send('DELETE', '2026-12-16'))).json();
    expect(removed.days[2].logged).toBe(false);
  });

  it('refuses a day in the future or too far back', async () => {
    getToken.mockResolvedValue({ provider: 'github', login: 'boneshakerbike' });
    for (const date of ['2026-12-18', '2026-12-01', 'yesterday']) {
      expect((await POST(send('POST', date))).status).toBe(400);
    }
  });
});
