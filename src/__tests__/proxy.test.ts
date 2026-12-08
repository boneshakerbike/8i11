import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const token = vi.fn();
vi.mock('next-auth/jwt', () => ({ getToken: () => token() }));

import { config, proxy } from '@/proxy';

const BASE = 'https://8i11.vercel.app';
const req = (method: string, path: string) => new NextRequest(`${BASE}${path}`, { method });

// The proxy's matcher, read as a regular expression over the path. Paths it
// does not match skip the proxy, so their routes must check the login themselves.
const PROXIED = new RegExp(`^${config.matcher[1]}$`);

describe('proxy, signed out', () => {
  beforeEach(() => token.mockResolvedValue(null));

  it.each([
    ['PATCH', '/api/story/s1'],
    ['PUT', '/api/story/s1'],
    ['DELETE', '/api/story/s1'],
    ['POST', '/api/story/s1/audit'],
    ['POST', '/api/generate'],
  ])('answers %s %s with 401, not a redirect to the login page', async (method, path) => {
    const res = await proxy(req(method, path));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Authentication required' });
  });

  it.each([
    ['GET', '/api/coros/authorize'],
    ['GET', '/creative/edit/s1'],
  ])('still sends %s %s to the login page', async (method, path) => {
    const res = await proxy(req(method, path));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toMatch(/\/login\?callbackUrl=/);
  });
});

describe('proxy, signed in', () => {
  it('lets an API write through to the route', async () => {
    token.mockResolvedValue({ sub: '8163079', provider: 'github', login: 'boneshakerbike' });
    const res = await proxy(req('PATCH', '/api/story/s1'));
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });
});

describe('proxy matcher', () => {
  it('covers the story edit, audit and generate routes and the editor page', () => {
    for (const path of ['/api/story/s1', '/api/story/s1/audit', '/api/generate', '/creative/edit/s1']) {
      expect(PROXIED.test(path), path).toBe(true);
    }
  });

  it('skips the public archive, story pages and story list, whose writes check the login in the route', () => {
    for (const path of ['/creative/archive', '/story/s1', '/api/stories', '/api/health']) {
      expect(PROXIED.test(path), path).toBe(false);
    }
  });
});
