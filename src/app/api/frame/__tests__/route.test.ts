import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { ScoreRow } from '@/lib/health/scorecard';

const get_posts_on_date = vi.fn();
const get_wellness_cache = vi.fn();
const get_story_by_date = vi.fn();
const get_coros_activities = vi.fn();
const load_scorecard = vi.fn();
vi.mock('@/lib/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db')>();
  return {
    get_client: () => ({}),
    get_post_url: actual.get_post_url,
    get_posts_on_date: (...a: unknown[]) => get_posts_on_date(...a),
    get_wellness_cache: (...a: unknown[]) => get_wellness_cache(...a),
    get_story_by_date: (...a: unknown[]) => get_story_by_date(...a),
  };
});
vi.mock('@/lib/coros/data', () => ({ get_coros_activities: (...a: unknown[]) => get_coros_activities(...a) }));
vi.mock('@/lib/health/scorecard-data', () => ({ load_scorecard: (...a: unknown[]) => load_scorecard(...a) }));

const getToken = vi.fn();
vi.mock('next-auth/jwt', () => ({ getToken: (...a: unknown[]) => getToken(...a) }));

// Claude is never called here: summaries come from this stand-in
const post_summaries = vi.fn();
vi.mock('@/lib/post_summary', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/post_summary')>()),
  post_summaries: (...a: unknown[]) => post_summaries(...a),
}));

// after() needs a live request scope; collect its work and run it by hand
const after_work: Array<() => Promise<void>> = [];
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (fn: () => Promise<void>) => { after_work.push(fn); },
}));
const run_after = async () => { for (const fn of after_work.splice(0)) await fn(); };

const SUMMARIES: Record<string, string> = {
  '5678.mud-mayhem': 'It rained so hard on the ridge that the trail turned to soup. My derailleur gave up halfway, so I walked the last mile.',
  '1234.old-one': 'We hit snow on the pass and turned back before dark.',
};

import { GET, dynamic } from '@/app/api/frame/today/route';
import { proxy } from '@/proxy';

const URL_ = 'https://8i11.vercel.app/api/frame/today';
const request = (authorization?: string, url = URL_) =>
  new NextRequest(url, { headers: authorization ? { authorization } : {} });

const row = (key: ScoreRow['key'], status: ScoreRow['status'], value = '-'): ScoreRow =>
  ({ key, label: key, value, target: '-', status });

const IMAGE = 'https://substackcdn.com/image/fetch/w_1456,c_limit/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fmud.jpeg';

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-02T19:00:00Z')); // noon in Missoula
  vi.stubEnv('FRAME_SECRET', 's3cret');
  get_posts_on_date.mockResolvedValue([
    // No subtitle stored and no image in the body
    { post_id: '1234.old-one', year: 2016, local_date: '2016-12-02', title: 'Old one', subtitle: null, content_html: '<p>Snow on the pass. We turned back.</p>' },
    // Subtitle stored, image first in the body
    {
      post_id: '5678.mud-mayhem', year: 2019, local_date: '2019-12-02', title: 'Mud, Mayhem and a Broken Derailleur', subtitle: 'A wet day on the ridge',
      content_html: `<div class="captioned-image-container"><figure><img src="${IMAGE}" alt=""></figure></div><p>It rained.</p>`,
    },
  ]);
  get_coros_activities.mockResolvedValue([
    { sport_type: 204, distance_m: 16093.44, ascent_m: 400 },
    { sport_type: 200, distance_m: 13196.42, ascent_m: 240.08 },
    { sport_type: 402, distance_m: null, ascent_m: null, exercises: ['Squat'] },
  ]);
  get_wellness_cache.mockResolvedValue({
    readiness_score: 86,
    sleep_detail: [{ type: 'long_sleep', total_sleep_duration: 27660 }],
  });
  load_scorecard.mockResolvedValue({
    week_start: '2026-11-30', week_end: '2026-12-06', today: '2026-12-02',
    rows: [
      row('ride_time', 'on_track', '3h 10m'), row('ride_days', 'done'), row('sleep', 'on_track', '7h 50m avg'),
      row('hrv', 'on_track'), row('resting_hr', 'missed'), row('weight', 'missed', '196.4 lb'),
      row('heavy', 'to_do'), row('intervals', 'to_do'), row('mobility', 'no_data'),
    ],
  });
  get_story_by_date.mockResolvedValue({
    id: 'abc12345', date_key: '12-02', content: '<h2>Wet Wheels</h2><p>December 2nd keeps bringing rain.</p>\n<p>In 2019 the derailleur gave up.</p>',
  });
  post_summaries.mockImplementation(async (posts: Array<{ post_id: string }>) => ({
    summaries: new Map(posts.map(p => [p.post_id, SUMMARIES[p.post_id]])),
    pending: Promise.resolve(),
  }));
  after_work.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  getToken.mockReset();
});

