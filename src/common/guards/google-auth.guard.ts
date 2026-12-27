/**
 * Starts (and completes) the Google OAuth redirect. The OAuth "state" is "<nonce>.<next>": the nonce
 * is also kept in a short-lived httpOnly cookie and must match on the callback (login CSRF), and
 * ?next= rides along so the post-login redirect survives the round trip to Google and back.
 */

import { ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { AuthGuard } from "@nestjs/passport"
import type { CookieOptions, Request, Response } from "express"

import type { Env } from "../../config/env.validation"

import { generateOpaqueToken, safeEqual } from "../utils/token.util"

const STATE_COOKIE = "lc_oauth_state"

@Injectable()
export class GoogleAuthGuard extends AuthGuard("google") {
  private readonly cookieOptions: CookieOptions

  constructor(config: ConfigService<Env, true>) {
    super()
    this.cookieOptions = {
      httpOnly: true,
      sameSite: "lax",
      secure: config.get("NODE_ENV", { infer: true }) === "production",
      path: "/api/auth/google",
    }
  }

  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>()
    if (request.path.endsWith("/callback")) {
      const response = context.switchToHttp().getResponse<Response>()
      const state = typeof request.query.state === "string" ? request.query.state : ""
      const nonce = state.split(".")[0]
      const expected: unknown = request.cookies?.[STATE_COOKIE]
      response.clearCookie(STATE_COOKIE, this.cookieOptions)
      if (typeof expected !== "string" || !nonce || !safeEqual(expected, nonce)) {
        throw new UnauthorizedException("Google sign-in could not be verified. Please try again.")
      }
    }
    return super.canActivate(context)
  }

  getAuthenticateOptions(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>()
    if (request.path.endsWith("/callback")) return undefined
    const nonce = generateOpaqueToken()
    context
      .switchToHttp()
      .getResponse<Response>()
      .cookie(STATE_COOKIE, nonce, { ...this.cookieOptions, maxAge: 10 * 60_000 })
    const next = typeof request.query.next === "string" ? request.query.next : ""
    return { state: `${nonce}.${next}` }
  }
}
