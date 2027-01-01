/**
 * Account and session rules: sign-up, email verification, login, refresh-token rotation with
 * reuse detection, logout and password changes. Every password change ends all other sessions.
 *
 * Who calls it: only AuthController (one method per /api/auth route). The controller deals with
 * HTTP (cookies, headers); this file holds every rule, so the rules can be read in one place.
 *
 * Main data flows:
 *   sign-up:  body → bcrypt hash of password → users collection → email with the raw verify token
 *             (the database keeps only the SHA-256 hash of that token)
 *   verify:   ?token → hash → find user with that hash → mark verified → new Session → cookies
 *   sign-in:  body → find user (+ password hash) → bcrypt.compare → new Session row → JWT pair → cookies
 *   refresh:  lc_refresh cookie → verify JWT → load Session → compare token hash → rotate to a new pair
 *   sign-out: lc_refresh cookie → verify JWT → delete that one Session row → controller clears cookies
 *
 * The three kinds of token used here:
 *   - access token  (JWT, short life, JWT_ACCESS_SECRET)  → proves who you are on every API call
 *   - refresh token (JWT, long life, JWT_REFRESH_SECRET)  → only used to get a new token pair
 *   - opaque token  (32 random bytes)                     → email verification and password reset links
 */

import { randomUUID } from "node:crypto"

import { isDuplicateKeyError } from "../../common/utils/query.util"

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import { JwtService } from "@nestjs/jwt"
import { InjectModel } from "@nestjs/mongoose"

import * as bcrypt from "bcryptjs"
import { Model, Types } from "mongoose"

import type {
  AuthUser,
  ChangePasswordDto,
  ForgotPasswordDto,
  MessageResponse,
  ResetPasswordDto,
  SignInDto,
  SignUpDto,
  VerifyEmailDto,
} from "@linkcraft/contracts"

import type { GoogleProfile } from "./strategies/google.strategy"

import {
  generateOpaqueToken,
  generateOtp,
  hashToken,
  safeEqual,
} from "../../common/utils/token.util"

import type { JwtPayload } from "../../common/interfaces/authenticated-user.interface"
import type { Env } from "../../config/env.validation"
import { MailService } from "../mail/mail.service"

import { User, type UserDocument } from "../users/schemas/user.schema"
import { accountState, UsersRepository } from "../users/users.repository"

import type { IssuedSession } from "./interfaces/issued-session.interface"
import { OAuthCode } from "./schemas/oauth-code.schema"
import { SessionsRepository } from "./sessions.repository"

import { mustExist, mustBeValid } from "../../common/errors/rules"


// One hour in milliseconds; the lifetimes below are built from it so they read like plain English.
const HOUR_MS = 60 * 60 * 1000
// Email verification OTP codes expire after 10 minutes and allow at most 5 wrong tries.
const VERIFICATION_TTL_MS = 10 * 60 * 1000
const MAX_OTP_ATTEMPTS = 5
// Reset links hand over the whole account, so they live much shorter: 1 hour.
const PASSWORD_RESET_TTL_MS = HOUR_MS
// After a refresh, the token that was just replaced is still tolerated for 30 seconds.
// Why: two browser tabs (or a retried request) can send the same old token at almost the same
// moment. That is a harmless race, not theft. After 30 s an old token is treated as stolen.
const ROTATION_GRACE_MS = 30_000
// How long a Google OAuth code can be redeemed for a session before it is thrown away.
const GOOGLE_CODE_TTL_MS = 60_000
const MAX_FAILED_LOGINS = 5
const LOGIN_LOCK_MS = 15 * 60 * 1000
const SESSION_MAX_LIFETIME_MS = 30 * 24 * HOUR_MS

/**
 * Business rules for accounts and sessions.
 * Registered as a provider in AuthModule and injected into AuthController.
 * Uses: UsersRepository (users collection), SessionsRepository (sessions collection),
 * JwtService (sign / verify JWTs), MailService (emails) and ConfigService (validated env values).
 */
@Injectable()
export class AuthService {
  // Nest logger tagged "AuthService"; used for mail failures and the commented-out debug lines.
  private readonly logger = new Logger(AuthService.name)
  // bcrypt cost factor from BCRYPT_ROUNDS. Each +1 doubles hashing time, which slows brute force.
  private readonly bcryptRounds: number
  // bcrypt hash of a random value nobody knows. signIn compares against it when the email is
  // unknown, so "no such user" takes as long as "wrong password" and timing leaks nothing.
  private readonly decoyHash: string

