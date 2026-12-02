import { describe, expect, it } from 'vitest';
import { is_frame_authorized, FRAME_PATH } from '@/lib/frame_auth';
import { MAX_ON_THIS_DAY, on_this_day_lines, ride_line, sleep_line, week_line } from '@/lib/frame';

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
