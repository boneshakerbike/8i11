/**
 * API route: GET /api/coaching/sync-status
 * Whether the daily health sync ran, and whether COROS is connected.
 * Admin only (proxy blocks guests from /api/coaching).
 */

import { NextRequest, NextResponse } from 'next/server';
import { get_client } from '@/lib/db';
import { COROS_JOB, latest_sync_run, sync_health } from '@/lib/health/sync-runs';
import { coros_connection_status, coros_origin } from '@/lib/coros/mcp-client';

export async function GET(request: NextRequest) {
  const db = get_client();
  const [run, coros_run] = await Promise.all([latest_sync_run(db, 'daily'), latest_sync_run(db, COROS_JOB)]);
  const coros = await coros_connection_status(coros_origin(request.nextUrl.origin));
  return NextResponse.json({
    health: sync_health(run, Math.floor(Date.now() / 1000), coros_run),
    run,
    coros_connected: coros.connected,
  });
}
