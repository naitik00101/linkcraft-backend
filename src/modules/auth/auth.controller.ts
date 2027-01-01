/**
 * HTTP layer for accounts and sessions. Cookies are set here; all rules live in AuthService.
 *
 * Every route is under /api/auth ("api" prefix from app.setup.ts + "auth" from @Controller).
 *
 * Request flow for each route:
 *   browser → SameOriginGuard (CSRF) → ThrottlerGuard (rate limit) → JwtAuthGuard (skipped on @Public)
 *   → RolesGuard → ZodValidationPipe (body/query checked against the contracts schemas)
 *   → controller method → AuthService → ResponseInterceptor wraps it as { success, data, timestamp }.
 *   Any error on the way → AllExceptionsFilter → { success: false, statusCode, message, ... }.
 *
 * Cookies written here (through AuthCookiesService):
 *   lc_access  - access JWT, httpOnly, path "/"
 *   lc_refresh - refresh JWT, httpOnly, path "/api/auth" (the browser only sends it to these routes)
 *   lc_session - "1", readable by the frontend, only says "a session exists"
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from "@nestjs/common"

import { ConfigService } from "@nestjs/config"
import { Throttle } from "@nestjs/throttler"

import type { Request, Response } from "express"
import { AUTH_COOKIES } from "@linkcraft/contracts"

import { CurrentUser } from "../../common/decorators/current-user.decorator"

import { Public } from "../../common/decorators/public.decorator"
import { GoogleAuthFailureFilter } from "../../common/filters/google-auth-failure.filter"
import { GoogleAuthGuard } from "../../common/guards/google-auth.guard"
import { readOAuthState } from "../../common/utils/oauth-state.util"

import type { AuthenticatedUser } from "../../common/interfaces/authenticated-user.interface"
import type { Env } from "../../config/env.validation"
import { AuthCookiesService } from "./auth-cookies.service"

import { AuthService } from "./auth.service"

import {
  ChangePasswordBody,
  ForgotPasswordBody,
  GoogleExchangeBody,
  ResendVerificationBody,
  ResetPasswordBody,
  SignInBody,
  SignUpBody,
  VerifyEmailBody,
} from "./dto/auth.dto"
import type { GoogleProfile } from "./strategies/google.strategy"
import type { AuthResponse, MessageResponse } from "@linkcraft/contracts"


// Throttle windows are in milliseconds (@nestjs/throttler v6 uses ms for ttl).
const HOUR_MS = 60 * 60 * 1000

/**
 * Routes for sign-up, email verification, sign-in, token refresh, sign-out, profile and passwords.
 * Registered in AuthModule.controllers. It holds no business rules: it reads cookies and headers,
 * calls AuthService, and writes or clears cookies with AuthCookiesService.
 */
