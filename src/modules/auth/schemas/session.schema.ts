/**
 * Mongoose schema for login sessions. Each document tracks one device's refresh token hash and expiry.
 */

import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose"

import { HydratedDocument, SchemaTypes, Types } from "mongoose"


@Schema({ timestamps: true })
export class Session {
  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  userId!: Types.ObjectId

  @Prop({ required: true })
  refreshTokenHash!: string

  // Kept briefly after rotation so replay detection can spot stolen/reused refresh tokens.
  @Prop()
  previousTokenHash?: string

  @Prop()
  rotatedAt?: Date

  @Prop({ default: false })
  persistent!: boolean

  @Prop()
  userAgent?: string

  // MongoDB TTL index (expires: 0) deletes the document automatically once expiresAt is reached.
  @Prop({ required: true, expires: 0 })
  expiresAt!: Date

  createdAt!: Date
}

export type SessionDocument = HydratedDocument<Session>
export const SessionSchema = SchemaFactory.createForClass(Session)
