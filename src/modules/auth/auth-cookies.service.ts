/**
 * Writes the auth cookies. Access and refresh tokens are httpOnly (invisible to page scripts);
 * lc_session is a readable flag only, used by the frontend to skip a pointless /auth/me call.
 */

import { Injectable } from "@nestjs/common"

import { ConfigService } from "@nestjs/config"

import type { CookieOptions, Response } from "express"
import { AUTH_COOKIES } from "@linkcraft/contracts"


import type { Env } from "../../config/env.validation"
import type { IssuedSession } from "./interfaces/issued-session.interface"

const REFRESH_COOKIE_PATH = "/api/auth"

@Injectable()
export class AuthCookiesService {
  private readonly base: CookieOptions
  private readonly accessMaxAgeMs: number

  constructor(config: ConfigService<Env, true>) {
    this.base = {
      httpOnly: true,
      secure: config.get("NODE_ENV", { infer: true }) === "production",
      sameSite: "lax",
    }
    this.accessMaxAgeMs = config.get("JWT_ACCESS_TTL_SECONDS", { infer: true }) * 1000
  }

  /** Unticked 'keep me signed in' means session cookies that disappear when the browser closes. */
  set(res: Response, session: IssuedSession): void {
    const lifetime = session.persistent ? { expires: session.expiresAt } : {}
    // console.debug("[AuthCookiesService.set] persistent:", session.persistent, "secure:", this.base.secure)
    res.cookie(AUTH_COOKIES.access, session.accessToken, {
      ...this.base,
      path: "/",
      ...(session.persistent ? { maxAge: this.accessMaxAgeMs } : {}),
    })
    // Scope the refresh token cookie to /api/auth so browsers do not send it on every API call.
    res.cookie(AUTH_COOKIES.refresh, session.refreshToken, {
      ...this.base,
      path: REFRESH_COOKIE_PATH,
      ...lifetime,
    })
    // Readable marker cookie so the frontend knows whether a session exists before calling /auth/me.
    res.cookie(AUTH_COOKIES.session, "1", {
      ...this.base,
      httpOnly: false,
      path: "/",
      ...lifetime,
    })
  }

  /** Clear all three auth cookies using matching paths/options so browsers actually remove them. */
  clear(res: Response): void {
    // console.debug("[AuthCookiesService.clear] clearing auth cookies")
    res.clearCookie(AUTH_COOKIES.access, { ...this.base, path: "/" })
    res.clearCookie(AUTH_COOKIES.refresh, { ...this.base, path: REFRESH_COOKIE_PATH })
    res.clearCookie(AUTH_COOKIES.session, { ...this.base, httpOnly: false, path: "/" })
  }
}