  /**
   * Nest creates one AuthService at startup and injects every dependency listed here.
   * The decoy hash is made once in the constructor. hashSync blocks, but only one time during boot,
   * never per request.
   */
  constructor(
    private readonly users: UsersRepository,
    private readonly sessions: SessionsRepository,
    @InjectModel(OAuthCode.name) private readonly oauthCodes: Model<OAuthCode>,
    @InjectModel(User.name) private readonly userModel: Model<User>,
    private readonly jwt: JwtService,
    private readonly mail: MailService,
    private readonly config: ConfigService<Env, true>
  ) {
    // Read once here instead of on every hash. env.validation.ts already limited it to 4..15.
    this.bcryptRounds = this.config.get("BCRYPT_ROUNDS", { infer: true })
    // randomUUID() makes the decoy password unguessable, so the decoy can never match a real login.
    this.decoyHash = bcrypt.hashSync(randomUUID(), this.bcryptRounds)
  }

  /**
   * Creates an unverified account and emails a single-use verification link.
   *
   * Flow: POST /api/auth/sign-up body → is the email taken? → bcrypt hash of the password →
   *       insert user (with only the SHA-256 hash of the verify token) → email the raw token.
   *
   * @param dto - body already checked by SignUpSchema: name, email (trimmed + lowercased), password, roles.
   * @returns a plain message. The user is NOT signed in yet; they must click the email link first.
   * @throws ConflictException (409) when an account with this email already exists.
   *
   * Security notes:
   * - The raw token exists only inside the email. The database stores hashToken(token), so someone
   *   who reads the database still cannot verify accounts.
   * - The email is sent in the background (see dispatch), so a slow or broken SMTP server neither
   *   slows nor fails the sign-up. The user can ask for a new link with resend-verification.
   * - Unlike forgot-password, this route does say "email taken" (the form needs it). The route is
   *   throttled to 5 calls per hour per IP, which keeps email probing slow.
   */
  async signUp(dto: SignUpDto): Promise<MessageResponse> {
    // Friendly early check. On its own it is not race-safe; the unique index on email (catch below)
    // is the real guard.
    const existing = await this.users.findByEmail(dto.email)
    if (existing?.isEmailVerified) {
      throw new ConflictException("An account with this email already exists")
    }

    // 6-digit numeric OTP. The raw digits go in the email; only the email-scoped SHA-256 hash is saved.
    const otp = generateOtp()
    const pending = {
      name: dto.name,
      // bcrypt adds a random salt and is slow on purpose, so a leaked hash is very hard to crack.
      passwordHash: await bcrypt.hash(dto.password, this.bcryptRounds),
      roles: dto.roles,
      // Store the HASH only. verifyEmail later hashes email + otp and compares in constant time.
      emailVerificationTokenHash: this.hashOtp(dto.email, otp),
      // The code stops working 10 minutes from now.
      emailVerificationExpires: new Date(Date.now() + VERIFICATION_TTL_MS),
    }
    // Declared outside the try block so it can still be used after the try/catch.
    let user: UserDocument
    try {
      if (existing) {
        const replaced = await this.userModel
          .findOneAndUpdate(
            { _id: existing.id, isEmailVerified: false },
            {
              $set: { ...pending, hasPassword: true, emailVerificationAttempts: 0, failedLoginAttempts: 0 },
              $unset: { loginLockedUntil: "", passwordResetTokenHash: "", passwordResetExpires: "" },
            },
            { returnDocument: "after" }
          )
          .exec()
        if (!replaced) throw new ConflictException("An account with this email already exists")
        user = replaced
      } else {
        user = await this.users.create({ email: dto.email, ...pending })
      }
    } catch (error) {
      // Two sign-ups with the same email at the same moment can both pass the early check.
      // MongoDB's unique index then rejects the second insert with code 11000; answer with the same 409.
      if (isDuplicateKeyError(error)) {
        throw new ConflictException("An account with this email already exists")
      }
      // Anything else (database down, etc.) is unexpected: rethrow so AllExceptionsFilter sends a 500.
      throw error
    }

    // this.logger.debug(`sign-up: created user ${user.id} (${user.email}), sending verification OTP`)
    // Fire-and-forget: the email is not awaited. dispatch() logs a warning if sending fails.
    this.dispatch(
      () => this.mail.sendVerificationEmail(user.email, user.name, otp),
      "verification email"
    )
    return { message: "Account created. Check your email for the 6-digit code." }
  }

