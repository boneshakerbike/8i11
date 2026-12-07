/**
 * API route: GET /api/frame/today
 * Short daily facts for the Mr Bear photo frame, as plain text (src/lib/frame.ts):
 * on this day posts, yesterday's rides, last night's sleep, this week's scorecard,
 * then each post's link, image and summary, and today's saved story if any.
 * Auth: `Authorization: Bearer $FRAME_SECRET` (src/lib/frame_auth.ts). The proxy
 * lets only this path through on that header, and this route checks it again.
 * Database reads only: no Oura, COROS, Substack or Claude calls, so a line
 * appears once the app's own syncs have stored the data.
 */

import { NextRequest, NextResponse } from 'next/server';
import { get_client, get_post_url, get_posts_on_date, get_story_by_date, get_wellness_cache } from '@/lib/db';
import { get_coros_activities } from '@/lib/coros/data';
import { load_scorecard } from '@/lib/health/scorecard-data';
import { scorecard_summary } from '@/lib/health/scorecard';
import { mt_date_str, shift_date } from '@/lib/coaching/day';
import { is_frame_authorized } from '@/lib/frame_auth';
import { on_this_day_lines, post_lines, ride_line, sleep_line, story_line, week_line } from '@/lib/frame';

export const dynamic = 'force-dynamic';

/** One failed source drops its line instead of the whole answer. */
async function read<T>(name: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    console.error(`Frame: ${name} read failed:`, err);
    return null;
  }
}

export async function GET(request: NextRequest) {
  if (!is_frame_authorized(request.headers.get('authorization'))) {
    return new NextResponse(null, { status: 401 });
  }

  const today = mt_date_str();
  const yesterday = shift_date(today, 1);
  const [month, day] = today.slice(5).split('-').map(Number);

  const [posts, activities, wellness, scorecard, story] = await Promise.all([
    read('onthisday', () => get_posts_on_date(month, day)),
    read('ride', () => get_coros_activities(get_client(), yesterday, yesterday)),
    // Oura files last night's sleep under today
    read('sleep', () => get_wellness_cache(today)),
    read('week', () => load_scorecard(today)),
    // Only a story already saved for today's month and day; none is ever generated here
    read('story', () => get_story_by_date(today.slice(5))),
  ]);

  const lines = [
    ...on_this_day_lines(posts ?? [], today),
    activities ? ride_line(activities) : null,
    wellness ? sleep_line(wellness.sleep_detail, wellness.readiness_score) : null,
    scorecard ? week_line(scorecard_summary(scorecard.rows)) : null,
    ...post_lines((posts ?? []).map(p => ({ ...p, url: get_post_url(p.post_id) })), today),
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
