/**
 * Jolpica-F1 API Adapter
 * Drop-in Ergast replacement: https://api.jolpi.ca/ergast/f1/
 * Free, no auth, 4 req/sec, JSON only.
 */

import type {
  F1DataAdapter, F1RaceSchedule, F1Driver, F1SessionResult,
  F1DriverResult, SessionType,
} from './types';

export const JOLPICA_BASE = 'https://api.jolpi.ca/ergast/f1';
const BASE = JOLPICA_BASE;

// Since 21 Aug 2026 Jolpica blocks default User-Agents such as Node's "node"
// with a Cloudflare 403. Every server request must name the app.
// https://github.com/jolpica/jolpica-f1/discussions/386
export const JOLPICA_USER_AGENT = 'F1PredictorsChampionship/1.1';

/** Every server-side Jolpica call goes through here. Returns MRData. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function jolpica_fetch(path: string): Promise<any> {
  const url = `${BASE}${path}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      headers: { 'Accept': 'application/json', 'User-Agent': JOLPICA_USER_AGENT },
      next: { revalidate: 0 }, // no Next.js cache
      // A hung Jolpica must not run the function into its time limit,
      // or the cached fallbacks never get a chance to run.
      signal: AbortSignal.timeout(4000),
    });

    // Rate limited (4/s burst, 500/hour): wait once, briefly, then give up.
    if (res.status === 429 && attempt === 0) {
      const wait_s = Math.min(Number(res.headers.get('retry-after')) || 1, 2);
      await new Promise(r => setTimeout(r, wait_s * 1000));
      continue;
    }

    if (!res.ok) {
      throw new Error(`Jolpica API error: ${res.status} ${res.statusText} for ${url}`);
    }

    const data = await res.json();
    return data.MRData;
  }
}

export class JolpicaAdapter implements F1DataAdapter {

  async fetch_schedule(season: number): Promise<F1RaceSchedule[]> {
    const data = await jolpica_fetch(`/${season}.json?limit=30`);
    const races = data.RaceTable?.Races || [];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return races.map((race: any) => ({
      season,
      round: parseInt(race.round, 10),
      race_name: race.raceName,
      circuit_id: race.Circuit?.circuitId || '',
      circuit_name: race.Circuit?.circuitName || '',
      country: race.Circuit?.Location?.country || '',
      locality: race.Circuit?.Location?.locality || '',
      race_date: race.date || '',
      race_time: race.time || null,
      // Sprint weekends have a Sprint object in the schedule
      is_sprint_weekend: !!race.Sprint,
    }));
  }

  async fetch_drivers(season: number): Promise<F1Driver[]> {
    const data = await jolpica_fetch(`/${season}/drivers.json?limit=50`);
    const drivers = data.DriverTable?.Drivers || [];

    // Jolpica drivers endpoint doesn't include constructor.
    // Fetch from standings which has constructor info.
    let constructor_map: Map<string, { id: string; name: string }> = new Map();
    try {
      const standings_data = await jolpica_fetch(`/${season}/driverStandings.json`);
      const standings = standings_data.StandingsTable?.StandingsLists?.[0]?.DriverStandings || [];
      for (const entry of standings) {
        const constructors = entry.Constructors || [];
        if (constructors.length > 0) {
          constructor_map.set(entry.Driver.driverId, {
            id: constructors[constructors.length - 1].constructorId,
            name: constructors[constructors.length - 1].name,
          });
        }
      }
    } catch {
      // Standings may not be available yet for future seasons
      constructor_map = new Map();
    }

    // drivers.json also lists reserve and FP1-only drivers, who never appear in
    // the standings and have no team. Once standings exist, keep only drivers
    // in them, so the picker shows the real grid.
    const on_grid = constructor_map.size > 0
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? drivers.filter((d: any) => constructor_map.has(d.driverId))
      : drivers;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return on_grid.map((d: any) => {
      const constructor = constructor_map.get(d.driverId);
      return {
        driver_id: d.driverId,
        code: d.code || d.driverId.substring(0, 3).toUpperCase(),
        given_name: d.givenName,
        family_name: d.familyName,
        constructor_id: constructor?.id || 'unknown',
        constructor_name: constructor?.name || 'Unknown',
      };
    });
  }

  async fetch_results(
    season: number, round: number, session_type: SessionType
  ): Promise<F1SessionResult> {
    const data = await jolpica_fetch(results_endpoint(season, round, session_type));
    return parse_results(data, season, round, session_type);
  }
}

/** Jolpica path for a session's results. Also used by the browser fallback. */
export function results_endpoint(season: number, round: number, session_type: SessionType): string {
  // Sprint qualifying uses sprint results sorted by grid position (starting order = SQ finishing order)
  return session_type === 'qualifying'
    ? `/${season}/${round}/qualifying.json`
    : session_type === 'sprint' || session_type === 'sprint_qualifying'
      ? `/${season}/${round}/sprint.json`
      : `/${season}/${round}/results.json`;
}

