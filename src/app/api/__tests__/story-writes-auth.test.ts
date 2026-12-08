import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Every route that changes a story must refuse a signed-out caller with 401
// in the route itself, not only through the proxy or a hidden button.
const session = vi.fn();
vi.mock('next-auth', () => ({ getServerSession: () => session() }));
const token = vi.fn();
vi.mock('next-auth/jwt', () => ({ getToken: () => token() }));

const writes = vi.hoisted(() => ({
  delete_story: vi.fn(), update_story: vi.fn(), save_story: vi.fn(), save_story_audit: vi.fn(),
  cleanup_duplicate_stories: vi.fn(), cleanup_duplicate_posts: vi.fn(),
}));
vi.mock('@/lib/db', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  ...writes,
  get_story: vi.fn(),
  get_posts_on_date: vi.fn(),
}));

import { DELETE as delete_from_list } from '@/app/api/stories/route';
import { PATCH as edit_story } from '@/app/api/story/[id]/route';
import { POST as rerun_audit } from '@/app/api/story/[id]/audit/route';
import { POST as generate } from '@/app/api/generate/route';
import { POST as health_cleanup } from '@/app/api/health/route';

const BASE = 'https://8i11.vercel.app';
const json_req = (method: string, path: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  new NextRequest(`${BASE}${path}`, { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } });
const params = { params: Promise.resolve({ id: 's1' }) };

const CASES: Array<[string, () => Promise<Response>]> = [
  ['DELETE /api/stories', () => delete_from_list(json_req('DELETE', '/api/stories', { id: 's1' }))],
  ['PATCH /api/story/[id]', () => edit_story(json_req('PATCH', '/api/story/s1', { content: '<p>x</p>' }), params)],
  ['POST /api/story/[id]/audit', () => rerun_audit(json_req('POST', '/api/story/s1/audit'), params)],
  ['POST /api/generate', () => generate(json_req('POST', '/api/generate', { month: 12, day: 1 }))],
  ['POST /api/health?action=cleanup_stories', () => health_cleanup(json_req('POST', '/api/health?action=cleanup_stories'))],
];

describe('story writes when signed out', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.mockResolvedValue(null);
    token.mockResolvedValue(null);
  });

  it.each(CASES)('%s returns 401 and writes nothing', async (_, call) => {
    const res = await call();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Authentication required' });
    for (const fn of Object.values(writes)) expect(fn).not.toHaveBeenCalled();
  });

  it('the cleanup refuses a wrong guest PIN header', async () => {
    vi.stubEnv('GUEST_PINS', '4242');
    const res = await health_cleanup(json_req('POST', '/api/health?action=cleanup_stories', {}, { 'X-Guest-Pin': '0000' }));
    expect(res.status).toBe(401);
    expect(writes.cleanup_duplicate_stories).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
