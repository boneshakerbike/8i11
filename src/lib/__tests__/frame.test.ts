import { describe, expect, it } from 'vitest';
import { is_frame_authorized, FRAME_PATH } from '@/lib/frame_auth';
import {
  MAX_ON_THIS_DAY, MAX_STORY_CHARS, MAX_SUMMARY_CHARS, on_this_day_lines, post_image_url, post_lines, post_summary,
  ride_line, sleep_line, story_line, week_line,
} from '@/lib/frame';

describe('is_frame_authorized', () => {
  it('accepts the exact bearer secret', () => {
    expect(is_frame_authorized('Bearer s3cret', 's3cret')).toBe(true);
  });

  it('ignores whitespace pasted around the stored secret', () => {
    expect(is_frame_authorized('Bearer s3cret', 's3cret\n')).toBe(true);
  });

  it('rejects a missing or wrong header', () => {
    expect(is_frame_authorized(null, 's3cret')).toBe(false);
    expect(is_frame_authorized('', 's3cret')).toBe(false);
    expect(is_frame_authorized('Bearer nope', 's3cret')).toBe(false);
    expect(is_frame_authorized('Bearer s3cret2', 's3cret')).toBe(false);
    expect(is_frame_authorized('Bearer s3cre', 's3cret')).toBe(false);
    expect(is_frame_authorized('s3cret', 's3cret')).toBe(false);
  });

  it('fails closed when the secret is unset', () => {
    expect(is_frame_authorized('Bearer undefined', undefined)).toBe(false);
    expect(is_frame_authorized('Bearer ', '')).toBe(false);
    expect(is_frame_authorized('Bearer ', '  ')).toBe(false);
  });

  it('opens exactly one path', () => {
    expect(FRAME_PATH).toBe('/api/frame/today');
  });
});

describe('on_this_day_lines', () => {
  const post = (local_date: string, title: string) => ({ year: Number(local_date.slice(0, 4)), local_date, title });

  it('lists past years only, newest year first', () => {
    const lines = on_this_day_lines([
      post('2016-12-02', 'Old one'),
      post('2026-12-02', 'Published today'),
      post('2019-12-02', 'Mud, Mayhem and a Broken Derailleur'),
    ], '2026-12-02');
    expect(lines).toEqual([
      'onthisday\t2019\tMud, Mayhem and a Broken Derailleur',
      'onthisday\t2016\tOld one',
    ]);
  });

  it('stops at 10', () => {
    const posts = Array.from({ length: 14 }, (_, i) => post(`${2005 + i}-12-02`, `Post ${i}`));
    const lines = on_this_day_lines(posts, '2026-12-02');
    expect(lines).toHaveLength(MAX_ON_THIS_DAY);
    expect(lines[0]).toBe('onthisday\t2018\tPost 13');
  });

  it('keeps tabs and line breaks out of a title, and skips an empty one', () => {
    expect(on_this_day_lines([post('2020-12-02', 'A\ttab\nand a break'), post('2021-12-02', ' \t ')], '2026-12-02'))
      .toEqual(['onthisday\t2020\tA tab and a break']);
  });
});

describe('ride_line', () => {
  it('adds up yesterday\'s rides: miles with one decimal, whole feet', () => {
    expect(ride_line([
      { sport_type: 204, distance_m: 16093.44, ascent_m: 400 },
      { sport_type: 200, distance_m: 13196.42, ascent_m: 240.08 },
    ])).toBe('ride\t18.2\t2100');
  });

  it('ignores activities that are not rides', () => {
    expect(ride_line([
      { sport_type: 204, distance_m: 8046.72, ascent_m: 100 },
      { sport_type: 900, distance_m: 5000, ascent_m: 50 },
      { sport_type: 402, distance_m: null, ascent_m: null },
    ])).toBe('ride\t5.0\t328');
  });

  it('leaves feet empty when any ride has no climbing figure (custom e-MTB)', () => {
    expect(ride_line([{ sport_type: 9806, distance_m: 20000, ascent_m: null }])).toBe('ride\t12.4\t');
    expect(ride_line([
      { sport_type: 204, distance_m: 10000, ascent_m: 300 },
      { sport_type: 9806, distance_m: 10000, ascent_m: null },
    ])).toBe('ride\t12.4\t');
  });

  it('is left out with no rides', () => {
    expect(ride_line([])).toBeNull();
    expect(ride_line([{ sport_type: 402, distance_m: null, ascent_m: null }])).toBeNull();
  });
});

describe('sleep_line', () => {
  const night = { type: 'long_sleep', total_sleep_duration: 27660 };
  const nap = { type: 'sleep', total_sleep_duration: 40000 };

  it('reads the night, never a nap, with the readiness score', () => {
    expect(sleep_line([nap, night], 86)).toBe('sleep\t7h 41m\t86');
  });

  it('pads minutes under 10', () => {
    expect(sleep_line([{ type: 'long_sleep', total_sleep_duration: 25500 }], 70)).toBe('sleep\t7h 05m\t70');
  });

  it('leaves readiness empty when Oura has none', () => {
    expect(sleep_line([night], null)).toBe('sleep\t7h 41m\t');
  });

  it('is left out when last night is not uploaded yet', () => {
    expect(sleep_line(null, 86)).toBeNull();
    expect(sleep_line([], 86)).toBeNull();
  });
});