  /**
   * Verifies a 6-digit email OTP and signs the user in so they can head straight to onboarding.
   *
   * Flow: POST /api/auth/verify-email { email, otp } → load verification hash/attempts → check expiry →
   *       constant-time compare (burning the OTP after 5 wrong guesses) → mark verified → new Session → cookies.
   */
  async verifyEmail(
    dto: VerifyEmailDto,
    userAgent?: string
  ): Promise<{ message: string; session: IssuedSession }> {
    const candidate = await this.userModel
      .findOneAndUpdate(
        {
          email: dto.email,
          isEmailVerified: false,
          emailVerificationTokenHash: { $exists: true },
          emailVerificationExpires: { $gt: new Date() },
          emailVerificationAttempts: { $lt: MAX_OTP_ATTEMPTS },
        },
        { $inc: { emailVerificationAttempts: 1 } },
        { returnDocument: "after" }
      )
      .select("+emailVerificationTokenHash +emailVerificationAttempts")
      .exec()
    // console.debug("[auth] verify-email candidate found:", Boolean(candidate))
    if (!candidate?.emailVerificationTokenHash) {
      throw new BadRequestException("This verification code is invalid or has expired")
    }

    const expectedHash = this.hashOtp(dto.email, dto.otp)
    if (!safeEqual(candidate.emailVerificationTokenHash, expectedHash)) {
      if ((candidate.emailVerificationAttempts ?? 0) >= MAX_OTP_ATTEMPTS) {
        throw new BadRequestException("Too many wrong attempts. Request a new verification code.")
      }
      throw new BadRequestException("This verification code is invalid or has expired")
    }

    // Atomic conditional write ensures two simultaneous submits cannot consume the same OTP twice.
    const verified = await this.users.verifyEmailByOtpHash(candidate.id, expectedHash)
    mustBeValid(verified, "This verification code is invalid or has expired")

    // persistent=false: browser-session cookies, because the user never ticked "keep me signed in".
    const session = await this.startSession(verified.id, false, userAgent)
    // Save "last login" time; the profile and admin screens show it.
    await this.users.recordLogin(verified.id)
    this.dispatch(
      () => this.mail.sendWelcomeEmail(verified.email, verified.name, verified.roles),
      "welcome email"
    )
    return { message: "Email verified. You are signed in.", session }
  }

  /**
   * Sends a fresh 6-digit verification code to an account that is not verified yet.
   * Always returns the same generic message to prevent email enumeration.
   */
  async resendVerification(email: string): Promise<MessageResponse> {
    const user = await this.users.findByEmail(email)
    // this.logger.debug(`resend-verification: ${email} found=${Boolean(user)} verified=${user?.isEmailVerified}`)
    // Only unverified accounts get a code; unknown or already verified emails quietly do nothing.
    if (user && !user.isEmailVerified) {
      const otp = generateOtp()
      // Replace the stored hash + expiry and reset attempts to 0, so the old code is dead.
      await this.users.setEmailVerificationToken(
        user.id,
        this.hashOtp(user.email, otp),
        new Date(Date.now() + VERIFICATION_TTL_MS)
      )
      this.dispatch(
        () => this.mail.sendVerificationEmail(user.email, user.name, otp),
        "verification email"
      )
    }
    return { message: "If the account needs verification, a new code has been sent." }
  }

  /** Binds the 6-digit OTP to the account email so hashes cannot be compared across users. */
  private hashOtp(email: string, otp: string): string {
    return hashToken(`${email.toLowerCase()}:${otp}`)
  }

