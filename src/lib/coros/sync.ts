/**
 * Pull the last 7 days from COROS MCP into coros_daily and coros_activities.
 *
 * Seven days each run, so a missed night heals itself the next time. Only
 * allowlisted read tools are called. Each tool's text is parsed separately; a
 * tool that returns text but no records is reported as a possible format
 * change instead of being silently skipped.
 */

import type { Client as LibsqlClient } from '@libsql/client';
import type { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  COROS_READ_TOOLS, call_coros_read_tool, coros_connection_status, describe_coros_error, list_coros_tools, with_coros,
  type CorosReadTool,
} from '@/lib/coros/mcp-client';
import {
  parse_activity_detail, parse_daily_health, parse_fitness, parse_recovery,
  parse_sleep_hrv, parse_sport_records, parse_strength_laps, parse_training_load, parse_user_weight, tool_text,
  type CorosActivity,
} from '@/lib/coros/parse';
import {
  activities_needing_detail, save_activity_detail, save_coros_activities, save_coros_days, save_coros_weight,
  save_strength_laps, type CorosDay,
} from '@/lib/coros/data';
import { STRENGTH_SPORT_TYPE } from '@/lib/coros/classify';
import { shift_date } from '@/lib/coaching/day';
import { COROS_JOB, record_sync_run, type SyncStep } from '@/lib/health/sync-runs';

const compact = (date: string) => date.replaceAll('-', '');

/** Characters of unreadable text shown in a sync warning: enough to see the new shape. */
export const PREVIEW_CHARS = 80;

/**
 * The start of a reply the parser could not read, so the sync line itself
 * shows what COROS sent. Whitespace is collapsed to one line; escape
 * sequences such as a literal \n are left visible, since they are often the
 * clue. Notes the block count when it is not the usual one text block.
 */
export function unparsed_preview(result: { content?: Array<{ type: string }> }, text: string): string {
  const blocks = result.content?.length ?? 0;
  const one_line = text.replace(/\s+/g, ' ').trim();
  const cut = one_line.length > PREVIEW_CHARS ? `${one_line.slice(0, PREVIEW_CHARS)}...` : one_line;
  return `${blocks === 1 ? '' : `[${blocks} blocks] `}"${cut}"`;
}

export interface CorosPull {
  days: CorosDay[];
  activities: CorosActivity[];
  /** The profile weight right now, in pounds (COROS keeps no history of it). */
  weight_lbs: number | null;
  warnings: string[];
  /** Tool names COROS offers right now, or null when it would not say. */
  offered: Set<string> | null;
}

/** Most new tool names listed in one warning. */
const MAX_NEW_NAMES = 5;

/**
 * The tools COROS offers right now, or null when the list itself fails (then
 * every tool is simply tried). A lapsed sign-in is passed on, so the sync
 * says to reconnect instead of listing a failure per tool.
 */
export async function offered_tools(client: McpClient): Promise<Set<string> | null> {
  try {
    return new Set((await list_coros_tools(client)).map(t => t.name));
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    return null;
  }
}

/**
 * Call one read tool without letting it end the sync. A tool COROS no longer
 * offers is skipped; a call that throws (for example MCP error -32602,
 * Unknown tool) comes back as a warning naming the tool. A lapsed sign-in is
 * passed on, since every other call would fail the same way.
 */
async function try_read_tool(
  client: McpClient, offered: Set<string> | null, tool: CorosReadTool, args: Record<string, unknown>, label: string = tool,
): Promise<{ result: CallToolResult } | { warning: string }> {
  if (offered && !offered.has(tool)) return { warning: `${label}: COROS no longer offers this tool` };
  try {
    return { result: await call_coros_read_tool(client, tool, args) };
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    return { warning: `${label}: ${describe_coros_error(err).slice(0, 160)}` };
  }
}

/**
 * When an expected tool is gone, the read-style names COROS now offers that
 * this app does not know, so a renamed tool can be matched to its new name.
 * Listed only, never called: the allowlist still decides what is called.
 */
export function new_tool_names(offered: Set<string> | null): string | null {
  if (!offered) return null;
  const known = new Set<string>(COROS_READ_TOOLS);
  if ([...known].every(t => offered.has(t))) return null;
  const fresh = [...offered].filter(n => !known.has(n) && /^(query|get)/i.test(n)).sort();
  if (fresh.length === 0) return null;
  const more = fresh.length > MAX_NEW_NAMES ? ` and ${fresh.length - MAX_NEW_NAMES} more` : '';
  return `new COROS read tools: ${fresh.slice(0, MAX_NEW_NAMES).join(', ')}${more}`;
}

/**
 * How long one COROS sync may keep starting calls. The routes that sync have
 * 60 s in all (the daily job also syncs Oura and trends in that time), and
 * each call can take up to COROS_CALL_TIMEOUT_MS, so new calls stop here and
 * what is left waits for the next sync.
 */
export const COROS_TIME_BUDGET_MS = 30_000;