const EXISTING = [
  'onthisday\t2019\tMud, Mayhem and a Broken Derailleur',
  'onthisday\t2016\tOld one',
  'ride\t18.2\t2100',
  'sleep\t7h 41m\t86',
  'week\t4\t6\t2',
];

describe('GET /api/frame/today', () => {
  it('is never cached', () => {
    expect(dynamic).toBe('force-dynamic');
  });

  it('answers 401 with no body for a missing or wrong secret, and reads nothing', async () => {
    for (const auth of [undefined, 'Bearer nope', 's3cret', 'Basic s3cret']) {
      const res = await GET(request(auth));
      expect(res.status).toBe(401);
      expect(await res.text()).toBe('');
    }
    expect(get_posts_on_date).not.toHaveBeenCalled();
    expect(get_story_by_date).not.toHaveBeenCalled();
    expect(post_summaries).not.toHaveBeenCalled();
    expect(after_work).toHaveLength(0);
  });

  it('answers 401 when FRAME_SECRET is unset, whatever is sent', async () => {
    vi.stubEnv('FRAME_SECRET', '');
    for (const auth of ['Bearer ', 'Bearer undefined', 'Bearer s3cret']) {
      expect((await GET(request(auth))).status).toBe(401);
    }
  });

  it('answers today\'s facts: the existing lines unchanged, then post and story lines', async () => {
    const res = await GET(request('Bearer s3cret'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toBe([
      ...EXISTING,
      `post\t2019\tMud, Mayhem and a Broken Derailleur\thttps://8i11.substack.com/p/mud-mayhem\t${IMAGE}\t${SUMMARIES['5678.mud-mayhem']}`,
      `post\t2016\tOld one\thttps://8i11.substack.com/p/old-one\t\t${SUMMARIES['1234.old-one']}`,
      'story\tDecember 2nd keeps bringing rain. In 2019 the derailleur gave up.',
    ].join('\n'));
    expect(get_posts_on_date).toHaveBeenCalledWith(12, 2);
    expect(get_story_by_date).toHaveBeenCalledWith('12-02');
    expect(get_coros_activities).toHaveBeenCalledWith({}, '2026-12-01', '2026-12-01');
    expect(get_wellness_cache).toHaveBeenCalledWith('2026-12-02');
    expect(load_scorecard).toHaveBeenCalledWith('2026-12-02');
  });

  it('asks for summaries of the shown posts only, waiting a bounded time', async () => {
    get_posts_on_date.mockResolvedValueOnce([
      ...(await get_posts_on_date()),
      { post_id: 'this-year', year: 2026, local_date: '2026-12-02', title: 'This year', subtitle: null, content_html: null },
    ]);
    await GET(request('Bearer s3cret'));
    const [posts, options] = post_summaries.mock.calls[0];
    expect(posts.map((p: { post_id: string }) => p.post_id)).toEqual(['5678.mud-mayhem', '1234.old-one']);
    expect(options).toEqual({ wait_ms: 20_000 });
  });

  it('after answering, finishes today\'s summaries and writes tomorrow\'s', async () => {
    let finished = false;
    post_summaries.mockImplementationOnce(async (posts: Array<{ post_id: string }>) => ({
      summaries: new Map(posts.map(p => [p.post_id, 'Fallback for now.'])),
      pending: new Promise<void>(resolve => setTimeout(() => { finished = true; resolve(); }, 1)),
    }));
    await GET(request('Bearer s3cret'));
    expect(post_summaries).toHaveBeenCalledTimes(1);
    await run_after();
    expect(finished).toBe(true);
    expect(get_posts_on_date).toHaveBeenLastCalledWith(12, 3);
    expect(post_summaries).toHaveBeenCalledTimes(2);
    expect(post_summaries.mock.calls[1]).toHaveLength(1);
  });

  it('falls back to the post\'s own text when summaries can\'t be had', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    post_summaries.mockRejectedValue(new Error('db down'));
    const body = await (await GET(request('Bearer s3cret'))).text();
    const summary = (year: string) => body.split('\n').find(l => l.startsWith(`post\t${year}`))!.split('\t')[5];
    expect(summary('2019')).toBe('It rained.');
    expect(summary('2016')).toBe('Snow on the pass. We turned back.');
    await run_after(); // tomorrow's failure is logged, never thrown
  });

  it('uses the Mountain Time date late in the evening, when UTC is already tomorrow', async () => {
    vi.setSystemTime(new Date('2026-12-03T05:30:00Z')); // 10:30pm Dec 2 in Missoula
    await GET(request('Bearer s3cret'));
    expect(get_posts_on_date).toHaveBeenCalledWith(12, 2);
    expect(get_story_by_date).toHaveBeenCalledWith('12-02');
  });

  it('sends no onthisday, post or story lines on a date with no posts and no story', async () => {
    get_posts_on_date.mockResolvedValue([]);
    get_story_by_date.mockResolvedValue(null);
    const body = await (await GET(request('Bearer s3cret'))).text();
    expect(body).toBe(['ride\t18.2\t2100', 'sleep\t7h 41m\t86', 'week\t4\t6\t2'].join('\n'));
  });

  it('leaves the image field empty for a post with no image', async () => {
    const body = await (await GET(request('Bearer s3cret'))).text();
    const old_one = body.split('\n').find(l => l.startsWith('post\t2016'))!.split('\t');
    expect(old_one).toHaveLength(6);
    expect(old_one[4]).toBe('');
  });

  it('includes no private fields', async () => {
    const body = await (await GET(request('Bearer s3cret'))).text();
    for (const word of ['196', ' lb', 'weight', 'back pain', 'Squat', 'coach']) {
      expect(body).not.toContain(word);
    }
    for (const line of body.split('\n')) {
      expect(['onthisday', 'ride', 'sleep', 'week', 'post', 'story']).toContain(line.split('\t')[0]);
    }
  });

  it('leaves out lines whose data is missing', async () => {
    get_posts_on_date.mockResolvedValue([]);
    get_coros_activities.mockResolvedValue([]);
    get_wellness_cache.mockResolvedValue(null);
    load_scorecard.mockResolvedValue({ week_start: '', week_end: '', today: '', rows: [] });
    get_story_by_date.mockResolvedValue(null);
    const res = await GET(request('Bearer s3cret'));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
  });

  it('drops only the line whose source failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    get_coros_activities.mockRejectedValue(new Error('db down'));
    get_story_by_date.mockRejectedValue(new Error('db down'));
    const body = await (await GET(request('Bearer s3cret'))).text();
    expect(body).not.toContain('ride');
    expect(body).not.toContain('story');
    expect(body).toContain('sleep\t7h 41m\t86');
    expect(body).toContain('post\t2019');
  });
});

describe('proxy and the frame path', () => {
  it('answers a bare 401 without the secret, never the login page', async () => {
    const res = await proxy(request());
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('');
    expect(getToken).not.toHaveBeenCalled();
  });

  it('lets the frame through with the secret and no session', async () => {
    const res = await proxy(request('Bearer s3cret'));
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(getToken).not.toHaveBeenCalled();
  });

  it('opens only the exact path', async () => {
    getToken.mockResolvedValue(null);
    for (const url of [`${URL_}/x`, 'https://8i11.vercel.app/api/frame', 'https://8i11.vercel.app/api/coaching/scorecard']) {
      const res = await proxy(request('Bearer s3cret', url));
      expect(res.status).toBe(307);
      expect(new URL(res.headers.get('location') ?? '').pathname).toBe('/login');
    }
  });
});
