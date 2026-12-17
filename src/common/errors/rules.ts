/**
 * One-line guards used across all services, so rules read as
 * `mustExist(listing, "Listing not found")` instead of `if (!listing) throw new NotFoundException(...)`.
 * The condition always describes the GOOD state; if it is false the matching HTTP error is thrown.
 * AllExceptionsFilter turns every one of these into the standard error JSON, so services never need a try/catch just to report a rule.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common"

import { isDuplicateKeyError } from "../utils/query.util"

/** 404 when the thing does not exist. Also narrows the type, so `value` is non-null afterwards. */
export function mustExist<T>(value: T | null | undefined, message: string): asserts value is T {
  if (value === null || value === undefined || value === false) throw new NotFoundException(message)
}

/** 403 when the caller is not allowed (wrong owner, wrong role). */
export function mustBeAllowed(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ForbiddenException(message)
}

/** 400 when the request is understood but breaks a rule (e.g. event already ended). */
export function mustBeValid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new BadRequestException(message)
}

/** 409 when the action clashes with current state (duplicate, already decided, full). */
export function mustBeFree(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ConflictException(message)
}

/**
 * Runs a write and turns a unique-index violation into a friendly 409.
 * The database index is the real duplicate guard (race-safe); this only translates its error.
 */
export async function orConflict<T>(work: Promise<T>, message: string): Promise<T> {
  try {
    return await work
  } catch (error) {
    if (isDuplicateKeyError(error)) throw new ConflictException(message)
    throw error
  }
}
