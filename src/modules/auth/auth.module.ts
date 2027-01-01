/**
 * Wires authentication: Passport JWT strategy, session persistence, cookies, and auth endpoints.
 */

import { Module } from "@nestjs/common"

import { JwtModule } from "@nestjs/jwt"

import { MongooseModule } from "@nestjs/mongoose"

import { PassportModule } from "@nestjs/passport"


import { MailModule } from "../mail/mail.module"

import { User, UserSchema } from "../users/schemas/user.schema"
import { UsersModule } from "../users/users.module"

import { AuthCookiesService } from "./auth-cookies.service"

import { AuthController } from "./auth.controller"

import { AuthService } from "./auth.service"

import { OAuthCode, OAuthCodeSchema } from "./schemas/oauth-code.schema"
import { Session, SessionSchema } from "./schemas/session.schema"

import { SessionsRepository } from "./sessions.repository"

import { GoogleStrategy } from "./strategies/google.strategy"
import { JwtStrategy } from "./strategies/jwt.strategy"


@Module({
  imports: [
    PassportModule.register({ defaultStrategy: "jwt" }),
    // Secrets and TTLs are passed per-call in AuthService because access and refresh tokens use different keys.
    JwtModule.register({}),
    MongooseModule.forFeature([
      { name: Session.name, schema: SessionSchema },
      { name: OAuthCode.name, schema: OAuthCodeSchema },
      { name: User.name, schema: UserSchema },
    ]),
    UsersModule,
    MailModule,
  ],
  controllers: [AuthController],
  providers: [AuthService, AuthCookiesService, SessionsRepository, JwtStrategy, GoogleStrategy],
})
export class AuthModule {}
