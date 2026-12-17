/**
 * The one thing the coach can record: a heavy strength day Bill tells it
 * about (Bill, 2026-12-17: "I tell the coach, but it never registers").
 * Offered only to the owner's session; the chat route runs the call.
 */

import type Anthropic from '@anthropic-ai/sdk';
import type { Client } from '@libsql/client';
import { LOG_DAYS_BACK, log_heavy_strength, loggable_date } from '@/lib/coaching/strength-log';

export const LOG_STRENGTH_TOOL_NAME = 'log_heavy_strength';

export const LOG_STRENGTH_TOOL: Anthropic.Beta.BetaTool = {
  name: LOG_STRENGTH_TOOL_NAME,
  description:
    'Record that Bill did a heavy strength session on a day, so it counts toward his heavy strength target on the weekly scorecard. '
    + 'Use it when Bill says he lifted or did heavy strength, today or on an earlier day this week, and the brief does not already count that day. '
    + 'Do not use it for yoga or mobility. One call per day. '
    + `The date is YYYY-MM-DD in Mountain Time, today or up to ${LOG_DAYS_BACK} days back; today's date is in the system prompt. `
    + 'After it succeeds, tell Bill in a few words that it is logged.',
  input_schema: {
    type: 'object',
    properties: { date: { type: 'string', description: 'The day of the session, YYYY-MM-DD' } },
    required: ['date'],
    additionalProperties: false,
  },
  strict: true,
};

/** Tells the coach which day "today" and "yesterday" are. */
export function today_line(today: string): string {
  const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  return `Today is ${weekday}, ${today} (Mountain Time).`;
}

const day_label = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

export interface CoachToolOutcome {
  content: string;
  is_error: boolean;
  /** The day logged, when the call logged one. */
  logged?: string;
}

/** Run one tool call from the coach. Never throws: a failure is returned for the coach to read. */
export async function run_coach_tool(db: Client, name: string, input: unknown, today: string): Promise<CoachToolOutcome> {
  if (name !== LOG_STRENGTH_TOOL_NAME) return { content: `Unknown tool: ${name}`, is_error: true };
  const date = loggable_date((input as { date?: unknown } | null)?.date, today);
  if (!date) {
    return { content: `Not logged: the date must be YYYY-MM-DD, today (${today}) or up to ${LOG_DAYS_BACK} days back.`, is_error: true };
  }
  try {
    await log_heavy_strength(db, date, 'coach');
    return { content: `Logged heavy strength for ${day_label(date)}. The scorecard now counts it.`, is_error: false, logged: date };
  } catch (err) {
    return { content: `Not logged: ${err instanceof Error ? err.message : String(err)}`, is_error: true };
  }
}
