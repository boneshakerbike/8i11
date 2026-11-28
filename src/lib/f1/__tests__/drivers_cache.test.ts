/**
 * get_drivers: serve the saved list inside the refresh window, refresh after
 * it, and keep serving the saved list if a refresh fails.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { F1Driver } from '../types';

const fetch_drivers = vi.fn();
const get_cached_drivers = vi.fn();
const save_drivers = vi.fn();
const get_drivers_fetched_at = vi.fn();
const set_drivers_fetched_at = vi.fn();

vi.mock('../adapter', () => ({ get_f1_adapter: () => ({ fetch_drivers }) }));
vi.mock('../db', () => ({ get_cached_drivers, save_drivers, get_drivers_fetched_at, set_drivers_fetched_at }));

const { get_drivers } = await import('../cache');

const driver = (id: string, team: string): F1Driver => ({
  driver_id: id, code: id.slice(0, 3).toUpperCase(), given_name: id, family_name: id,
  constructor_id: team.toLowerCase(), constructor_name: team,
});
const HOUR = 60 * 60 * 1000;

describe('get_drivers', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => {}); });

  it('serves the saved list inside the refresh window without calling Jolpica', async () => {
    const cached = [driver('russell', 'Mercedes')];
    get_cached_drivers.mockResolvedValue(cached);
    get_drivers_fetched_at.mockResolvedValue(Date.now() - HOUR);

    await expect(get_drivers(2026)).resolves.toEqual(cached);
    expect(fetch_drivers).not.toHaveBeenCalled();
  });

  it('refreshes and saves after the window, or when never fetched', async () => {
    const fresh = [driver('russell', 'Mercedes'), driver('norris', 'McLaren')];
    get_cached_drivers.mockResolvedValue([driver('russell', 'Mercedes')]);
    get_drivers_fetched_at.mockResolvedValue(null);
    fetch_drivers.mockResolvedValue(fresh);

    await expect(get_drivers(2026)).resolves.toEqual(fresh);
    expect(save_drivers).toHaveBeenCalledWith(2026, fresh);
    expect(set_drivers_fetched_at).toHaveBeenCalled();
  });

  it('serves the saved list when a refresh fails', async () => {
    const cached = [driver('russell', 'Mercedes')];
    get_cached_drivers.mockResolvedValue(cached);
    get_drivers_fetched_at.mockResolvedValue(Date.now() - 13 * HOUR);
    fetch_drivers.mockRejectedValue(new Error('Jolpica API error: 403'));

    await expect(get_drivers(2026)).resolves.toEqual(cached);
    expect(save_drivers).not.toHaveBeenCalled();
  });

  it('throws when there is nothing saved to fall back on', async () => {
    get_cached_drivers.mockResolvedValue(null);
    get_drivers_fetched_at.mockResolvedValue(null);
    fetch_drivers.mockRejectedValue(new Error('Jolpica API error: 403'));

    await expect(get_drivers(2026)).rejects.toThrow('403');
  });

  it('keeps a saved list with teams when the fresh list has none (pre-season)', async () => {
    const cached = [driver('russell', 'Mercedes')];
    get_cached_drivers.mockResolvedValue(cached);
    get_drivers_fetched_at.mockResolvedValue(null);
    fetch_drivers.mockResolvedValue([driver('russell', 'Unknown')]);

    await expect(get_drivers(2026)).resolves.toEqual(cached);
    expect(save_drivers).not.toHaveBeenCalled();
  });
});
