/**
 * All reads and writes of the users collection. Secrets (password hash, tokens) are excluded unless asked for.
 */

import { Injectable } from "@nestjs/common"

import { InjectModel } from "@nestjs/mongoose"

import { Model } from "mongoose"

import type { AuthUser, LoginRole, UserRole } from "@linkcraft/contracts"

import { User, UserDocument } from "./schemas/user.schema"

export function accountState(user: User): Pick<AuthUser, "name" | "roles" | "lastRole" | "loginRole" | "hiddenRoles" | "onboardedRoles"> {
  const roles: UserRole[] = user.roles?.length ? user.roles : ["member"]
  return {
    name: user.name?.trim() || user.email?.split("@")[0] || "Member",
    roles,
    lastRole: user.lastRole && roles.includes(user.lastRole) ? user.lastRole : null,
    loginRole: user.loginRole ?? "last",
    hiddenRoles: (user.hiddenRoles ?? []).filter((role) => roles.includes(role)),
    onboardedRoles: (user.onboardedRoles ?? []).filter((role) => roles.includes(role)),
  }
}

interface CreateUserInput {
  email: string
  name: string
  passwordHash: string
  roles: UserRole[]
  emailVerificationTokenHash?: string
  emailVerificationExpires?: Date
  isEmailVerified?: boolean
  hasPassword?: boolean
}

@Injectable()
export class UsersRepository {
  constructor(@InjectModel(User.name) private readonly model: Model<User>) {}

  findById(id: string): Promise<UserDocument | null> {
    return this.model.findById(id).exec()
  }

  findByEmail(email: string): Promise<UserDocument | null> {
    return this.model.findOne({ email }).exec()
  }

  /** Loads verification hash, expiry, and attempt counter for OTP verification. */
  findByEmailWithVerification(email: string): Promise<UserDocument | null> {
    return this.model
      .findOne({ email })
      .select("+emailVerificationTokenHash +emailVerificationExpires +emailVerificationAttempts")
      .exec()
  }

  findByEmailWithSecrets(email: string): Promise<UserDocument | null> {
    return this.model
      .findOne({ email })
      .select("+passwordHash +failedLoginAttempts +loginLockedUntil")
      .exec()
  }

  findByIdWithSecrets(id: string): Promise<UserDocument | null> {
    return this.model.findById(id).select("+passwordHash").exec()
  }

  markOnboarded(id: string, role: UserRole): Promise<UserDocument | null> {
    return this.model
      .findOneAndUpdate({ _id: id, roles: role }, { $addToSet: { onboardedRoles: role } }, { returnDocument: "after" })
      .exec()
  }

  create(input: CreateUserInput): Promise<UserDocument> {
    return this.model.create(input)
  }

  /** Marks the account verified only when the stored OTP hash matches and has not expired. */
  verifyEmailByOtpHash(id: string, otpHash: string): Promise<UserDocument | null> {
    return this.model
      .findOneAndUpdate(
        {
          _id: id,
          isEmailVerified: false,
          emailVerificationTokenHash: otpHash,
          emailVerificationExpires: { $gt: new Date() },
        },
        {
          $set: { isEmailVerified: true, emailVerificationAttempts: 0 },
          $unset: { emailVerificationTokenHash: "", emailVerificationExpires: "" },
        },
        { returnDocument: "after" }
      )
      .exec()
  }

  /** Increments failed OTP guesses and burns the code once maxAttempts is reached. */
  async recordVerificationFailure(id: string, maxAttempts: number): Promise<number> {
    const updated = await this.model
      .findOneAndUpdate(
        { _id: id, isEmailVerified: false, emailVerificationTokenHash: { $exists: true } },
        { $inc: { emailVerificationAttempts: 1 } },
        { returnDocument: "after" }
      )
      .select("+emailVerificationAttempts")
      .exec()
    const attempts = updated?.emailVerificationAttempts ?? 0
    if (attempts >= maxAttempts) {
      await this.model
        .updateOne(
          { _id: id },
          { $unset: { emailVerificationTokenHash: "", emailVerificationExpires: "" } }
        )
        .exec()
    }
    return attempts
  }

  setEmailVerificationToken(id: string, tokenHash: string, expires: Date) {
    return this.model
      .updateOne(
        { _id: id },
        {
          $set: {
            emailVerificationTokenHash: tokenHash,
            emailVerificationExpires: expires,
            emailVerificationAttempts: 0,
          },
        }
      )
      .exec()
  }

