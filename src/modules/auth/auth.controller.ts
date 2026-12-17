/**
 * HTTP layer for accounts and sessions. Cookies are set here; all rules live in AuthService.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common"

import { Throttle } from "@nestjs/throttler"

import type { Request, Response } from "express"
import { AUTH_COOKIES } from "@linkcraft/contracts"

import { CurrentUser } from "../../common/decorators/current-user.decorator"

import { Public } from "../../common/decorators/public.decorator"

import type { AuthenticatedUser } from "../../common/interfaces/authenticated-user.interface"
import { AuthCookiesService } from "./auth-cookies.service"

import { AuthService } from "./auth.service"

import {
  ChangePasswordBody,
  ForgotPasswordBody,
  ResendVerificationBody,
  ResetPasswordBody,
  SignInBody,
  SignUpBody,
  VerifyEmailQuery,
} from "./dto/auth.dto"
import type { AuthResponse, MessageResponse } from "@linkcraft/contracts"


const HOUR_MS = 60 * 60 * 1000

@Controller("auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly cookies: AuthCookiesService
  ) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: HOUR_MS } })
  @Post("sign-up")
  signUp(@Body() body: SignUpBody) {
    return this.auth.signUp(body)
  }

  @Public()
  @Get("verify-email")
  async verifyEmail(
    @Query() query: VerifyEmailQuery,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<MessageResponse> {
    const { message, session } = await this.auth.verifyEmail(query.token, req.get("user-agent"))
    this.cookies.set(res, session)
    return { message }
  }

  @Public()
  @Throttle({ default: { limit: 3, ttl: HOUR_MS } })
  @Post("resend-verification")
  @HttpCode(HttpStatus.OK)
  resendVerification(@Body() body: ResendVerificationBody) {
    return this.auth.resendVerification(body.email)
  }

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

  @Public()
  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<MessageResponse> {
    try {
      const session = await this.auth.refresh(req.cookies[AUTH_COOKIES.refresh])
      if (session) this.cookies.set(res, session)
      return { message: "Session refreshed" }
    } catch (error) {
      this.cookies.clear(res)
      throw error
    }
  }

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

  @Get("me")
  me(@CurrentUser("id") userId: string) {
    return this.auth.getProfile(userId)
  }

  @Public()
  @Throttle({ default: { limit: 3, ttl: HOUR_MS } })
  @Post("forgot-password")
  @HttpCode(HttpStatus.OK)
  forgotPassword(@Body() body: ForgotPasswordBody) {
    return this.auth.forgotPassword(body)
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @Post("reset-password")
  @HttpCode(HttpStatus.OK)
  resetPassword(@Body() body: ResetPasswordBody) {
    return this.auth.resetPassword(body)
  }

  @Post("change-password")
  @HttpCode(HttpStatus.OK)
  changePassword(@CurrentUser() user: AuthenticatedUser, @Body() body: ChangePasswordBody) {
    return this.auth.changePassword(user.id, user.sessionId, body)
  }
}