export function results_url(season: number, round: number, session_type: SessionType): string {
  return `${BASE}${results_endpoint(season, round, session_type)}`;
}

/** Parse a Jolpica MRData payload into session results. */
export function parse_results(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any, season: number, round: number, session_type: SessionType
): F1SessionResult {
  const race = data.RaceTable?.Races?.[0];

  if (!race) {
    throw new Error(`Results not yet available for ${season} round ${round} ${session_type} — the F1 data API may still be processing. Try again in a couple of hours.`);
  }

  if (session_type === 'sprint_qualifying') {
    const sprint_results = race.SprintResults || [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sorted_by_grid = [...sprint_results].sort((a: any, b: any) =>
      parseInt(a.grid || '0', 10) - parseInt(b.grid || '0', 10)
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const results: F1DriverResult[] = sorted_by_grid.map((r: any, idx: number) => ({
      position: idx + 1,
      driver_id: r.Driver.driverId,
      driver_code: r.Driver.code || r.Driver.driverId.substring(0, 3).toUpperCase(),
      given_name: r.Driver.givenName,
      family_name: r.Driver.familyName,
      constructor_id: r.Constructor?.constructorId || '',
      constructor_name: r.Constructor?.name || '',
      grid: parseInt(r.grid || '0', 10),
      laps: 0,
      status: 'Finished',
      time_text: null,
      fastest_lap_rank: null,
    }));
    return {
      season, round, session_type: 'sprint_qualifying' as SessionType,
      race_name: race.raceName, results, fastest_lap_driver_id: null,
    };
  }

  const raw_results = session_type === 'qualifying'
    ? race.QualifyingResults || []
    : session_type === 'sprint'
      ? race.SprintResults || []
      : race.Results || [];

  // Find fastest lap holder for race results
  let fastest_lap_driver_id: string | null = null;
  if (session_type === 'race') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fl = raw_results.find((r: any) => r.FastestLap?.rank === '1');
    if (fl) fastest_lap_driver_id = fl.Driver.driverId;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const results: F1DriverResult[] = raw_results.map((r: any) => {
    let time_text: string | null = null;

    if (session_type === 'qualifying') {
      // Best qualifying time: Q3 > Q2 > Q1
      time_text = r.Q3 || r.Q2 || r.Q1 || null;
    } else {
      // Race/Sprint: winner gets absolute time, others get gap
      time_text = r.Time?.time || r.status || null;
    }

    return {
      position: parseInt(r.position, 10),
      driver_id: r.Driver.driverId,
      driver_code: r.Driver.code || r.Driver.driverId.substring(0, 3).toUpperCase(),
      given_name: r.Driver.givenName,
      family_name: r.Driver.familyName,
      constructor_id: r.Constructor?.constructorId || '',
      constructor_name: r.Constructor?.name || '',
      grid: parseInt(r.grid || '0', 10),
      laps: parseInt(r.laps || '0', 10),
      status: r.status || 'Finished',
      time_text,
      fastest_lap_rank: r.FastestLap?.rank ? parseInt(r.FastestLap.rank, 10) : null,
    };
  });

  return {
    season,
    round,
    session_type,
    race_name: race.raceName,
    results,
    fastest_lap_driver_id,
  };
}
