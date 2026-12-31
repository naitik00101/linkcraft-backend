/**
 * Reads the access token from its cookie and re-checks the user and session in the database,
 * so a signed-out device stops working immediately.
 */

import { Injectable, UnauthorizedException } from "@nestjs/common"

import { ConfigService } from "@nestjs/config"

import { PassportStrategy } from "@nestjs/passport"

import type { Request } from "express"
import { Strategy } from "passport-jwt"

import { AUTH_COOKIES } from "@linkcraft/contracts"


import { setContextUserId } from "../../../common/context/request-context"
import type {
  AuthenticatedUser,
  JwtPayload,
} from "../../../common/interfaces/authenticated-user.interface"
import type { Env } from "../../../config/env.validation"
import { UsersRepository } from "../../users/users.repository"

import { SessionsRepository } from "../sessions.repository"


const accessTokenFromCookie = (req: Request): string | null =>
  req.cookies?.[AUTH_COOKIES.access] ?? null

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, "jwt") {
  constructor(
    config: ConfigService<Env, true>,
    private readonly users: UsersRepository,
    private readonly sessions: SessionsRepository
  ) {
    super({
      jwtFromRequest: accessTokenFromCookie,
      secretOrKey: config.get("JWT_ACCESS_SECRET", { infer: true }),
      ignoreExpiration: false,
    })
  }

  /** Verify both the user record and the backing session are still active in MongoDB. */
  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    const [user, sessionActive] = await Promise.all([
      this.users.findById(payload.sub),
      this.sessions.isActive(payload.sid, payload.sub),
    ])
    // console.debug("[JwtStrategy.validate] sub:", payload.sub, "userFound:", Boolean(user), "sessionActive:", sessionActive)
    if (!user || !sessionActive) throw new UnauthorizedException()
    setContextUserId(user.id)
    return { id: user.id, email: user.email, roles: user.roles, onboardedRoles: user.onboardedRoles ?? [], sessionId: payload.sid }
  }
}
