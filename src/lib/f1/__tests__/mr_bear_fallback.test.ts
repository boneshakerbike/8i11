/**
 * Mr Bear must still pick when Jolpica is down: saved qualifying results
 * first, then the built-in grid.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const get_cached_results = vi.fn();
vi.mock('../db', () => ({ get_cached_results, get_scratched_drivers: vi.fn(async () => []) }));
vi.mock('../cache', () => ({ get_drivers: vi.fn(async () => { throw new Error('down'); }) }));
vi.mock('@/lib/db', () => ({ get_mr_bear_rookies: vi.fn(async () => []) }));

const { get_qualifying_ranking, generate_picks } = await import('../mr_bear');

const quali = (ids: string[]) => ({
  results: ids.map((driver_id, i) => ({ driver_id, position: i + 1 })),
});

describe('Mr Bear with Jolpica down', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('blocked'); }));
  });

  it('ranks from saved qualifying results', async () => {
    get_cached_results.mockImplementation(async (_s: number, r: number) =>
      r === 21 ? quali(['russell', 'norris', 'piastri']) : null);
    await expect(get_qualifying_ranking(2026, 22)).resolves.toEqual(['russell', 'norris', 'piastri']);
  });

  it('falls back to the built-in grid and still makes picks', async () => {
    get_cached_results.mockResolvedValue(null);
    const picks = await generate_picks(2026, 22, 'qualifying');
    expect(picks.p1).toBe('norris');
    expect(new Set([picks.p1, picks.p2, picks.p3]).size).toBe(3);
  });
});
