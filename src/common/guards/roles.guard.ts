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

import { ONBOARDED_KEY, ROLES_KEY } from "../decorators/roles.decorator"
import type { AuthenticatedUser } from "../interfaces/authenticated-user.interface"

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  /** Allow through if no @Roles() metadata is set; otherwise require at least one matching role. */
  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()]
    const required = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, targets)
    const onboarded = this.reflector.getAllAndOverride<UserRole[] | undefined>(ONBOARDED_KEY, targets)
    if (!required?.length && !onboarded?.length) return true

    const user = context.switchToHttp().getRequest<Request>().user as
      | AuthenticatedUser
      | undefined
    if (required?.length && !user?.roles.some((role) => required.includes(role))) {
      throw new ForbiddenException("Your account does not have access to this resource")
    }
    if (onboarded?.length && !user?.onboardedRoles.some((role) => onboarded.includes(role))) {
      throw new ForbiddenException("Finish setting up your account first.")
    }
    return true
  }
}
