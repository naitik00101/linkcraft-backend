/**
 * What travels through Google in the OAuth "state" parameter and comes back on the callback:
 * next  - where to go after signing in.
 * nonce - random value the web app made for this attempt. It checks the same value on return, so a sign-in
 *         link that was started in someone else's browser is refused (login CSRF).
 */

export interface OAuthState {
  next?: string
  nonce?: string
}

const NONCE = /^[\w-]{16,64}$/
const MAX_NEXT = 500

/** Drops anything malformed; the web app still decides whether `next` is a safe internal path. */
function clean(next: unknown, nonce: unknown): OAuthState {
  return {
    ...(typeof next === "string" && next && next.length <= MAX_NEXT ? { next } : {}),
    ...(typeof nonce === "string" && NONCE.test(nonce) ? { nonce } : {}),
  }
}

export function writeOAuthState(query: { next?: unknown; nonce?: unknown }): string | undefined {
  return new URLSearchParams({ ...clean(query.next, query.nonce) }).toString() || undefined
}

export function readOAuthState(state: unknown): OAuthState {
  if (typeof state !== "string") return {}
  const params = new URLSearchParams(state)
  return clean(params.get("next"), params.get("nonce"))
}