/**
 * Call the read tools and parse them. `today` is YYYY-MM-DD in Mountain Time.
 * No call starts after `deadline` (ms since epoch); a skipped one is a warning.
 * Days, activities and weight are asked first, since they matter most.
 */
export async function pull_coros_week(client: McpClient, today: string, deadline = Infinity): Promise<CorosPull> {
  const start = compact(shift_date(today, 6));
  const end = compact(today);
  const warnings: string[] = [];
  const offered = await offered_tools(client);
  const by_date = new Map<string, CorosDay>();
  const day = (date: string) => {
    let d = by_date.get(date);
    if (!d) by_date.set(date, (d = { date }));
    return d;
  };

  /** `label` names the call in warnings; queryEvoLab is called once per section. */
  async function read<T>(
    tool: CorosReadTool, args: Record<string, unknown>, parse: (text: string) => T, count: (v: T) => number, label: string = tool,
  ): Promise<T | null> {
    if (Date.now() > deadline) {
      warnings.push(`${label}: skipped, out of time (asked next sync)`);
      return null;
    }
    const call = await try_read_tool(client, offered, tool, args, label);
    if ('warning' in call) {
      warnings.push(call.warning);
      return null;
    }
    const { result } = call;
    const text = tool_text(result);
    if (result.isError) {
      warnings.push(`${label}: ${text.slice(0, 120) || 'error'}`);
      return null;
    }
    const parsed = parse(text);
    if (text.trim() && count(parsed) === 0 && !/no data|0 records/i.test(text)) {
      warnings.push(`${label}: text returned but nothing parsed (format change?): ${unparsed_preview(result, text)}`);
    }
    return parsed;
  }

  const len = <T>(v: T[] | null) => v?.length ?? 0;
  const one = (v: unknown) => (v ? 1 : 0);

  // Steps, stress, sleep and (since 2026-12-17) each day's resting heart rate
  for (const h of await read('queryDailyHealthData', { days: 7 }, parse_daily_health, len) ?? []) {
    const { resting_hr, ...rest } = h;
    Object.assign(day(h.date), rest);
    // A day without a reading leaves an earlier value alone
    if (resting_hr != null) day(h.date).resting_hr = resting_hr;
  }
  const activities = await read('querySportRecords', { startDate: start, endDate: end, limit: 50 }, parse_sport_records, len) ?? [];
  const weight_lbs = await read('queryUserInfo', {}, parse_user_weight, one);
  for (const h of await read('querySleepHrv', { startDate: start, endDate: end, days: 7 }, parse_sleep_hrv, len) ?? []) {
    Object.assign(day(h.date), { hrv_avg: h.hrv_avg, hrv_status: h.status, hrv_baseline: h.baseline });
  }
  // queryEvoLab takes only `days` for training load
  for (const l of await read('queryEvoLab', { section: 'trainingLoad', days: 7 }, parse_training_load, len, 'queryEvoLab trainingLoad') ?? []) {
    Object.assign(day(l.date), { load_short: l.short_term, load_long: l.long_term, load_ratio: l.ratio, load_comment: l.comment });
  }
  // Recovery and VO2max: no dates asks for the current values, filed under today.
  const recovery = await read('queryEvoLab', { section: 'recovery' }, parse_recovery, one, 'queryEvoLab recovery');
  if (recovery) Object.assign(day(today), { recovery_pct: recovery.recovery_pct, recovery_level: recovery.level });
  const fitness = await read('queryEvoLab', { section: 'overview' }, parse_fitness, one, 'queryEvoLab overview');
  if (fitness) day(today).vo2max = fitness.vo2max;

  const renamed = new_tool_names(offered);
  if (renamed) warnings.push(renamed);

  return { days: [...by_date.values()], activities, weight_lbs, warnings, offered };
}

/** Most detail or lap calls per run; a normal day adds one to three activities. */
export const MAX_DETAIL_CALLS = 10;

// Built-in outdoor ride types; their detail includes elevation.
const RIDE_TYPES = new Set([200, 202, 203, 204, 205]);

/**
 * Ask once per activity: queryActivitySummary for an outdoor activity (elevation
 * gain and loss, training effect), queryActivityLapData for a strength session
 * (its exercises, to tell heavy lifting from mobility). Each activity is
 * marked fetched after a successful call, found or not, so it is not asked
 * again every day. A failed call is retried on the next run. Past the per-run
 * cap or past `deadline`, the rest wait for the next run and `waiting` says
 * how many. A tool that is gone or throws is reported once and not asked
 * again this run, so the other tool's activities still fill in.
 */