@Controller("auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly cookies: AuthCookiesService,
    private readonly config: ConfigService<Env, true>
  ) {}

  /**
   * POST /api/auth/sign-up — public (no login needed).
   * Throttle: 5 per hour per IP, to stop mass fake-account creation.
   * Body: { name, email, password, roles[] } (SignUpSchema).
   * Cookies: none. The user is signed in only after clicking the email link.
   * Response: 201 { message }.
   */
  @Public()
  @Throttle({ default: { limit: 5, ttl: HOUR_MS } })
  @Post("sign-up")
  signUp(@Body() body: SignUpBody) {
    return this.auth.signUp(body)
  }

  /**
   * POST /api/auth/verify-email — public.
   * Throttle: 10 per 10 minutes per IP (paired with a 5-attempt cap per OTP in AuthService).
   * Body: { email, otp } (VerifyEmailSchema).
   * Cookies: SETS lc_access, lc_refresh, lc_session (browser-session login).
   * Response: 200 { message }.
   */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Post("verify-email")
  @HttpCode(HttpStatus.OK)
  async verifyEmail(
    @Body() body: VerifyEmailBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<MessageResponse> {
    // User-Agent is saved on the session so the user can recognise their devices.
    const { message, session } = await this.auth.verifyEmail(body, req.get("user-agent"))
    // Turn the new session into the three auth cookies on this response.
    this.cookies.set(res, session)
    return { message }
  }

  /**
   * POST /api/auth/resend-verification — public.
   * Throttle: 3 per hour per IP (every call can send an email, so it is kept tight).
   * Body: { email }.
   * Cookies: none.
   * Response: 200 { message }, always the same text so it cannot reveal which emails exist.
   * @HttpCode(200) because nothing is created (Nest's default for POST is 201).
   */
  @Public()
  @Throttle({ default: { limit: 3, ttl: HOUR_MS } })
  @Post("resend-verification")
  @HttpCode(HttpStatus.OK)
  resendVerification(@Body() body: ResendVerificationBody) {
    return this.auth.resendVerification(body.email)
  }

  /**
   * POST /api/auth/sign-in — public.
   * Throttle: 10 per minute per IP, to slow down password guessing.
   * Body: { email, password, remember? } (SignInSchema).
   * Cookies: SETS lc_access, lc_refresh, lc_session. With remember=true they get an expiry date and
   * survive a browser restart; without it they are session cookies.
   * Response: 200 { user }. Tokens are never in the JSON body, only in httpOnly cookies.
   */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post("sign-in")
  @HttpCode(HttpStatus.OK)
  async signIn(
    @Body() body: SignInBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<AuthResponse> {
    const { user, session } = await this.auth.signIn(body, req.get("user-agent"))
    this.cookies.set(res, session)
    return { user }
  }

  /**
   * GET /api/auth/google — public. Starts the Google sign-in redirect.
   * Query: ?next= (optional), the same `next` path the login/signup pages already use, and ?nonce=, a
   * random value the web app checks on return. Both travel through Google in the OAuth "state" param.
   * The guard itself issues the redirect to Google; nothing runs in this method body.
   */
  @Public()
  @UseGuards(GoogleAuthGuard)
  @Get("google")
  googleAuth(): void {}

  /**
   * GET /api/auth/google/callback — public. Google redirects the browser here after consent.
   * GoogleAuthGuard exchanges the code with Google and puts { googleId, email, name } on req.user.
   * Cookies are NOT set on this response: it runs on the backend's own origin (Google requires an
   * exact redirect_uri), not behind the frontend's same-origin proxy, so a cookie set here would be
   * scoped to the wrong domain. Instead this hands the browser a one-time code and redirects it to
   * the frontend, which calls POST /api/auth/google/exchange (through the proxy) to get real cookies.
   * Any failure (consent cancelled, code refused) goes back to /login?error=google, never to raw JSON.
   */
  @Public()
  @UseFilters(GoogleAuthFailureFilter)
  @UseGuards(GoogleAuthGuard)
  @Get("google/callback")
  async googleCallback(@Req() req: Request, @Res() res: Response): Promise<void> {
    const profile = req.user as GoogleProfile
    const code = await this.auth.loginWithGoogle(profile, req.get("user-agent"))
    const { next, nonce } = readOAuthState(req.query.state)
    const frontendUrl = this.config.get("FRONTEND_URL", { infer: true })
    const redirectUrl = new URL("/auth/google/callback", frontendUrl)
    redirectUrl.searchParams.set("code", code)
    if (next) redirectUrl.searchParams.set("next", next)
    if (nonce) redirectUrl.searchParams.set("nonce", nonce)
    res.redirect(redirectUrl.toString())
  }

  /**
   * POST /api/auth/google/exchange — public. Called by the frontend's /auth/google/callback page.
   * Throttle: 10 per minute per IP (same budget as sign-in; a code is single-use regardless).
   * Body: { code } (GoogleExchangeSchema), the one-time code from the redirect above.
   * Cookies: SETS lc_access, lc_refresh, lc_session, same as sign-in.
   * Response: 200 { user }, or 401 if the code is unknown, already used, or older than 60 s.
   */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post("google/exchange")
  @HttpCode(HttpStatus.OK)
  async googleExchange(
    @Body() body: GoogleExchangeBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<AuthResponse> {
    const { user, session } = await this.auth.exchangeGoogleCode(body.code, req.get("user-agent"))
    this.cookies.set(res, session)
    return { user }
  }

  /**
   * POST /api/auth/refresh — public, because the access token is usually already expired when this
   * runs; the refresh cookie is the proof instead.
   * Throttle: global default (60 per minute per IP).
   * Body: none. Reads the lc_refresh cookie (sent here because its path is /api/auth).
   * Cookies: on success SETS fresh lc_access + lc_refresh + lc_session (unless another request already
   * rotated the token; then cookies stay as they are). On ANY failure CLEARS all three cookies.
   * Response: 200 { message } or 401 "Session expired".
   * The frontend API client calls this once when a request gets a 401, then retries that request.
   */
  @Public()
  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<MessageResponse> {
    try {
      const session = await this.auth.refresh(req.cookies[AUTH_COOKIES.refresh])
      // null = grace window or lost race; the browser already holds the newest cookies.
      if (session) this.cookies.set(res, session)
      return { message: "Session refreshed" }
    } catch (error) {
      // console.debug("[auth] refresh failed, clearing cookies:", (error as Error).message)
      // Clear cookies first so a dead session stops sending a useless refresh cookie,
      // then rethrow so AllExceptionsFilter still sends the 401 to the client.
      this.cookies.clear(res)
      throw error
    }
  }

  /**
   * POST /api/auth/sign-out — public, so a user whose access token already expired can still sign out.
   * Throttle: global default.
   * Body: none. Reads lc_refresh to know which session row to delete.
   * Cookies: always CLEARS lc_access, lc_refresh, lc_session.
   * Response: 200 { message }. Never fails because of a bad or missing cookie.
   */
  @Public()
  @Post("sign-out")
  @HttpCode(HttpStatus.OK)
  async signOut(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<MessageResponse> {
    await this.auth.signOut(req.cookies[AUTH_COOKIES.refresh])
    this.cookies.clear(res)
    return { message: "Signed out" }
  }

  /**
   * GET /api/auth/me — signed-in only (no @Public, so JwtAuthGuard needs a valid lc_access cookie).
   * Throttle: global default.
   * Cookies: none changed.
   * Response: 200 AuthUser, read fresh from the database (not from the token).
   * The frontend calls it on load to learn who is signed in.
   */
  @Get("me")
  me(@CurrentUser("id") userId: string) {
    return this.auth.getProfile(userId)
  }

  /**
   * POST /api/auth/forgot-password — public.
   * Throttle: 3 per hour per IP (every call can send an email).
   * Body: { email }.
   * Cookies: none.
   * Response: 200 { message }, the same text whether or not the email exists.
   */
  @Public()
  @Throttle({ default: { limit: 3, ttl: HOUR_MS } })
  @Post("forgot-password")
  @HttpCode(HttpStatus.OK)
  forgotPassword(@Body() body: ForgotPasswordBody) {
    return this.auth.forgotPassword(body)
  }

  /**
   * POST /api/auth/reset-password — public (the user is locked out, so they cannot be signed in).
   * Throttle: 5 per 10 minutes per IP, to slow down guessing of reset tokens.
   * Body: { token, password }.
   * Cookies: none set. Every session of the user is deleted in the database, so other devices are
   * signed out on their next request.
   * Response: 200 { message }.
   */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @Post("reset-password")
  @HttpCode(HttpStatus.OK)
  resetPassword(@Body() body: ResetPasswordBody) {
    return this.auth.resetPassword(body)
  }

  /**
   * POST /api/auth/change-password — signed-in only.
   * Throttle: 5 per 10 minutes per IP, to slow down guessing of the current password.
   * Body: { currentPassword, newPassword }.
   * Cookies: none changed. This device keeps its session; all other sessions are deleted.
   * Response: 200 { message }, or 400 when currentPassword is wrong.
   */
  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @Post("change-password")
  @HttpCode(HttpStatus.OK)
  changePassword(@CurrentUser() user: AuthenticatedUser, @Body() body: ChangePasswordBody) {
    // user.sessionId comes from the token's sid claim, so the service knows which session to keep.
    return this.auth.changePassword(user.id, user.sessionId, body)
  }
}