describe('week_line', () => {
  it('gives on track, total and still to do', () => {
    expect(week_line({ ok: 4, judged: 6, to_do: 2 })).toBe('week\t4\t6\t2');
  });

  it('is left out with nothing to report', () => {
    expect(week_line({ ok: 0, judged: 0, to_do: 0 })).toBeNull();
  });
});

describe('post_summary', () => {
  it('uses the stored subtitle, decoded and on one line', () => {
    expect(post_summary('Mud &amp; mayhem\non  the ridge', '<p>Body text.</p>')).toBe('Mud & mayhem on the ridge');
  });

  it('falls back to the first 1 or 2 sentences of the first paragraph with text', () => {
    const html = '<p><img src="https://substackcdn.com/image/fetch/a.jpg"></p>'
      + '<p>It rained all night. The trail held up&#8217;s fine! Then we <a href="x">rode</a> home. More.</p><p>Later.</p>';
    expect(post_summary(null, html)).toBe('It rained all night. The trail held up’s fine!');
  });

  it('keeps one sentence when two would pass 300 characters', () => {
    const one = `${'a'.repeat(200)}.`;
    expect(post_summary('', `<p>${one} ${'b'.repeat(150)}.</p>`)).toBe(one);
  });

  it('cuts at a word within 300 characters when one sentence is too long', () => {
    const summary = post_summary(null, `<p>${'word '.repeat(100)}</p>`);
    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
    expect(summary.endsWith('word…')).toBe(true);
  });

  it('caps a long subtitle at 300 characters', () => {
    expect(post_summary('x '.repeat(400), null).length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
  });

  it('is empty when nothing is stored', () => {
    expect(post_summary(null, null)).toBe('');
    expect(post_summary('  ', '<p> </p><figure><img src="https://x.com/a.jpg"></figure>')).toBe('');
  });
});

describe('post_image_url', () => {
  it('gives the first renderable body image as a full https URL', () => {
    const html = '<p><img src="https://example.com/pixel.gif"></p>'
      + '<img src="https://substackcdn.com/image/fetch/w_1456,c_limit/https%3A%2F%2Fa.jpeg?x=1&amp;y=2">'
      + '<img src="https://substackcdn.com/image/fetch/second.jpg">';
    expect(post_image_url(html)).toBe('https://substackcdn.com/image/fetch/w_1456,c_limit/https%3A%2F%2Fa.jpeg?x=1&y=2');
  });

  it('completes a protocol-relative URL and skips plain http', () => {
    expect(post_image_url('<img src="http://old.example.com/a.jpg"><img src="//cdn.example.com/b.png">')).toBe('https://cdn.example.com/b.png');
  });

  it('is empty for a post with no image', () => {
    expect(post_image_url('<p>Just words.</p>')).toBe('');
    expect(post_image_url(null)).toBe('');
  });
});

describe('post_lines', () => {
  const post = (local_date: string, extra: Partial<{ title: string; subtitle: string | null; content_html: string | null }> = {}) => ({
    year: Number(local_date.slice(0, 4)),
    local_date,
    title: 'Title',
    url: `https://8i11.substack.com/p/${local_date}`,
    subtitle: null,
    content_html: null,
    ...extra,
  });

  it('gives year, title, url, image and summary per post, in the onthisday order', () => {
    const posts = [
      post('2016-12-02', { title: 'Old\tone', content_html: '<p>First.</p>' }),
      post('2026-12-02'),
      post('2019-12-02', { subtitle: 'A sub', content_html: '<img src="https://substackcdn.com/image/fetch/c.jpg">' }),
    ];
    expect(post_lines(posts, '2026-12-02')).toEqual([
      'post\t2019\tTitle\thttps://8i11.substack.com/p/2019-12-02\thttps://substackcdn.com/image/fetch/c.jpg\tA sub',
      'post\t2016\tOld one\thttps://8i11.substack.com/p/2016-12-02\t\tFirst.',
    ]);
    expect(on_this_day_lines(posts, '2026-12-02')).toEqual(['onthisday\t2019\tTitle', 'onthisday\t2016\tOld one']);
  });

  it('keeps every field free of tabs and line breaks', () => {
    const [line] = post_lines([post('2020-12-02', { subtitle: 'two\tparts\r\nhere' })], '2026-12-02');
    expect(line.split('\t')).toHaveLength(6);
    expect(line).not.toMatch(/[\r\n]/);
  });
});

describe('story_line', () => {
  const story = '<h2>Mo Comes Around the Bend</h2><p>December 6th has a way of showing up.</p>\n<p>Back in 2004 I rode <a href="https://8i11.substack.com/p/x">to work</a> &amp; back.</p>';

  it('gives the story text without its title, on one line', () => {
    expect(story_line(story)).toBe('story\tDecember 6th has a way of showing up. Back in 2004 I rode to work & back.');
  });

  it('leaves no space before punctuation after a link', () => {
    expect(story_line('<p>Hunched over docs in <a href="x">Missoula</a>, <em>con</em>vinced.</p><p>Next.</p>'))
      .toBe('story\tHunched over docs in Missoula, convinced. Next.');
  });

  it('stops at a sentence within 600 characters', () => {
    const long = `<p>${'This is one sentence of the story. '.repeat(40)}</p>`;
    const line = story_line(long) ?? '';
    const text = line.split('\t')[1];
    expect(text.length).toBeLessThanOrEqual(MAX_STORY_CHARS);
    expect(text.endsWith('story.')).toBe(true);
  });

  it('is left out when there is no saved story', () => {
    expect(story_line(null)).toBeNull();
    expect(story_line('<h2>Only a title</h2>')).toBeNull();
  });
});
