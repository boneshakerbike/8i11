/**
 * get_drivers must keep serving the cached list when the live fetch fails,
 * otherwise a Jolpica outage blanks the prediction form's driver picker.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { F1Driver } from '../types';

const fetch_drivers = vi.fn();
const get_cached_drivers = vi.fn();
const save_drivers = vi.fn();

vi.mock('../adapter', () => ({ get_f1_adapter: () => ({ fetch_drivers }) }));
vi.mock('../db', () => ({ get_cached_drivers, save_drivers }));

const { get_drivers } = await import('../cache');

const driver = (id: string, team: string): F1Driver => ({
  driver_id: id, code: id.slice(0, 3).toUpperCase(), given_name: id, family_name: id,
  constructor_id: team.toLowerCase(), constructor_name: team,
});

describe('get_drivers', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => {}); });

  it('serves the cached list when a refresh fails', async () => {
    const cached = [driver('russell', 'Mercedes'), driver('reserve', 'Unknown')];
    get_cached_drivers.mockResolvedValue(cached);
    fetch_drivers.mockRejectedValue(new Error('Jolpica API error: 429'));

    await expect(get_drivers(2026)).resolves.toEqual(cached);
    expect(save_drivers).not.toHaveBeenCalled();
  });

  it('still throws when there is no cache to fall back on', async () => {
    get_cached_drivers.mockResolvedValue(null);
    fetch_drivers.mockRejectedValue(new Error('Jolpica API error: 503'));

    await expect(get_drivers(2026)).rejects.toThrow('503');
  });

  it('returns a complete cache without calling the live API', async () => {
    const cached = [driver('russell', 'Mercedes')];
    get_cached_drivers.mockResolvedValue(cached);

    await expect(get_drivers(2026)).resolves.toEqual(cached);
    expect(fetch_drivers).not.toHaveBeenCalled();
  });
});
