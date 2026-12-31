/**
 * @Roles('admin', ...) marks a route as restricted to users holding at least one of those roles.
 */

import { SetMetadata } from "@nestjs/common"
import type { UserRole } from "@linkcraft/contracts"

export const ROLES_KEY = "roles"
export const Roles = (...roles: [UserRole, ...UserRole[]]) =>
  SetMetadata(ROLES_KEY, roles)

export const ONBOARDED_KEY = "onboarded"
export const RequireOnboarded = (...roles: [UserRole, ...UserRole[]]) =>
  SetMetadata(ONBOARDED_KEY, roles)
