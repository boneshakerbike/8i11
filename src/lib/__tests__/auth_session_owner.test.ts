import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from 'next-auth';
import type { JWT } from 'next-auth/jwt';
import { auth_options } from '../auth';

// The session tells a page whether the viewer is the owner, so owner-only
// buttons (Delete on the archive) show to the owner alone.
async function session_for(token: Record<string, unknown>) {
  const session = await auth_options.callbacks!.session!({
    session: { user: { name: 'x' }, expires: '2099-01-01' } as Session,
    token: token as JWT,
  } as Parameters<NonNullable<typeof auth_options.callbacks>['session'] & object>[0]);
  return (session.user as { is_owner?: boolean; id?: string });
}

beforeEach(() => vi.stubEnv('ALLOWED_GITHUB_USERS', 'boneshakerbike'));
afterEach(() => vi.unstubAllEnvs());

describe('session is_owner', () => {
  it('is true for the owner GitHub sign-in', async () => {
    expect(await session_for({ sub: '8163079', provider: 'github', login: 'boneshakerbike' })).toMatchObject({ id: '8163079', is_owner: true });
  });

  it.each([
    ['a guest PIN session', { sub: 'guest', provider: 'guest-pin' }],
    ['the admin PIN', { sub: 'admin-preview', provider: 'admin-pin' }],
    ['another GitHub account', { sub: '1', provider: 'github', login: 'someone-else' }],
    ['an old GitHub session without provider/login', { sub: '8163079' }],
  ])('is false for %s', async (_, token) => {
    expect((await session_for(token)).is_owner).toBe(false);
  });
});
