/**
 * Last-resort 2026 grid, used only when both the DB cache and Jolpica fail.
 * driver_id values follow Jolpica's IDs so picks still score on reveal.
 * Mid-season swaps are not reflected here; the live list wins whenever it loads.
 */

import type { F1Driver } from './types';

const d = (driver_id: string, code: string, given_name: string, family_name: string,
  constructor_id: string, constructor_name: string): F1Driver =>
  ({ driver_id, code, given_name, family_name, constructor_id, constructor_name });

const GRID_2026: F1Driver[] = [
  d('norris', 'NOR', 'Lando', 'Norris', 'mclaren', 'McLaren'),
  d('piastri', 'PIA', 'Oscar', 'Piastri', 'mclaren', 'McLaren'),
  d('leclerc', 'LEC', 'Charles', 'Leclerc', 'ferrari', 'Ferrari'),
  d('hamilton', 'HAM', 'Lewis', 'Hamilton', 'ferrari', 'Ferrari'),
  d('max_verstappen', 'VER', 'Max', 'Verstappen', 'red_bull', 'Red Bull'),
  d('hadjar', 'HAD', 'Isack', 'Hadjar', 'red_bull', 'Red Bull'),
  d('russell', 'RUS', 'George', 'Russell', 'mercedes', 'Mercedes'),
  d('antonelli', 'ANT', 'Andrea Kimi', 'Antonelli', 'mercedes', 'Mercedes'),
  d('alonso', 'ALO', 'Fernando', 'Alonso', 'aston_martin', 'Aston Martin'),
  d('stroll', 'STR', 'Lance', 'Stroll', 'aston_martin', 'Aston Martin'),
  d('albon', 'ALB', 'Alexander', 'Albon', 'williams', 'Williams'),
  d('sainz', 'SAI', 'Carlos', 'Sainz', 'williams', 'Williams'),
  d('lawson', 'LAW', 'Liam', 'Lawson', 'rb', 'RB F1 Team'),
  d('lindblad', 'LIN', 'Arvid', 'Lindblad', 'rb', 'RB F1 Team'),
  d('gasly', 'GAS', 'Pierre', 'Gasly', 'alpine', 'Alpine F1 Team'),
  d('colapinto', 'COL', 'Franco', 'Colapinto', 'alpine', 'Alpine F1 Team'),
  d('ocon', 'OCO', 'Esteban', 'Ocon', 'haas', 'Haas F1 Team'),
  d('bearman', 'BEA', 'Oliver', 'Bearman', 'haas', 'Haas F1 Team'),
  d('hulkenberg', 'HUL', 'Nico', 'Hülkenberg', 'audi', 'Audi'),
  d('bortoleto', 'BOR', 'Gabriel', 'Bortoleto', 'audi', 'Audi'),
  d('perez', 'PER', 'Sergio', 'Pérez', 'cadillac', 'Cadillac F1 Team'),
  d('bottas', 'BOT', 'Valtteri', 'Bottas', 'cadillac', 'Cadillac F1 Team'),
];

export function fallback_drivers(season: number): F1Driver[] {
  return season === 2026 ? GRID_2026 : [];
}
