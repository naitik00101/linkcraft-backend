/**
 * Small helpers shared by every module: slugs, safe search regexes, paging and id validation.
 */

import { randomBytes } from "node:crypto"
import { NotFoundException } from "@nestjs/common"
import { PAGE_SIZE, type Paged } from "@linkcraft/contracts"

const OBJECT_ID = /^[a-f0-9]{24}$/i
const MONGO_DUPLICATE_KEY = 11000

/** "Senior Designer" -> "senior-designer-1a2b3c". The random suffix keeps slugs unique without a lookup. */
export function makeSlug(name: string): string {
  const base =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "item"
  return `${base}-${randomBytes(3).toString("hex")}`
}

/** Case-insensitive "contains" regex. User input is escaped so it can never act as a pattern. */
export function searchRegex(q: string): RegExp {
  return new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")
}

/**
 * Location part of a search filter. Country and state come from dropdowns, so they match exactly.
 * Rows saved before country and state existed only have a city, so a search down to the city still finds those.
 */
export function locationFilter(query: { country?: string; state?: string; city?: string }): Record<string, unknown> {
  const match = (name: string) => (query.city ? { $in: [name, "", null] } : name)
  return {
    ...(query.country ? { country: match(query.country) } : {}),
    ...(query.state ? { state: match(query.state) } : {}),
    ...(query.city ? { city: searchRegex(query.city) } : {}),
  }
}

/** Mongo condition for "no deadline, or a deadline that has not passed" (also matches missing and null). */
export const notExpired = () => ({ $not: { $lt: new Date() } })

/** Converts a 1-based page number to the skip/limit pair Mongo needs. */
export function pageWindow(page: number) {
  return { skip: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE }
}

/** Wraps one page of results in the envelope every list endpoint returns. */
export function paged<T>(items: T[], page: number, total: number): Paged<T> {
  return { items, page, pageSize: PAGE_SIZE, total }
}

export const iso = (date?: Date | null): string | null => (date ? date.toISOString() : null)

/** True when Mongo rejected a write because a unique index already has that value. */
export function isDuplicateKeyError(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === MONGO_DUPLICATE_KEY
}

/** Throws 404 for anything that is not a 24-char hex id, so bad ids never reach a query. */
export function mustBeObjectId(id: string, message: string): void {
  if (!OBJECT_ID.test(id)) throw new NotFoundException(message)
}
