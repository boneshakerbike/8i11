/**
 * Jolpica blocks default User-Agents (403) since Aug 2026, so every server
 * request must name the app. Also: one short retry on 429, and drivers.json
 * reserves (not in the standings) are dropped.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { jolpica_fetch, JOLPICA_USER_AGENT, JolpicaAdapter } from '../jolpica';

const ok = (body: unknown) => new Response(JSON.stringify({ MRData: body }), { status: 200 });

describe('jolpica_fetch', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('sends the app User-Agent, not the Node default', async () => {
    const f = vi.fn(async () => ok({}));
    vi.stubGlobal('fetch', f);
    await jolpica_fetch('/2025/drivers.json');
    const headers = (f.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers['User-Agent']).toBe(JOLPICA_USER_AGENT);
    expect(JOLPICA_USER_AGENT).not.toMatch(/^node/i);
  });

  it('retries once on 429, then succeeds', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'retry-after': '0' } }))
      .mockResolvedValueOnce(ok({ ok: true }));
    vi.stubGlobal('fetch', f);
    await expect(jolpica_fetch('/x')).resolves.toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('surfaces a 403 as a clear error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 403, statusText: 'Forbidden' })));
    await expect(jolpica_fetch('/x')).rejects.toThrow('Jolpica API error: 403');
  });
});

describe('fetch_drivers', () => {
  it('drops reserve drivers who are not in the standings', async () => {
    const d = (id: string) => ({ driverId: id, code: id.slice(0, 3).toUpperCase(), givenName: id, familyName: id });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('driverStandings')
      ? ok({ StandingsTable: { StandingsLists: [{ DriverStandings: [
          { Driver: d('russell'), Constructors: [{ constructorId: 'mercedes', name: 'Mercedes' }] },
        ] }] } })
      : ok({ DriverTable: { Drivers: [d('russell'), d('reserve_driver')] } })));
    const drivers = await new JolpicaAdapter().fetch_drivers(2025);
    expect(drivers.map(x => x.driver_id)).toEqual(['russell']);
    expect(drivers[0].constructor_name).toBe('Mercedes');
  });
});