  /**
   * Checks the password against a decoy hash when the email is unknown, so timing does not reveal which emails exist.
   *
   * Flow: POST /api/auth/sign-in body → load user (+ password hash) → bcrypt.compare →
   *       email must be verified → new Session row + token pair → controller writes the cookies.
   *
   * @param dto - email, password and optional remember ("keep me signed in").
   * @param userAgent - User-Agent header, stored on the session.
   * @returns the public user shape (no secrets) and the new session tokens.
   * @throws UnauthorizedException (401) "Invalid email or password" for an unknown email OR a wrong
   *         password. One message for both, so an attacker cannot tell which part was wrong.
   * @throws ForbiddenException (403) when the password is right but the email is not verified yet.
   */
  async signIn(
    dto: SignInDto,
    userAgent?: string
  ): Promise<{ user: AuthUser; session: IssuedSession }> {
    // passwordHash is select:false in the schema, so this query asks for it explicitly.
    const user = await this.users.findByEmailWithSecrets(dto.email)
    if (user?.loginLockedUntil && user.loginLockedUntil > new Date()) {
      throw new HttpException(
        "Too many failed login attempts. Try again in 15 minutes or reset your password.",
        HttpStatus.TOO_MANY_REQUESTS
      )
    }
    // Always run bcrypt.compare, even without a user. Comparing against the decoy hash costs the same
    // time, so the response time does not reveal whether the email is registered.
    const passwordMatches = await bcrypt.compare(
      dto.password,
      user?.passwordHash ?? this.decoyHash
    )
    // this.logger.debug(`sign-in: ${dto.email} userFound=${Boolean(user)} passwordMatches=${passwordMatches}`)
    if (!user || !passwordMatches) {
      if (user) {
        await this.users.recordFailedLogin(user.id, MAX_FAILED_LOGINS, LOGIN_LOCK_MS)
      }
      throw new UnauthorizedException("Invalid email or password")
    }
    // Checked only AFTER the password, so this hint is shown only to someone who knows the password.
    if (!user.isEmailVerified) {
      throw new ForbiddenException("Verify your email before logging in")
    }

    // remember=true → persistent session: longer refresh lifetime and cookies that survive a restart.
    const session = await this.startSession(user.id, Boolean(dto.remember), userAgent)
    await this.users.resetLoginSecurity(user.id)
    return { user: this.toAuthUser(user), session }
  }

  /**
   * Swaps the refresh token for a new pair. A second use of an old token means it was copied, so the session is deleted.
   *
   * Flow: POST /api/auth/refresh (lc_refresh cookie) → check JWT signature + expiry →
   *       load the Session row → compare hashes → sign a new pair → save the new hash (compare-and-swap).
   *
   * What can happen to the token the browser sent:
   *   1. It is the CURRENT token           → rotate: return a brand-new access + refresh pair.
   *   2. It is the PREVIOUS token, < 30 s  → harmless race (two tabs refreshed together):
   *                                           return null = "already refreshed, keep your cookies".
   *   3. Anything else (an older token)   → refresh token REUSE. Someone kept a copy of an old token,
   *                                           so the whole session is deleted. Thief and real user are
   *                                           both signed out and the real user simply logs in again.
   *
   * @param refreshToken - raw value of the lc_refresh cookie (undefined when the cookie is missing).
   * @returns the new session tokens, or null when cookies should stay as they are (grace window or
   *          another request won the rotation race).
   * @throws UnauthorizedException (401) "Session expired" when the token is missing, invalid or expired,
   *         the session no longer exists, or reuse was detected. The controller then clears all cookies.
   */
  async refresh(refreshToken: string | undefined): Promise<IssuedSession | null> {
    // Step 1: check signature (JWT_REFRESH_SECRET) and expiry. Throws 401 when anything is wrong.
    const payload = await this.verifyRefreshToken(refreshToken)
    // Step 2: the session row must still exist and not be expired. Filtering by userId too means a
    // token can never touch a session that belongs to another user.
    const session = await this.sessions.findActive(payload.sid, payload.sub)
    // this.logger.debug(`refresh: sid=${payload.sid} user=${payload.sub} sessionFound=${Boolean(session)}`)
    // No row = signed out, password changed, expired, or already killed by reuse detection.
    if (!session) throw new UnauthorizedException("Session expired")

    // The database keeps only hashes of refresh tokens, so hash what the browser sent before comparing.
    const presented = hashToken(refreshToken ?? "")
    // Step 3a: the token that was replaced a moment ago → another tab already refreshed. Change nothing.
    if (this.isWithinRotationGrace(session.previousTokenHash, session.rotatedAt, presented)) {
      // this.logger.debug(`refresh: sid=${session.id} old token inside the 30 s grace window, cookies kept`)
      return null
    }
    // Step 3b: not the current token and not a fresh race → a copied (stolen) token. Kill the session.
    // safeEqual compares in constant time, so the check does not leak how many characters matched.
    if (!safeEqual(session.refreshTokenHash, presented)) {
      // this.logger.debug(`refresh: REUSE detected, deleting session ${session.id} of user ${payload.sub}`)
      await this.sessions.deleteOne(session.id, payload.sub)
      throw new UnauthorizedException("Session expired")
    }

    // Step 4: sign a new pair for the same session id, keeping the same "remember me" choice.
    const issued = await this.issueTokens(
      payload.sub,
      session.id,
      session.persistent,
      session.createdAt.getTime()
    )
    // Step 5: save the new hash ONLY IF the stored hash is still the one checked above (compare-and-swap).
    // The old hash is kept as previousTokenHash so the grace check in step 3a can recognise it.
    const rotated = await this.sessions.rotate(
      session.id,
      presented,
      hashToken(issued.refreshToken),
      issued.expiresAt
    )
    // this.logger.debug(`refresh: sid=${session.id} rotated=${Boolean(rotated)}`)
    // rotated === null → a parallel request rotated first and its response sets the cookies,
    // so the unsaved pair from this call is thrown away and the controller leaves cookies alone.
    return rotated ? issued : null
  }

