import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose"
import { HydratedDocument } from "mongoose"

@Schema({ timestamps: true })
export class OAuthCode {
  @Prop({ required: true, unique: true })
  codeHash!: string

  @Prop({ required: true })
  userId!: string

  @Prop()
  userAgent?: string

  @Prop({ required: true })
  expiresAt!: Date
}

export type OAuthCodeDocument = HydratedDocument<OAuthCode>
export const OAuthCodeSchema = SchemaFactory.createForClass(OAuthCode)
OAuthCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })
