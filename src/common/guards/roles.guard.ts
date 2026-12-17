/**
 * Enforces @Roles(...). Roles are read from the database on each request (see JwtStrategy),
 * so removing a role takes effect immediately, not when the token expires.
 */

import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common"
import { Reflector } from "@nestjs/core"
import type { Request } from "express"
import type { UserRole } from "@linkcraft/contracts"

import { ROLES_KEY } from "../decorators/roles.decorator"
import type { AuthenticatedUser } from "../interfaces/authenticated-user.interface"

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  /** Allow through if no @Roles() metadata is set; otherwise require at least one matching role. */
  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<UserRole[] | undefined>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()]
    )
    if (!required?.length) return true

    const user = context.switchToHttp().getRequest<Request>().user as
      | AuthenticatedUser
      | undefined
    // console.debug("[RolesGuard] required:", required, "userRoles:", user?.roles)
    if (!user?.roles.some((role) => required.includes(role))) {
      throw new ForbiddenException("Your account does not have access to this resource")
    }
    return true
  }
}
