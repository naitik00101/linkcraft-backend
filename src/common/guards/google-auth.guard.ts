/**
 * Starts (and completes) the Google OAuth redirect. Forwards ?next= as the OAuth "state" so the
 * post-login redirect survives the round trip to Google and back.
 */

import { ExecutionContext, Injectable } from "@nestjs/common"
import { AuthGuard } from "@nestjs/passport"
import type { Request } from "express"

@Injectable()
export class GoogleAuthGuard extends AuthGuard("google") {
  getAuthenticateOptions(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>()
    const next = typeof request.query.next === "string" ? request.query.next : undefined
    return next ? { state: next } : undefined
  }
}
