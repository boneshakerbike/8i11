import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Reading stories is public; changing stories or posts is the owner's alone.
// Every route that writes must refuse in the route itself: 401 signed out,
// 403 for any session that is not the owner's GitHub sign-in.
const token = vi.fn();
vi.mock('next-auth/jwt', () => ({ getToken: () => token() }));

const writes = vi.hoisted(() => ({
  delete_story: vi.fn(async () => true),
  update_story: vi.fn(async () => ({ id: 's1' })),
  save_story: vi.fn(async () => 's1'),
  save_story_audit: vi.fn(async () => {}),
  cleanup_duplicate_stories: vi.fn(async () => 0),
  cleanup_duplicate_posts: vi.fn(async () => 0),
  clear_posts: vi.fn(async () => {}),
  append_posts: vi.fn(async () => ({ inserted: 0 })),
  update_post_html: vi.fn(async () => 0),
  set_archive_info: vi.fn(async () => {}),
}));
vi.mock('@/lib/db', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  ...writes,
  get_story: vi.fn(async () => ({ id: 's1', date_key: '12-01' })),
  get_posts_on_date: vi.fn(async () => []),
  get_post_count: vi.fn(async () => 0),
}));

import { DELETE as delete_from_list } from '@/app/api/stories/route';
import { PATCH as edit_story } from '@/app/api/story/[id]/route';
import { POST as rerun_audit } from '@/app/api/story/[id]/audit/route';
import { POST as generate } from '@/app/api/generate/route';
import { POST as health_cleanup } from '@/app/api/health/route';
import { POST as upload } from '@/app/api/upload/route';
import { OWNER_SIGN_IN_HINT } from '@/lib/owner';

const BASE = 'https://8i11.vercel.app';
const json_req = (method: string, path: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  new NextRequest(`${BASE}${path}`, { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } });
const params = { params: Promise.resolve({ id: 's1' }) };

// [label, call, the write a let-through request reaches]
const ROUTES: Array<[string, () => Promise<Response>, keyof typeof writes | null]> = [
  ['DELETE /api/stories', () => delete_from_list(json_req('DELETE', '/api/stories', { id: 's1' })), 'delete_story'],
  ['PATCH /api/story/[id]', () => edit_story(json_req('PATCH', '/api/story/s1', { content: '<p>x</p>' }), params), 'update_story'],
  ['POST /api/story/[id]/audit', () => rerun_audit(json_req('POST', '/api/story/s1/audit'), params), 'save_story_audit'],
  // With no ANTHROPIC_API_KEY in tests, the owner stops right after the gate
  ['POST /api/generate', () => generate(json_req('POST', '/api/generate', { month: 12, day: 1 })), null],
  ['POST /api/health?action=cleanup_stories', () => health_cleanup(json_req('POST', '/api/health?action=cleanup_stories')), 'cleanup_duplicate_stories'],
  ['POST /api/health?action=cleanup_posts', () => health_cleanup(json_req('POST', '/api/health?action=cleanup_posts')), 'cleanup_duplicate_posts'],
  ['POST /api/upload (clear every post)', () => upload(json_req('POST', '/api/upload', { batch_type: 'clear' })), 'clear_posts'],
];

const OWNER = { sub: '8163079', provider: 'github', login: 'boneshakerbike' };
const NOT_OWNER: Array<[string, Record<string, unknown>]> = [
  ['a guest PIN session', { sub: 'guest', provider: 'guest-pin', name: 'Guest' }],
  ['the admin PIN, even on a preview', { sub: 'admin-preview', provider: 'admin-pin' }],
  ['another GitHub account', { sub: '1', provider: 'github', login: 'someone-else' }],
  ['a GitHub session from before provider/login were recorded', { sub: '8163079', name: 'Bill' }],
];

const no_writes = () => { for (const fn of Object.values(writes)) expect(fn).not.toHaveBeenCalled(); };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('ALLOWED_GITHUB_USERS', 'boneshakerbike');
  vi.stubEnv('GUEST_PINS', '4242');
});
afterEach(() => vi.unstubAllEnvs());

describe.each(ROUTES)('%s', (_, call, write) => {
  it('returns 401 when signed out, and writes nothing', async () => {
    token.mockResolvedValue(null);
    const res = await call();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Authentication required' });
    no_writes();
  });

  it.each(NOT_OWNER)('returns 403 to %s, and writes nothing', async (_who, t) => {
    token.mockResolvedValue(t);
    const res = await call();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: OWNER_SIGN_IN_HINT });
    no_writes();
  });

  it('lets the owner through', async () => {
    token.mockResolvedValue(OWNER);
    const res = await call();
    expect([401, 403]).not.toContain(res.status);
    if (write) {
      expect(res.status).toBe(200);
      expect(writes[write]).toHaveBeenCalled();
    }
  });
});

describe('POST /api/health', () => {
  it('no longer accepts a guest PIN header in place of a sign-in', async () => {
    token.mockResolvedValue(null);
    const res = await health_cleanup(json_req('POST', '/api/health?action=cleanup_stories', {}, { 'X-Guest-Pin': '4242' }));
    expect(res.status).toBe(401);
    no_writes();
  });
});
