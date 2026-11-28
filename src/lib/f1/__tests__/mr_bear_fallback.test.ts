/**
 * Mr Bear ranks from saved qualifying results first, and reports an honest
 * error (no invented data) when there is nothing to rank from.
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

describe('Mr Bear with Jolpica unreachable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('blocked'); }));
  });

  it('ranks from saved qualifying results and still picks without the driver list', async () => {
    get_cached_results.mockImplementation(async (_s: number, r: number, st: string) =>
      r === 21 && st === 'qualifying' ? quali(['russell', 'norris', 'piastri', 'leclerc']) : null);
    await expect(get_qualifying_ranking(2026, 22)).resolves.toEqual(['russell', 'norris', 'piastri', 'leclerc']);
    const picks = await generate_picks(2026, 22, 'qualifying');
    expect([picks.p1, picks.p2, picks.p3]).toEqual(['russell', 'norris', 'piastri']);
  });

  it('reports an honest error when there is no data at all', async () => {
    get_cached_results.mockResolvedValue(null);
    await expect(generate_picks(2026, 22, 'qualifying')).rejects.toThrow('Not enough data');
  });
});
