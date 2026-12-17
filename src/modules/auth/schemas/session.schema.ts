import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose"

import { HydratedDocument, SchemaTypes, Types } from "mongoose"


@Schema({ timestamps: true })
export class Session {
  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  userId!: Types.ObjectId

  @Prop({ required: true })
  refreshTokenHash!: string

  @Prop()
  previousTokenHash?: string

  @Prop()
  rotatedAt?: Date

  @Prop({ default: false })
  persistent!: boolean

  @Prop()
  userAgent?: string

  @Prop({ required: true, expires: 0 })
  expiresAt!: Date
}

export type SessionDocument = HydratedDocument<Session>
export const SessionSchema = SchemaFactory.createForClass(Session)