  /**
   * Ends the session of the current device only; other devices stay signed in.
   *
   * @param refreshToken - raw lc_refresh cookie (may be missing, expired or garbage).
   * @returns nothing. It never throws for a bad token: sign-out must always succeed so the controller
   *          can go on and clear the cookies.
   *
   * Only the session named inside the token (sid) is deleted, and only if it belongs to that user (sub).
   */
  async signOut(refreshToken: string | undefined): Promise<void> {
    // .catch(() => null) swallows the 401 from verifyRefreshToken: a bad token means "nothing to delete".
    const payload = await this.verifyRefreshToken(refreshToken).catch(() => null)
    // console.debug("[auth] sign-out for session", payload?.sid ?? "(no valid refresh token)")
    if (payload) await this.sessions.deleteOne(payload.sid, payload.sub)
  }

  /**
   * Returns the signed-in user's public profile for GET /api/auth/me.
   *
   * @param userId - id from request.user, which JwtStrategy filled in from the access token.
   * @returns AuthUser (never the password hash or tokens).
   * @throws NotFoundException (404) if the user was deleted after the token was issued.
   */
  async getProfile(userId: string): Promise<AuthUser> {
    const user = await this.users.findById(userId)
    mustExist(user, "User not found")
    return this.toAuthUser(user)
  }

  /**
   * Always answers the same message so the endpoint cannot be used to discover registered emails.
   *
   * Flow: POST /api/auth/forgot-password → does the user exist? → new random token → save its hash
   *       with a 1 hour expiry → email the raw token inside a /reset-password link (in the background).
   *
   * @param dto - { email }, already trimmed and lowercased.
   * @returns the same message for known and unknown emails.
   *
   * Only the SHA-256 hash is stored, so a database leak does not give anyone a working reset link.
   * The controller throttles this route to 3 calls per hour per IP to stop email spam.
   */
  async forgotPassword(dto: ForgotPasswordDto): Promise<MessageResponse> {
    const user = await this.users.findByEmail(dto.email)
    // this.logger.debug(`forgot-password: ${dto.email} found=${Boolean(user)}`)
    if (user) {
      const token = generateOpaqueToken()
      // Overwrites any earlier reset token, so only the newest link works.
      await this.users.setPasswordResetToken(
        user.id,
        hashToken(token),
        new Date(Date.now() + PASSWORD_RESET_TTL_MS)
      )
      this.dispatch(() => this.mail.sendPasswordResetEmail(user.email, token), "reset email")
    }
    return { message: "If an account exists for this email, a reset link has been sent." }
  }

