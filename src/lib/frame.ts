/**
 * The Mr Bear photo frame's daily facts (GET /api/frame/today).
 * Plain text, one fact per line, fields separated by a TAB. A line is left out
 * when its data is missing. Pure: data in, lines out. The post and story lines
 * come last, so the older lines keep their places.
 *
 * Only these facts leave the app. Never add weight, back pain or coach chat:
 * visitors can see the frame.
 */

import { RIDE_DAY_SPORT_TYPES } from '@/lib/coros/classify';
import { primary_sleep } from '@/lib/health/oura-derive';
import { collect_image_candidates } from '@/lib/story_image';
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

interface DatedPost {
  year: number;
  local_date: string;
  title: string;
}

/** Posts from today's month and day in past years, newest year first, at most 10. */
function on_this_day_posts<T extends DatedPost>(posts: T[], today: string): T[] {
  const this_year = Number(today.slice(0, 4));
  return posts
    .filter(p => p.year < this_year && field(p.title))
    .sort((a, b) => b.local_date.localeCompare(a.local_date))
    .slice(0, MAX_ON_THIS_DAY);
}

export function on_this_day_lines(posts: DatedPost[], today: string): string[] {
  return on_this_day_posts(posts, today).map(p => `onthisday\t${p.year}\t${field(p.title)}`);
}

export const MAX_SUMMARY_CHARS = 300;
export const MAX_STORY_CHARS = 600;

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  ndash: '–', mdash: '—', hellip: '…',
};

/** One pass, so "&amp;lt;" becomes "&lt;", not "<". Unknown entities are kept as written. */
function decode_entities(text: string): string {
  return text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

const BLOCK_TAG = /<\/?(?:p|br|hr|div|section|article|blockquote|pre|ul|ol|li|h[1-6]|figure|figcaption|img|table|tr|td|th)\b[^>]*>/gi;

/**
 * HTML to one line of plain text, entities decoded. Block tags become spaces;
 * inline tags (links, emphasis) vanish, so "<a>Missoula</a>," stays "Missoula,".
 */
const plain_text = (html: string) => squash(decode_entities(html.replace(BLOCK_TAG, ' ').replace(/<[^>]*>/g, '')));

/** Cut at a word boundary and mark the cut, staying within max characters. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${(cut.replace(/\s+\S*$/, '') || cut).trimEnd()}…`;
}

/** Whole sentences, at most `limit` of them, within max characters; a word-boundary cut if even one is too long. */
function sentences(text: string, max: number, limit = Infinity): string {
  const ends = [...text.matchAll(/[.!?]+["'”’)\]]*(?=\s|$)/g)].map(m => (m.index ?? 0) + m[0].length);
  const fitting = ends.filter(end => end <= max).slice(0, limit);
  if (fitting.length > 0) return text.slice(0, fitting[fitting.length - 1]);
  return clip(text, max);
}

/**
 * The post's subtitle, or else the first 1 or 2 sentences of its first
 * paragraph with text, at most 300 characters. Empty when neither is stored.
 */
export function post_summary(subtitle: string | null | undefined, content_html: string | null | undefined): string {
  const sub = squash(decode_entities(subtitle ?? ''));
  if (sub) return clip(sub, MAX_SUMMARY_CHARS);
  for (const m of (content_html ?? '').matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const text = plain_text(m[1]);
    if (text) return sentences(text, MAX_SUMMARY_CHARS, 2);
  }
  return '';
}

/**
 * The first renderable image in the stored post body, as a full https URL.
 * The cover image itself is not stored, so this is the body's first image
 * (the same images the story feature picks from). Empty when there is none.
 */
export function post_image_url(content_html: string | null | undefined): string {
  for (const src of collect_image_candidates([{ content_html }])) {
    const url = decode_entities(src).trim();
    const full = url.startsWith('//') ? `https:${url}` : url;
    if (/^https:\/\//i.test(full)) return full;
  }
  return '';
}

/** One post line per on-this-day post, in the same order as the onthisday lines. */
export function post_lines(
  posts: Array<DatedPost & { url: string; subtitle: string | null; content_html: string | null }>,
  today: string,
): string[] {
  return on_this_day_posts(posts, today).map(p => [
    'post',
    String(p.year),
    field(p.title),
    field(p.url),
    field(post_image_url(p.content_html)),
    field(post_summary(p.subtitle, p.content_html)),
  ].join('\t'));
}

/** The saved "looking back" story as plain text, without its title, at most 600 characters. */
export function story_line(content: string | null | undefined): string | null {
  const text = plain_text((content ?? '').replace(/<h2[^>]*>[\s\S]*?<\/h2>/i, ' '));
  if (!text) return null;
  return `story\t${field(sentences(text, MAX_STORY_CHARS))}`;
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
