/**
 * Account and session rules: sign-up, email verification, login, refresh-token rotation with
 * reuse detection, logout and password changes. Every password change ends all other sessions.
 */

import { randomUUID } from "node:crypto"

import { isDuplicateKeyError } from "../../common/utils/query.util"

import { ConflictException, ForbiddenException, Injectable, Logger, UnauthorizedException, BadRequestException } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import { JwtService } from "@nestjs/jwt"

import * as bcrypt from "bcryptjs"
import { Types } from "mongoose"

import type {
  AuthUser,
  ChangePasswordDto,
  ForgotPasswordDto,
  MessageResponse,
  ResetPasswordDto,
  SignInDto,
  SignUpDto,
} from "@linkcraft/contracts"

import {
  generateOpaqueToken,
  hashToken,
  safeEqual,
} from "../../common/utils/token.util"

import type { JwtPayload } from "../../common/interfaces/authenticated-user.interface"
import type { Env } from "../../config/env.validation"
import { MailService } from "../mail/mail.service"

import type { UserDocument } from "../users/schemas/user.schema"
import { UsersRepository } from "../users/users.repository"

import type { IssuedSession } from "./interfaces/issued-session.interface"
import { SessionsRepository } from "./sessions.repository"

import { mustExist, mustBeValid } from "../../common/errors/rules"