  /**
   * Sets a new password with the token from a reset email, then signs out every device.
   *
   * @param dto - { token, password }. The password already passed the strength rules (passwordSchema).
   * @returns a message telling the user to log in.
   * @throws BadRequestException (400) when the token is unknown, already used, or older than 1 hour.
   *
   * Why sign out everywhere: a reset usually means someone else may know the old password, so every
   * session opened with it must end now.
   */
  async resetPassword(dto: ResetPasswordDto): Promise<MessageResponse> {
    // One atomic update: find the user whose stored reset hash matches and has not expired, save the
    // new bcrypt hash and delete the token in the same query, so one link can never be used twice.
    const user = await this.users.resetPasswordByTokenHash(
      hashToken(dto.token),
      await bcrypt.hash(dto.password, this.bcryptRounds)
    )
    // console.debug("[auth] reset-password token matched a user:", Boolean(user))
    mustBeValid(user, "This reset link is invalid or has expired")
    await this.userModel
      .updateOne(
        { _id: user.id, isEmailVerified: false },
        {
          $set: { isEmailVerified: true, emailVerificationAttempts: 0 },
          $unset: { emailVerificationTokenHash: "", emailVerificationExpires: "" },
        }
      )
      .exec()
    // No session is kept: the person resetting is not signed in on this request.
    await this.sessions.deleteAllForUser(user.id)
    this.dispatch(
      () => this.mail.sendPasswordChangedEmail(user.email, user.name),
      "password changed email"
    )
    return { message: "Password updated. You can log in now." }
  }

  /**
   * Changes the password of a signed-in user and signs out every OTHER device.
   *
   * Flow: POST /api/auth/change-password → load user with hash → check the current password →
   *       save the new bcrypt hash → delete every session except the one making this request.
   *
   * @param userId - from request.user (filled in by JwtStrategy).
   * @param sessionId - current session id (the sid claim); this device stays signed in.
   * @param dto - { currentPassword, newPassword }.
   * @throws NotFoundException (404) if the user no longer exists.
   * @throws BadRequestException (400) if currentPassword is wrong. 400 and not 401 on purpose: a 401
   *         would make the frontend think the session expired, try a refresh and maybe sign out.
   */
  async changePassword(
    userId: string,
    sessionId: string,
    dto: ChangePasswordDto
  ): Promise<MessageResponse> {
    // The hash is select:false by default; it is needed here to check the current password.
    const user = await this.users.findByIdWithSecrets(userId)
    mustExist(user, "User not found")
    if (user.hasPassword === false) {
      throw new BadRequestException(
        "Your account uses Google Sign-In. Use Forgot password to set a password first."
      )
    }

    // Asking for the current password again stops someone at an unlocked, signed-in device from
    // quietly taking over the account.
    if (!(await bcrypt.compare(dto.currentPassword, user.passwordHash))) {
      throw new BadRequestException("Current password is incorrect")
    }
    await this.users.setPasswordHash(
      user.id,
      await bcrypt.hash(dto.newPassword, this.bcryptRounds)
    )
    // Keep this device's session (exceptId = sessionId) and delete all the others.
    await this.sessions.deleteAllForUser(user.id, sessionId)
    this.dispatch(
      () => this.mail.sendPasswordChangedEmail(user.email, user.name),
      "password changed email"
    )
    return { message: "Password changed. Your other devices were signed out." }
  }

  /**
   * Creates a Session row and the token pair that points at it. Used by signIn and verifyEmail.
   *
   * @param userId - owner of the new session.
   * @param persistent - true = "keep me signed in" (long refresh lifetime, cookies survive a restart).
   * @param userAgent - optional browser description; cut to 200 characters.
   * @returns the token pair and expiry, for the controller to write as cookies.
   */
  private async startSession(
    userId: string,
    persistent: boolean,
    userAgent?: string
  ): Promise<IssuedSession> {
    // Make the id first, so it can go inside the JWTs (sid claim) before the row is saved.
    const sessionId = new Types.ObjectId()
    const issued = await this.issueTokens(userId, sessionId.toHexString(), persistent)
    await this.sessions.create({
      _id: sessionId,
      userId,
      // Only the HASH of the refresh token is stored; a copy of the database cannot be used to refresh.
      refreshTokenHash: hashToken(issued.refreshToken),
      persistent,
      // The client controls this header and it can be any length; cap it so one request cannot bloat the DB.
      userAgent: userAgent?.slice(0, 200),
      // Same moment the refresh token dies; the TTL index on expiresAt then deletes the row by itself.
      expiresAt: issued.expiresAt,
    })
    // this.logger.debug(`session started: sid=${sessionId.toHexString()} user=${userId} persistent=${persistent}`)
    return issued
  }

