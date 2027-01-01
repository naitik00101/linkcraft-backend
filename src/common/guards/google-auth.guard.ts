/**
 * Starts (and completes) the Google OAuth redirect. Forwards ?next= and ?nonce= as the OAuth "state" so both
 * survive the round trip to Google and back.
 */

import { ExecutionContext, Injectable } from "@nestjs/common"
import { AuthGuard } from "@nestjs/passport"
import type { Request } from "express"

import { writeOAuthState } from "../utils/oauth-state.util"

@Injectable()
export class GoogleAuthGuard extends AuthGuard("google") {
  getAuthenticateOptions(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>()
    const state = writeOAuthState(request.query)
    return state ? { state } : undefined
  }
}
