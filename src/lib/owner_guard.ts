/**
 * Server-side gate for changes only the owner may make: editing, deleting,
 * auditing or generating stories, and clearing, importing or de-duplicating
 * posts. Stories are public to read; changing them is the owner's alone.
 *
 * Signed out: 401. Signed in but not the owner's GitHub sign-in (a guest PIN,
 * the admin PIN, or an old session without provider/login): 403. The admin
 * PIN is refused too, even on a preview, because previews share the
 * production database. Hiding a button in a page is never the check; this is.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { OWNER_SIGN_IN_HINT, is_owner_token } from '@/lib/owner';

/** Null when the request is the owner's; otherwise the response to return. */
export async function deny_unless_owner(request: NextRequest): Promise<NextResponse | null> {
  const token = await getToken({ req: request });
  if (!token) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  if (!is_owner_token(token)) return NextResponse.json({ error: OWNER_SIGN_IN_HINT }, { status: 403 });
  return null;
}
