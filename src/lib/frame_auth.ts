/**
 * The Mr Bear photo frame has no session cookie, only
 * `Authorization: Bearer $FRAME_SECRET`. The proxy lets this one path through
 * on that header alone, and the route checks it again.
 */

/** The frame's only route. Exact match; nothing under it is opened. */
export const FRAME_PATH = '/api/frame/today';

/** True when the request carries the frame secret. Fails closed if FRAME_SECRET is unset. */
export function is_frame_authorized(authorization: string | null, secret = process.env.FRAME_SECRET): boolean {
  // Trimmed: a secret pasted into Vercel can pick up a trailing newline
  const s = secret?.trim();
  if (!s || !authorization) return false;
  return same_text(authorization, `Bearer ${s}`);
}

/** Compares every character, so the time taken does not reveal how much of the secret matched. */
function same_text(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}
