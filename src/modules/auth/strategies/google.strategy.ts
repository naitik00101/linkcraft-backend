/**
 * Exchanges the Google OAuth code for the signed-in Google account's id, email and name.
 */

import { Injectable, UnauthorizedException } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { PassportStrategy } from "@nestjs/passport"
import { Profile, Strategy, VerifyCallback } from "passport-google-oauth20"

import type { Env } from "../../../config/env.validation"

export interface GoogleProfile {
  googleId: string
  email: string
  name: string
}

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, "google") {
  constructor(config: ConfigService<Env, true>) {
    super({
      clientID: config.get("GOOGLE_CLIENT_ID", { infer: true }),
      clientSecret: config.get("GOOGLE_CLIENT_SECRET", { infer: true }),
      callbackURL: config.get("GOOGLE_CALLBACK_URL", { infer: true }),
      scope: ["email", "profile"],
    })
  }

  /**
   * The email decides which LinkCraft account opens, so it must be one Google has verified. Google also has
   * accounts on outside addresses whose owner never confirmed them.
   */
  validate(
    _accessToken: string,
    _refreshToken: string,
    profile: Profile,
    done: VerifyCallback
  ): void {
    const { value: email, verified } = profile.emails?.[0] ?? {}
    if (!email || String(verified) !== "true") {
      done(new Error("Google account has no verified email"), false)
      return
    }
    if (profile.emails?.[0]?.verified !== true) {
      done(new UnauthorizedException("Google account email is not verified"), false)
      return
    }
    const result: GoogleProfile = {
      googleId: profile.id,
      email,
      name: profile.displayName || email,
    }
    done(null, result)
  }
}
