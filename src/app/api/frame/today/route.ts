/**
 * API route: GET /api/frame/today
 * Short daily facts for the Mr Bear photo frame, as plain text (src/lib/frame.ts):
 * on this day posts, yesterday's rides, last night's sleep, this week's scorecard,
 * then each post's link, image and summary, and today's saved story if any.
 * Auth: `Authorization: Bearer $FRAME_SECRET` (src/lib/frame_auth.ts). The proxy
 * lets only this path through on that header, and this route checks it again.
 * Database reads only, except post summaries: Claude writes each one once and
 * it is stored (src/lib/post_summary.ts). After answering, the route writes
 * tomorrow's, so the first request of a day doesn't wait for them. No Oura,
 * COROS or Substack calls, and no story is ever generated here.
 */

import { NextRequest, NextResponse, after } from 'next/server';
import { get_client, get_post_url, get_posts_on_date, get_story_by_date, get_wellness_cache } from '@/lib/db';
import { get_coros_activities } from '@/lib/coros/data';
import { load_scorecard } from '@/lib/health/scorecard-data';
import { scorecard_summary } from '@/lib/health/scorecard';
import { mt_date_str, shift_date } from '@/lib/coaching/day';
import { is_frame_authorized } from '@/lib/frame_auth';
import { on_this_day_lines, on_this_day_posts, post_lines, ride_line, sleep_line, story_line, week_line } from '@/lib/frame';
import { fallback_summary, post_summaries, SUMMARY_WAIT_MS } from '@/lib/post_summary';

export const dynamic = 'force-dynamic';
// The answer waits at most SUMMARY_WAIT_MS for new summaries; after() then
// finishes those and writes tomorrow's, which counts toward this limit too
export const maxDuration = 120;

/** One failed source drops its line instead of the whole answer. */
async function read<T>(name: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    console.error(`Frame: ${name} read failed:`, err);
    return null;
  }
}

const month_day = (date: string) => date.slice(5).split('-').map(Number);

/** Write and store summaries for tomorrow's posts that don't have one yet. */
async function prepare_tomorrow(today: string): Promise<void> {
  try {
    const tomorrow = shift_date(today, -1);
    const [month, day] = month_day(tomorrow);
    const posts = on_this_day_posts(await get_posts_on_date(month, day), tomorrow);
    await (await post_summaries(posts)).pending;
  } catch (err) {
    console.error('Frame: preparing tomorrow\'s summaries failed:', err);
  }
}

export async function GET(request: NextRequest) {
  if (!is_frame_authorized(request.headers.get('authorization'))) {
    return new NextResponse(null, { status: 401 });
  }

  const today = mt_date_str();
  const yesterday = shift_date(today, 1);
  const [month, day] = month_day(today);

  const [posts, activities, wellness, scorecard, story] = await Promise.all([
    read('onthisday', () => get_posts_on_date(month, day)),
    read('ride', () => get_coros_activities(get_client(), yesterday, yesterday)),
    // Oura files last night's sleep under today
    read('sleep', () => get_wellness_cache(today)),
    read('week', () => load_scorecard(today)),
    // Only a story already saved for today's month and day; none is ever generated here
    read('story', () => get_story_by_date(today.slice(5))),
  ]);

  const shown = on_this_day_posts(posts ?? [], today);
  const written = await read('summaries', () => post_summaries(shown, { wait_ms: SUMMARY_WAIT_MS }));
  // Summaries not ready in time are finished and stored after the answer is sent
  after(async () => {
    await written?.pending;
    await prepare_tomorrow(today);
  });

  const lines = [
    ...on_this_day_lines(shown, today),
    activities ? ride_line(activities) : null,
    wellness ? sleep_line(wellness.sleep_detail, wellness.readiness_score) : null,
    scorecard ? week_line(scorecard_summary(scorecard.rows)) : null,
    ...post_lines(shown.map(p => ({
      ...p,
      url: get_post_url(p.post_id),
      summary: written?.summaries.get(p.post_id) ?? fallback_summary(p).summary,
    })), today),
    story ? story_line(story.content) : null,
  ].filter((line): line is string => line != null);

  return new NextResponse(lines.join('\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