  setPasswordResetToken(id: string, tokenHash: string, expires: Date) {
    return this.model
      .updateOne(
        { _id: id },
        { $set: { passwordResetTokenHash: tokenHash, passwordResetExpires: expires } }
      )
      .exec()
  }

  resetPasswordByTokenHash(tokenHash: string, passwordHash: string): Promise<UserDocument | null> {
    return this.model
      .findOneAndUpdate(
        {
          passwordResetTokenHash: tokenHash,
          passwordResetExpires: { $gt: new Date() },
        },
        {
          $set: { passwordHash, hasPassword: true, failedLoginAttempts: 0 },
          $unset: {
            passwordResetTokenHash: "",
            passwordResetExpires: "",
            loginLockedUntil: "",
          },
        },
        { returnDocument: "after" }
      )
      .exec()
  }

  setPasswordHash(id: string, passwordHash: string) {
    return this.model
      .updateOne(
        { _id: id },
        {
          $set: { passwordHash, hasPassword: true, failedLoginAttempts: 0 },
          $unset: { loginLockedUntil: "" },
        }
      )
      .exec()
  }

  async recordFailedLogin(id: string, maxAttempts: number, lockMs: number): Promise<void> {
    // After a lock has run out the count starts again; otherwise one typo would lock the account for another round.
    await this.model
      .updateOne(
        { _id: id, loginLockedUntil: { $lte: new Date() } },
        { $set: { failedLoginAttempts: 0 }, $unset: { loginLockedUntil: "" } }
      )
      .exec()
    const updated = await this.model
      .findOneAndUpdate(
        { _id: id },
        { $inc: { failedLoginAttempts: 1 } },
        { returnDocument: "after" }
      )
      .select("+failedLoginAttempts")
      .exec()
    const attempts = updated?.failedLoginAttempts ?? 0
    if (attempts >= maxAttempts) {
      await this.model
        .updateOne(
          { _id: id, failedLoginAttempts: { $gte: maxAttempts } },
          { $set: { loginLockedUntil: new Date(Date.now() + lockMs) } }
        )
        .exec()
    }
  }

  resetLoginSecurity(id: string) {
    return this.model
      .updateOne(
        { _id: id },
        {
          $set: { failedLoginAttempts: 0, lastLoginAt: new Date() },
          $unset: { loginLockedUntil: "" },
        }
      )
      .exec()
  }

  claimGoogleVerification(id: string, randomPasswordHash: string): Promise<UserDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: id, isEmailVerified: false },
        {
          $set: {
            isEmailVerified: true,
            hasPassword: false,
            passwordHash: randomPasswordHash,
            emailVerificationAttempts: 0,
            failedLoginAttempts: 0,
          },
          $unset: {
            emailVerificationTokenHash: "",
            emailVerificationExpires: "",
            passwordResetTokenHash: "",
            passwordResetExpires: "",
            loginLockedUntil: "",
          },
        },
        { returnDocument: "after" }
      )
      .exec()
  }

  recordLogin(id: string) {
    return this.model.updateOne({ _id: id }, { $set: { lastLoginAt: new Date() } }).exec()
  }

  /** Google already proved the address, so an account signing in this way is marked verified without a token. */
  markEmailVerified(id: string) {
    return this.model.updateOne({ _id: id }, { $set: { isEmailVerified: true } }).exec()
  }

  /** $addToSet makes adding a role idempotent. */
  addRole(id: string, role: UserRole) {
    return this.model.updateOne({ _id: id }, { $addToSet: { roles: role }, $pull: { hiddenRoles: role } }).exec()
  }

  setLastRole(id: string, role: UserRole) {
    return this.model.updateOne({ _id: id, roles: role }, { $set: { lastRole: role } }).exec()
  }

  setRolePrefs(
    id: string,
    readAt: Date,
    prefs: { loginRole: LoginRole; hiddenRoles: UserRole[] }
  ): Promise<UserDocument | null> {
    return this.model.findOneAndUpdate({ _id: id, updatedAt: readAt }, { $set: prefs }, { returnDocument: "after" }).exec()
  }

  findManyByIds(ids: string[]): Promise<UserDocument[]> {
    return this.model.find({ _id: { $in: ids } }).exec()
  }

  findManyByEmails(emails: string[]): Promise<UserDocument[]> {
    if (!emails.length) return Promise.resolve([])
    return this.model.find({ email: { $in: emails } }).exec()
  }

  /** Paged user list for the admin console. */
  async list(filter: Record<string, unknown>, skip: number, limit: number) {
    const [items, total] = await Promise.all([
      this.model.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).exec(),
      this.model.countDocuments(filter).exec(),
    ])
    return { items, total }
  }
}
