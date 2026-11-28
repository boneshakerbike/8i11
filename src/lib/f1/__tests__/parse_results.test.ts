/**
 * The browser fallback hands the server a raw Jolpica payload; it must parse
 * the same way as a server-side fetch. Made-up data only.
 */

import { describe, it, expect } from 'vitest';
import { parse_results, results_url } from '../jolpica';

const drv = (id: string) => ({ driverId: id, code: id.slice(0, 3).toUpperCase(), givenName: id, familyName: id });

describe('parse_results', () => {
  it('parses a qualifying payload', () => {
    const data = { RaceTable: { Races: [{ raceName: 'Test GP', QualifyingResults: [
      { position: '1', Driver: drv('aaa'), Q3: '1:30.000' },
      { position: '2', Driver: drv('bbb'), Q3: '1:30.100' },
      { position: '3', Driver: drv('ccc'), Q2: '1:31.000' },
    ] }] } };
    const r = parse_results(data, 2026, 5, 'qualifying');
    expect(r.results.map(x => x.driver_id)).toEqual(['aaa', 'bbb', 'ccc']);
    expect(r.results[2].time_text).toBe('1:31.000');
  });

  it('throws a clear error when results are not published yet', () => {
    expect(() => parse_results({ RaceTable: { Races: [] } }, 2026, 5, 'race')).toThrow('not yet available');
  });

  it('builds the full URL the browser fetches', () => {
    expect(results_url(2026, 5, 'race')).toBe('https://api.jolpi.ca/ergast/f1/2026/5/results.json');
  });
});