const HOUR_MS = 60 * 60 * 1000
const VERIFICATION_TTL_MS = 24 * HOUR_MS
const PASSWORD_RESET_TTL_MS = HOUR_MS
const ROTATION_GRACE_MS = 30_000

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name)
  private readonly bcryptRounds: number
  private readonly decoyHash: string

  constructor(
    private readonly users: UsersRepository,
    private readonly sessions: SessionsRepository,
    private readonly jwt: JwtService,
    private readonly mail: MailService,
    private readonly config: ConfigService<Env, true>
  ) {
    this.bcryptRounds = this.config.get("BCRYPT_ROUNDS", { infer: true })
    this.decoyHash = bcrypt.hashSync(randomUUID(), this.bcryptRounds)
  }

  /** Creates an unverified account and emails a single-use verification link. */
  async signUp(dto: SignUpDto): Promise<MessageResponse> {
    if (await this.users.findByEmail(dto.email)) {
      throw new ConflictException("An account with this email already exists")
    }

    const verificationToken = generateOpaqueToken()
    let user: UserDocument
    try {
      user = await this.users.create({
        email: dto.email,
        name: dto.name,
        passwordHash: await bcrypt.hash(dto.password, this.bcryptRounds),
        roles: [...new Set(dto.roles)],
        emailVerificationTokenHash: hashToken(verificationToken),
        emailVerificationExpires: new Date(Date.now() + VERIFICATION_TTL_MS),
      })
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new ConflictException("An account with this email already exists")
      }
      throw error
    }

    this.dispatch(
      () => this.mail.sendVerificationEmail(user.email, user.name, verificationToken),
      "verification email"
    )
    return { message: "Account created. Check your email to verify it." }
  }

  /** Consumes the verification token and signs the user in, so they land on the dashboard without a second step. */
  async verifyEmail(
    token: string,
    userAgent?: string
  ): Promise<{ message: string; session: IssuedSession }> {
    const user = await this.users.verifyEmailByTokenHash(hashToken(token))
    mustBeValid(user, "This verification link is invalid or has expired")
    const session = await this.startSession(user.id, false, userAgent)
    await this.users.recordLogin(user.id)
    return { message: "Email verified. You are signed in.", session }
  }

  async resendVerification(email: string): Promise<MessageResponse> {
    const user = await this.users.findByEmail(email)
    if (user && !user.isEmailVerified) {
      const token = generateOpaqueToken()
      await this.users.setEmailVerificationToken(
        user.id,
        hashToken(token),
        new Date(Date.now() + VERIFICATION_TTL_MS)
      )
      this.dispatch(
        () => this.mail.sendVerificationEmail(user.email, user.name, token),
        "verification email"
      )
    }
    return { message: "If the account needs verification, a new link has been sent." }
  }

  /** Checks the password against a decoy hash when the email is unknown, so timing does not reveal which emails exist. */
  async signIn(
    dto: SignInDto,
    userAgent?: string
  ): Promise<{ user: AuthUser; session: IssuedSession }> {
    const user = await this.users.findByEmailWithSecrets(dto.email)
    const passwordMatches = await bcrypt.compare(
      dto.password,
      user?.passwordHash ?? this.decoyHash
    )
    if (!user || !passwordMatches) {
      throw new UnauthorizedException("Invalid email or password")
    }
    if (!user.isEmailVerified) {
      throw new ForbiddenException("Verify your email before logging in")
    }

    const session = await this.startSession(user.id, Boolean(dto.remember), userAgent)
    await this.users.recordLogin(user.id)
    return { user: this.toAuthUser(user), session }
  }

  /** Swaps the refresh token for a new pair. A second use of an old token means it was copied, so the session is deleted. */
  async refresh(refreshToken: string | undefined): Promise<IssuedSession | null> {
    const payload = await this.verifyRefreshToken(refreshToken)
    const session = await this.sessions.findActive(payload.sid, payload.sub)
    if (!session) throw new UnauthorizedException("Session expired")

    const presented = hashToken(refreshToken ?? "")
    if (this.isWithinRotationGrace(session.previousTokenHash, session.rotatedAt, presented)) {
      return null
    }
    if (!safeEqual(session.refreshTokenHash, presented)) {
      await this.sessions.deleteOne(session.id, payload.sub)
      throw new UnauthorizedException("Session expired")
    }

    const issued = await this.issueTokens(payload.sub, session.id, session.persistent)
    const rotated = await this.sessions.rotate(
      session.id,
      presented,
      hashToken(issued.refreshToken),
      issued.expiresAt
    )
    return rotated ? issued : null
  }

  async signOut(refreshToken: string | undefined): Promise<void> {
    const payload = await this.verifyRefreshToken(refreshToken).catch(() => null)
    if (payload) await this.sessions.deleteOne(payload.sid, payload.sub)
  }

  async getProfile(userId: string): Promise<AuthUser> {
    const user = await this.users.findById(userId)
    mustExist(user, "User not found")
    return this.toAuthUser(user)
  }

  /** Always answers the same message so the endpoint cannot be used to discover registered emails. */
  async forgotPassword(dto: ForgotPasswordDto): Promise<MessageResponse> {
    const user = await this.users.findByEmail(dto.email)
    if (user) {
      const token = generateOpaqueToken()
      await this.users.setPasswordResetToken(
        user.id,
        hashToken(token),
        new Date(Date.now() + PASSWORD_RESET_TTL_MS)
      )
      this.dispatch(() => this.mail.sendPasswordResetEmail(user.email, token), "reset email")
    }
    return { message: "If an account exists for this email, a reset link has been sent." }
  }

  async resetPassword(dto: ResetPasswordDto): Promise<MessageResponse> {
    const user = await this.users.resetPasswordByTokenHash(
      hashToken(dto.token),
      await bcrypt.hash(dto.password, this.bcryptRounds)
    )
    mustBeValid(user, "This reset link is invalid or has expired")
    await this.sessions.deleteAllForUser(user.id)
    return { message: "Password updated. You can log in now." }
  }

  async changePassword(
    userId: string,
    sessionId: string,
    dto: ChangePasswordDto
  ): Promise<MessageResponse> {
    const user = await this.users.findByIdWithSecrets(userId)
    mustExist(user, "User not found")

    if (!(await bcrypt.compare(dto.currentPassword, user.passwordHash))) {
      throw new BadRequestException("Current password is incorrect")
    }
    await this.users.setPasswordHash(
      user.id,
      await bcrypt.hash(dto.newPassword, this.bcryptRounds)
    )
    await this.sessions.deleteAllForUser(user.id, sessionId)
    return { message: "Password changed. Your other devices were signed out." }
  }

  private async startSession(
    userId: string,
    persistent: boolean,
    userAgent?: string
  ): Promise<IssuedSession> {
    const sessionId = new Types.ObjectId()
    const issued = await this.issueTokens(userId, sessionId.toHexString(), persistent)
    await this.sessions.create({
      _id: sessionId,
      userId,
      refreshTokenHash: hashToken(issued.refreshToken),
      persistent,
      userAgent: userAgent?.slice(0, 200),
      expiresAt: issued.expiresAt,
    })
    return issued
  }

  private async issueTokens(
    userId: string,
    sessionId: string,
    persistent: boolean
  ): Promise<IssuedSession> {
    const payload: JwtPayload = { sub: userId, sid: sessionId }
    const refreshTtl = persistent
      ? this.config.get("JWT_REFRESH_REMEMBER_TTL_SECONDS", { infer: true })
      : this.config.get("JWT_REFRESH_TTL_SECONDS", { infer: true })
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(payload, {
        secret: this.config.get("JWT_ACCESS_SECRET", { infer: true }),
        expiresIn: this.config.get("JWT_ACCESS_TTL_SECONDS", { infer: true }),
      }),
      this.jwt.signAsync(payload, {
        secret: this.config.get("JWT_REFRESH_SECRET", { infer: true }),
        expiresIn: refreshTtl,
        jwtid: randomUUID(),
      }),
    ])
    return {
      accessToken,
      refreshToken,
      persistent,
      expiresAt: new Date(Date.now() + refreshTtl * 1000),
    }
  }

  private isWithinRotationGrace(
    previousHash: string | undefined,
    rotatedAt: Date | undefined,
    presented: string
  ): boolean {
    return Boolean(
      previousHash &&
        rotatedAt &&
        Date.now() - rotatedAt.getTime() < ROTATION_GRACE_MS &&
        safeEqual(previousHash, presented)
    )
  }

  private async verifyRefreshToken(token: string | undefined): Promise<JwtPayload> {
    if (!token) throw new UnauthorizedException("Session expired")
    try {
      return await this.jwt.verifyAsync<JwtPayload>(token, {
        secret: this.config.get("JWT_REFRESH_SECRET", { infer: true }),
      })
    } catch {
      throw new UnauthorizedException("Session expired")
    }
  }

  private toAuthUser(user: UserDocument): AuthUser {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      roles: user.roles,
      isEmailVerified: user.isEmailVerified,
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    }
  }

  private dispatch(send: () => Promise<void>, label: string): void {
    send().catch((error: Error) => {
      this.logger.warn(`Failed to send ${label}: ${error.message}`)
    })
  }
}
