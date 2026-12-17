/**
 * Helpers for opaque tokens (email verification, password reset).
 * Only the SHA-256 hash is stored, so a database leak does not expose usable links.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto"

export function generateOpaqueToken(): string {
  return randomBytes(32).toString("hex")
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