  /**
   * Signs a new access token and refresh token for one session.
   *
   * @param userId - goes into the "sub" (subject) claim.
   * @param sessionId - goes into the "sid" claim, so every request can check the session still exists.
   * @param persistent - picks the refresh lifetime: JWT_REFRESH_REMEMBER_TTL_SECONDS (default 30 days)
   *                     or JWT_REFRESH_TTL_SECONDS (default 7 days).
   * @returns both tokens, the persistent flag, and when the refresh token expires.
   *
   * The two tokens are signed with DIFFERENT secrets, so an access token is never accepted as a refresh
   * token, and the other way round.
   */
  private async issueTokens(
    userId: string,
    sessionId: string,
    persistent: boolean,
    sessionStartedAt = Date.now()
  ): Promise<IssuedSession> {
    // Only ids go in the token. Roles and email are read fresh from the database on every request.
    const payload: JwtPayload = { sub: userId, sid: sessionId }
    const refreshTtl = persistent
      ? this.config.get("JWT_REFRESH_REMEMBER_TTL_SECONDS", { infer: true })
      : this.config.get("JWT_REFRESH_TTL_SECONDS", { infer: true })
    // Sign both tokens at the same time instead of one after the other.
    const [accessToken, refreshToken] = await Promise.all([
      // Access token: short life (JWT_ACCESS_TTL_SECONDS, default 15 minutes), sent with every API call.
      this.jwt.signAsync(payload, {
        secret: this.config.get("JWT_ACCESS_SECRET", { infer: true }),
        expiresIn: this.config.get("JWT_ACCESS_TTL_SECONDS", { infer: true }),
      }),
      // Refresh token: long life, only ever sent to /api/auth/*.
      // jwtid (a random UUID) makes every refresh token unique. Without it, two tokens signed for the
      // same session in the same second would be identical, give the same hash, and break both the
      // rotation compare-and-swap and reuse detection.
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
      // TTL is in seconds; Date works in milliseconds.
      expiresAt: new Date(
        Math.min(Date.now() + refreshTtl * 1000, sessionStartedAt + SESSION_MAX_LIFETIME_MS)
      ),
    }
  }

  /**
   * True when the token the browser sent is the one that was replaced less than 30 seconds ago.
   * That is the "two tabs refreshed at once" case and must NOT be treated as token theft.
   *
   * @param previousHash - hash of the token that was current before the last rotation (if any).
   * @param rotatedAt - when that last rotation happened (if any).
   * @param presented - hash of the token the browser just sent.
   */
  private isWithinRotationGrace(
    previousHash: string | undefined,
    rotatedAt: Date | undefined,
    presented: string
  ): boolean {
    // All must hold: a rotation happened, it was less than 30 s ago, and the token equals the old one.
    return Boolean(
      previousHash &&
        rotatedAt &&
        Date.now() - rotatedAt.getTime() < ROTATION_GRACE_MS &&
        safeEqual(previousHash, presented)
    )
  }

  /**
   * Checks a refresh JWT's signature (JWT_REFRESH_SECRET) and expiry and returns its { sub, sid } payload.
   *
   * @param token - raw lc_refresh cookie value, or undefined when the cookie is missing.
   * @returns the decoded payload: sub = user id, sid = session id.
   * @throws UnauthorizedException (401) "Session expired" for a missing, tampered, expired, or
   *         access-secret-signed token. One message for every case, so the client learns nothing extra.
   */
  private async verifyRefreshToken(token: string | undefined): Promise<JwtPayload> {
    // No cookie → nothing to check.
    if (!token) throw new UnauthorizedException("Session expired")
    try {
      return await this.jwt.verifyAsync<JwtPayload>(token, {
        secret: this.config.get("JWT_REFRESH_SECRET", { infer: true }),
      })
    } catch {
      // The JWT library throws different errors (expired, bad signature, malformed); hide them all.
      // this.logger.debug("refresh token rejected by jwt.verifyAsync (expired, tampered or wrong secret)")
      throw new UnauthorizedException("Session expired")
    }
  }

  /**
   * Finds or creates the account behind a Google profile and hands back a one-time code.
   *
   * Flow: GET /api/auth/google/callback (Google already confirmed the email) → find or create the user
   *       → store a short-lived code → the controller redirects the browser to the frontend with it →
   *       the frontend calls POST /api/auth/google/exchange, which redeems the code for real cookies.
   *
   * Why not set cookies here directly: this runs on the backend's own origin (Google must redirect to
   * it directly), not behind the frontend's same-origin proxy, so cookies set at this point would land
   * on the wrong domain. The code is the handoff between the two origins.
   *
   * @param profile - googleId, email and name from GoogleStrategy.validate.
   * @param userAgent - browser User-Agent header, saved on the session once the code is redeemed.
   * @returns a random opaque code, valid once for GOOGLE_CODE_TTL_MS.
   */
  async loginWithGoogle(profile: GoogleProfile, userAgent?: string): Promise<string> {
    const email = profile.email.trim().toLowerCase()
    let user = await this.users.findByEmail(email)
    let shouldSendWelcome = false
    if (!user) {
      user = await this.users.create({
        email,
        name: profile.name,
        passwordHash: await bcrypt.hash(randomUUID(), this.bcryptRounds),
        roles: ["member"],
        isEmailVerified: true,
        hasPassword: false,
      })
      shouldSendWelcome = true
    } else if (!user.isEmailVerified) {
      const claimed = await this.users.claimGoogleVerification(
        user.id,
        await bcrypt.hash(randomUUID(), this.bcryptRounds)
      )
      if (claimed) {
        user = claimed
        shouldSendWelcome = true
      }
    }

    if (shouldSendWelcome) {
      this.dispatch(
        () => this.mail.sendWelcomeEmail(user.email, user.name, user.roles),
        "welcome email"
      )
    }

    const code = generateOpaqueToken()
    await this.oauthCodes.create({
      codeHash: hashToken(code),
      userId: user.id,
      userAgent: userAgent?.slice(0, 200),
      expiresAt: new Date(Date.now() + GOOGLE_CODE_TTL_MS),
    })
    return code
  }

  /**
   * Redeems a one-time Google login code for a real session, exactly like verifyEmail does for email links.
   *
   * @param code - value from the frontend's ?code= query param.
   * @param userAgent - browser User-Agent header, saved on the new session.
   * @throws UnauthorizedException (401) when the code is unknown, already used, or older than 60 s.
   */
  async exchangeGoogleCode(
    code: string,
    userAgent?: string
  ): Promise<{ user: AuthUser; session: IssuedSession }> {
    const entry = await this.oauthCodes
      .findOneAndDelete({
        codeHash: hashToken(code),
        expiresAt: { $gt: new Date() },
      })
      .exec()
    if (!entry) {
      throw new UnauthorizedException("This sign-in link is invalid or has expired")
    }

    const user = await this.users.findById(entry.userId)
    if (!user) throw new UnauthorizedException("This sign-in link is invalid or has expired")

    const session = await this.startSession(user.id, true, entry.userAgent ?? userAgent)
    await this.users.recordLogin(user.id)
    return { user: this.toAuthUser(user), session }
  }

  /**
   * Copies only the safe, public fields of a user document into the AuthUser shape sent to the browser.
   * Building a new object (instead of returning the Mongoose document) makes sure secrets such as
   * passwordHash or token hashes can never be sent by accident.
   */
  private toAuthUser(user: UserDocument): AuthUser {
    return {
      id: user.id,
      email: user.email,
      ...accountState(user),
      isEmailVerified: user.isEmailVerified,
      hasPassword: user.hasPassword !== false,
      // Dates travel in JSON as ISO strings; null when the user has never logged in.
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    }
  }

  /**
   * Starts an email send in the background without waiting for it.
   *
   * @param send - function that starts the email and returns its promise.
   * @param label - short name for the warning log, e.g. "verification email".
   *
   * Why: the HTTP response should not wait for SMTP, and a mail failure should not fail the request
   * (the user can ask for the email again). The .catch also stops an "unhandled promise rejection",
   * which Node would otherwise report as a crash.
   */
  private dispatch(send: () => Promise<void> | undefined, label: string): void {
    try {
      Promise.resolve(send()).catch((error: Error) => {
        // this.logger.debug(error.stack)
        this.logger.warn(`Failed to send ${label}: ${error.message}`)
      })
    } catch (error) {
      this.logger.warn(`Failed to send ${label}: ${(error as Error).message}`)
    }
  }
}
