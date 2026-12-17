import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createClient } from '@libsql/client';

const getToken = vi.fn();
const create = vi.fn();
const db = createClient({ url: ':memory:' });

vi.mock('next-auth/jwt', () => ({ getToken: (...a: unknown[]) => getToken(...a) }));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    beta = { messages: { create: (...a: unknown[]) => create(...a) } };
    messages = { create: vi.fn() };
  },
}));
vi.mock('@/lib/db', () => ({ get_client: () => db }));
vi.mock('@/lib/coaching/memory', () => ({ get_coach_memory: async () => ({ framework: null, crosswalk: null, profile: null }) }));
vi.mock('@/lib/coaching/db', () => ({ get_recent_sessions: async () => [] }));
vi.mock('@/lib/coaching/day', async importActual => ({
  ...(await importActual<typeof import('@/lib/coaching/day')>()),
  mt_date_str: () => '2026-12-17',
}));

import { POST as chat } from '@/app/api/coaching/chat/route';
import { ensure_strength_log, get_logged_strength } from '@/lib/coaching/strength-log';

const OWNER = { provider: 'github', login: 'boneshakerbike' };
const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const text_reply = (text: string) => ({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text }], usage });
const tool_reply = (date: string) => ({
  stop_reason: 'tool_use',
  content: [
    { type: 'thinking', thinking: '', signature: 'sig' },
    { type: 'tool_use', id: 'tu_1', name: 'log_heavy_strength', input: { date } },
  ],
  usage,
});

const post = (user_message: string) => chat(new NextRequest('https://8i11.vercel.app/api/coaching/chat', {
  method: 'POST', body: JSON.stringify({ conversation_history: [], user_message }),
}));

describe('POST /api/coaching/chat: logging strength', () => {
  beforeEach(async () => {
    process.env.ANTHROPIC_API_KEY = 'test-key';
    getToken.mockReset();
    create.mockReset();
    await ensure_strength_log(db);
    await db.execute('DELETE FROM strength_log');
  });

  it('logs the day the coach names, passes its reply back unchanged, and answers in words', async () => {
    getToken.mockResolvedValue(OWNER);
    create.mockResolvedValueOnce(tool_reply('2026-12-15')).mockResolvedValueOnce(text_reply('Logged Tuesday. Good work.'));

    const res = await post('I did heavy strength on Tuesday');
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json).toMatchObject({ response: 'Logged Tuesday. Good work.', logged: ['2026-12-15'], usage: { input_tokens: 20, output_tokens: 10 } });
    expect(await get_logged_strength(db, '2026-12-14', '2026-12-17')).toEqual(['2026-12-15']);

    const first = create.mock.calls[0][0];
    expect(first.tools.map((t: { name: string }) => t.name)).toEqual(['log_heavy_strength']);
    expect(first.tool_choice).toEqual({ type: 'auto' });
    expect(first.system.map((b: { text: string }) => b.text)).toContain('Today is Thursday, 2026-12-17 (Mountain Time).');

    const second = create.mock.calls[1][0];
    expect(second.messages.slice(-2)).toEqual([
      { role: 'assistant', content: tool_reply('2026-12-15').content },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: 'Logged heavy strength for Tue, Dec 15. The scorecard now counts it.', is_error: false }] },
    ]);
  });

  it('stops offering the tool on the last call, so the coach must answer', async () => {
    getToken.mockResolvedValue(OWNER);
    create.mockResolvedValueOnce(tool_reply('2026-12-15')).mockResolvedValueOnce(tool_reply('2026-12-16')).mockResolvedValueOnce(text_reply('Both logged.'));

    const json = await (await post('Tuesday and Wednesday')).json();
    expect(create).toHaveBeenCalledTimes(3);
    expect(create.mock.calls[2][0].tool_choice).toEqual({ type: 'none' });
    expect(json).toMatchObject({ response: 'Both logged.', logged: ['2026-12-15', '2026-12-16'] });
  });

  it('gives a guest session the coach without the tool', async () => {
    getToken.mockResolvedValue({ provider: 'guest-pin', sub: 'guest' });
    create.mockResolvedValueOnce(text_reply('Hello.'));

    const json = await (await post('I lifted today')).json();
    expect(json).toMatchObject({ response: 'Hello.', logged: [] });
    expect(create.mock.calls[0][0].tools).toBeUndefined();
    expect(await get_logged_strength(db, '2026-12-01', '2026-12-17')).toEqual([]);
  });
});
