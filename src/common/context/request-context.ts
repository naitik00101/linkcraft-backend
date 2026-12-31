import { AsyncLocalStorage } from "node:async_hooks"
import { randomUUID } from "node:crypto"

export interface RequestContext {
  requestId: string
  userId?: string
  method: string
  path: string
  startedAt: number
}

const SAFE_REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/

export const requestContext = new AsyncLocalStorage<RequestContext>()

export function requestIdFrom(header: string | string[] | undefined): string {
  return typeof header === "string" && SAFE_REQUEST_ID.test(header) ? header : randomUUID()
}

export function setContextUserId(userId: string): void {
  const store = requestContext.getStore()
  if (store) store.userId = userId
}

export function contextFields(): { requestId?: string; userId?: string; elapsedMs?: number } {
  const store = requestContext.getStore()
  if (!store) return {}
  return { requestId: store.requestId, userId: store.userId, elapsedMs: Date.now() - store.startedAt }
}
