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

  /** Only a Google-verified email may sign in or claim an existing account. */
  validate(
    _accessToken: string,
    _refreshToken: string,
    profile: Profile,
    done: VerifyCallback
  ): void {
    const email = profile.emails?.[0]?.value
    if (!email) {
      done(new Error("Google account has no email"), false)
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