export async function fill_activity_details(
  client: McpClient, db: LibsqlClient, offered: Set<string> | null = null, deadline = Infinity,
): Promise<{ filled: number; strength: number; waiting: number; warnings: string[] }> {
  const warnings: string[] = [];
  const broken = new Set<CorosReadTool>();
  let filled = 0;
  let strength = 0;
  const queue = await activities_needing_detail(db);
  const batch = queue.slice(0, MAX_DETAIL_CALLS);
  let considered = 0;
  for (const a of batch) {
    // Out of time: the rest are asked next sync, counted in `waiting`
    if (Date.now() > deadline) break;
    considered++;
    const is_strength = a.sport_type === STRENGTH_SPORT_TYPE;
    const tool = is_strength ? 'queryActivityLapData' : 'queryActivitySummary';
    if (broken.has(tool)) continue;
    const call = await try_read_tool(client, offered, tool, { labelId: a.label_id, sportType: a.sport_type });
    if ('warning' in call) {
      warnings.push(call.warning);
      broken.add(tool);
      continue;
    }
    const { result } = call;
    const text = tool_text(result);
    if (result.isError) {
      warnings.push(`${tool}: ${text.slice(0, 120) || 'error'}`);
      continue;
    }
    if (is_strength) {
      const laps = parse_strength_laps(text);
      if (!laps) warnings.push(`queryActivityLapData ${a.label_id}: exercises not readable (format change?)`);
      else if (laps.working_sets > 0) strength++;
      // COROS's own record counted sets, so an empty lap list is unexpected
      else if ((a.sets ?? 0) > 0) warnings.push(`queryActivityLapData ${a.label_id}: COROS lists ${a.sets} sets but the lap data has none`);
      await save_strength_laps(db, a.label_id, laps);
      continue;
    }
    const detail = parse_activity_detail(text);
    if (detail?.ascent_m != null) filled++;
    // An outdoor ride always has elevation, so a missing line there means the
    // format changed. Walks and runs may legitimately have none.
    else if (RIDE_TYPES.has(a.sport_type)) warnings.push(`queryActivitySummary ${a.label_id}: ride has no elevation line (format change?)`);
    await save_activity_detail(db, a.label_id, detail);
  }
  return { filled, strength, waiting: queue.length - considered, warnings };
}

/** Pull and store. Never throws: the result says what happened. */
export async function sync_coros(db: LibsqlClient, origin: string, today: string): Promise<SyncStep> {
  try {
    // Check first: connecting without tokens would make the SDK register a new
    // OAuth client with COROS on every run.
    if (!(await coros_connection_status(origin)).connected) {
      return { step: 'coros', ok: false, detail: 'COROS is not connected (open COROS, then Connect COROS)' };
    }
    const deadline = Date.now() + COROS_TIME_BUDGET_MS;
    const outcome = await with_coros(origin, async client => {
      const pull = await pull_coros_week(client, today, deadline);
      const days = await save_coros_days(db, pull.days);
      const activities = await save_coros_activities(db, pull.activities);
      const weight_warnings: string[] = [];
      let weight_saved = false;
      if (pull.weight_lbs != null) {
        try {
          weight_saved = await save_coros_weight(db, today, pull.weight_lbs);
        } catch (err) {
          weight_warnings.push(`weight not saved: ${err instanceof Error ? err.message.slice(0, 120) : String(err)}`);
        }
      }
      const details = await fill_activity_details(client, db, pull.offered, deadline);
      return {
        days, activities, weight_saved, weight: pull.weight_lbs, details,
        warnings: [...pull.warnings, ...weight_warnings, ...details.warnings],
      };
    });
    const elevation = outcome.details.filled > 0 ? `, elevation for ${outcome.details.filled}` : '';
    const exercises = outcome.details.strength > 0 ? `, exercises for ${outcome.details.strength}` : '';
    const waiting = outcome.details.waiting > 0 ? `, ${outcome.details.waiting} more next run` : '';
    const weight = outcome.weight_saved ? `, weight ${outcome.weight} lb` : '';
    const detail = [`${outcome.days} days, ${outcome.activities} activities${weight}${elevation}${exercises}${waiting}`, ...outcome.warnings].join('; ');
    const ok = outcome.warnings.length === 0;
    // Days or activities arrived, so a warning means an extra is missing, not the sync
    const partial = !ok && (outcome.days > 0 || outcome.activities > 0);
    return { step: 'coros', ok, detail, ...(partial ? { partial } : {}) };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { step: 'coros', ok: false, detail: 'COROS needs reconnecting (open COROS, then Connect COROS)' };
    }
    return { step: 'coros', ok: false, detail: describe_coros_error(err) };
  }
}

/**
 * sync_coros outside the daily job (Sync now, Coach page open, session
 * start), logged as a COROS_JOB run so the sync status line shows the newest
 * COROS result, not only the midday one. A failed log write is reported in
 * the server log and never changes the result. Never throws.
 */
export async function sync_coros_now(db: LibsqlClient, origin: string, today: string): Promise<SyncStep> {
  const started_at = Math.floor(Date.now() / 1000);
  const step = await sync_coros(db, origin, today);
  try {
    await record_sync_run(db, { job: COROS_JOB, started_at, finished_at: Math.floor(Date.now() / 1000), ok: step.ok, steps: [step] });
  } catch (err) {
    console.error('Could not record COROS sync:', err);
  }
  return step;
}
