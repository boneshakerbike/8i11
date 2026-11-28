/**
 * GET /api/health/f1 — can this server reach the Jolpica F1 API?
 * Public (under /api/health). Returns only HTTP status codes for a finished
 * 2025 request: no current-season data, so no spoilers.
 */

import { NextResponse } from 'next/server';
import { JOLPICA_BASE, JOLPICA_USER_AGENT } from '@/lib/f1/jolpica';

export const dynamic = 'force-dynamic';

export async function GET() {
  let jolpica: number | string;
  try {
    const res = await fetch(`${JOLPICA_BASE}/2025/drivers.json?limit=1`, {
      headers: { 'Accept': 'application/json', 'User-Agent': JOLPICA_USER_AGENT },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    jolpica = res.status;
  } catch (error) {
    jolpica = error instanceof Error ? error.message : 'error';
  }
  return NextResponse.json({
    ok: jolpica === 200,
    jolpica,
    user_agent: JOLPICA_USER_AGENT,
    checked_at: new Date().toISOString(),
  });
}
