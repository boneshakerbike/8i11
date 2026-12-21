import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import type { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import * as F from './fixtures';

// COROS itself is faked: the connection check and the MCP session. Everything
// else (parsing, saving, the run log) is the real code on an in-memory database.
const status = vi.fn();
let replies: Record<string, { text: string; raw?: boolean }> = {};
const fake_mcp = {
  callTool: async ({ name, arguments: args }: { name: string; arguments?: { section?: string } }) => {
    // queryEvoLab answers per section: key "queryEvoLab:recovery" and so on
    const r = (args?.section ? replies[`${name}:${args.section}`] : undefined) ?? replies[name] ?? { text: '' };
    return { content: [{ type: 'text', text: r.raw ? r.text : JSON.stringify(r.text) }], isError: false };
  },
} as unknown as McpClient;

vi.mock('@/lib/coros/mcp-client', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/coros/mcp-client')>()),
  coros_connection_status: () => status(),
  with_coros: async (_origin: string, fn: (c: McpClient) => Promise<unknown>) => fn(fake_mcp),
}));

import { sync_coros_now } from '@/lib/coros/sync';
import { COROS_JOB, latest_sync_run, sync_health, type SyncRun } from '@/lib/health/sync-runs';

const GOOD: typeof replies = {
  queryDailyHealthData: { text: F.DAILY_HEALTH },
  querySleepHrv: { text: F.SLEEP_HRV },
  'queryEvoLab:trainingLoad': { text: F.TRAINING_LOAD },
  'queryEvoLab:recovery': { text: F.RECOVERY },
  'queryEvoLab:overview': { text: F.FITNESS },
  querySportRecords: { text: F.SPORT_RECORDS },
  queryActivitySummary: { text: F.ACTIVITY_DETAIL },
  queryActivityLapData: { text: F.STRENGTH_LAPS_MOBILITY, raw: true },
};

describe('sync_coros_now (Sync now, Coach page, session start)', () => {
  let db: Client;
  beforeEach(() => {
    db = createClient({ url: ':memory:' });
    status.mockReset();
  });

  it('logs a good pull, and that clears a failed midday COROS step', async () => {
    status.mockResolvedValue({ connected: true, registered: true });
    replies = GOOD;
    const step = await sync_coros_now(db, 'https://8i11.vercel.app', '2026-01-03');
    expect(step.ok).toBe(true);

    const logged = await latest_sync_run(db, COROS_JOB);
    expect(logged).toMatchObject({ job: 'coros', ok: true, steps: [step] });

    const now = Math.floor(Date.now() / 1000);
    const midday: SyncRun = {
      job: 'daily', started_at: now - 3700, finished_at: now - 3600, ok: false,
      steps: [{ step: 'coros', ok: false, detail: 'coros: 0 days, 0 activities; queryRecoveryStatus: text returned but nothing parsed' }],
    };
    const health = sync_health(midday, now, logged);
    expect(health.level).toBe('ok');
    expect(health.message).toMatch(/COROS synced again/);
  });

  it('logs a failed pull so the status line can show it', async () => {
    status.mockResolvedValue({ connected: false, registered: true });
    const step = await sync_coros_now(db, 'https://8i11.vercel.app', '2026-01-03');
    expect(step).toMatchObject({ step: 'coros', ok: false });
    expect(await latest_sync_run(db, COROS_JOB)).toMatchObject({ ok: false, steps: [step] });
  });

  it('puts unreadable text in the logged warning', async () => {
    status.mockResolvedValue({ connected: true, registered: true });
    replies = { ...GOOD, 'queryEvoLab:recovery': { text: 'Service is under maintenance' } };
    await sync_coros_now(db, 'https://8i11.vercel.app', '2026-01-03');
    const logged = await latest_sync_run(db, COROS_JOB);
    expect(logged?.ok).toBe(false);
    expect(logged?.steps[0].detail).toContain('queryEvoLab recovery: text returned but nothing parsed (format change?): "Service is under maintenance"');
    // Days and activities were saved, so this is partial: an amber line, not red
    expect(logged?.steps[0].partial).toBe(true);
  });

  it('is not partial when nothing arrived', async () => {
    status.mockResolvedValue({ connected: true, registered: true });
    replies = { querySportRecords: { text: 'A brand new layout nobody has seen' } };
    const step = await sync_coros_now(db, 'https://8i11.vercel.app', '2026-01-03');
    expect(step).toMatchObject({ ok: false });
    expect(step.partial).toBeUndefined();
  });
});
