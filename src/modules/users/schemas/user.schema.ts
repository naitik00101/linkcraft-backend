/**
 * User account document. Secret fields use select:false so they never leak into a normal query.
 */

import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose"

import { HydratedDocument } from "mongoose"

import { USER_ROLES } from "@linkcraft/contracts"
import type { UserRole } from "@linkcraft/contracts"

@Schema({ timestamps: true })
export class User {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email!: string

  @Prop({ required: true, trim: true })
  name!: string

  @Prop({ required: true, select: false })
  passwordHash!: string

  @Prop({ default: true })
  hasPassword?: boolean

  @Prop({ select: false, default: 0 })
  failedLoginAttempts?: number

  @Prop({ select: false })
  loginLockedUntil?: Date

  @Prop({ type: [String], enum: USER_ROLES, default: ["member"] })
  roles!: UserRole[]

  @Prop({ default: false })
  isEmailVerified!: boolean

  @Prop({ select: false, index: true, sparse: true })
  emailVerificationTokenHash?: string

  @Prop({ select: false })
  emailVerificationExpires?: Date

  @Prop({ select: false, default: 0 })
  emailVerificationAttempts?: number

  @Prop({ select: false, index: true, sparse: true })
  passwordResetTokenHash?: string

  @Prop({ select: false })
  passwordResetExpires?: Date

  @Prop()
  lastLoginAt?: Date

  createdAt!: Date
  updatedAt!: Date
}

export type UserDocument = HydratedDocument<User>
export const UserSchema = SchemaFactory.createForClass(User)
