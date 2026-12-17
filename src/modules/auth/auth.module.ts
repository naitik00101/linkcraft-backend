import { Module } from "@nestjs/common"

import { JwtModule } from "@nestjs/jwt"

import { MongooseModule } from "@nestjs/mongoose"

import { PassportModule } from "@nestjs/passport"


import { MailModule } from "../mail/mail.module"

import { UsersModule } from "../users/users.module"

import { AuthCookiesService } from "./auth-cookies.service"

import { AuthController } from "./auth.controller"

import { AuthService } from "./auth.service"

import { Session, SessionSchema } from "./schemas/session.schema"

import { SessionsRepository } from "./sessions.repository"

import { JwtStrategy } from "./strategies/jwt.strategy"


@Module({
  imports: [
    PassportModule.register({ defaultStrategy: "jwt" }),
    JwtModule.register({}),
    MongooseModule.forFeature([{ name: Session.name, schema: SessionSchema }]),
    UsersModule,
    MailModule,
  ],
  controllers: [AuthController],
  providers: [AuthService, AuthCookiesService, SessionsRepository, JwtStrategy],
})
export class AuthModule {}
