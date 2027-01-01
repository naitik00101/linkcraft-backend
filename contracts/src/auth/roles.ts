/** Role lists shared by signup forms and role guards. */

import { z } from "zod"

// Roles a person may pick for themselves at signup; admin is deliberately excluded.
export const SIGNUP_ROLES = [
  "member",
  "freelancer",
  "company",
  "organizer",
] as const

// Every role that can exist on a user; admin can only be granted server-side.
export const USER_ROLES =[...SIGNUP_ROLES, "admin"] as const

export const SignupRoleSchema = z.enum(SIGNUP_ROLES)
export const UserRoleSchema = z.enum(USER_ROLES)

export type SignupRole = z.infer<typeof SignupRoleSchema>
export type UserRole = z.infer<typeof UserRoleSchema>

export const isSignupRole = (role: UserRole): role is SignupRole => role !== "admin"

export function pendingOnboarding(user: { roles: readonly UserRole[]; onboardedRoles?: readonly UserRole[] }): SignupRole[] {
  return user.roles.filter(isSignupRole).filter((role) => !user.onboardedRoles?.includes(role))
}

export const LOGIN_ROLE_CHOICES = ["last", ...SIGNUP_ROLES] as const
export const LoginRoleSchema = z.enum(LOGIN_ROLE_CHOICES)
export type LoginRole = z.infer<typeof LoginRoleSchema>

interface RoleState {
  roles: readonly UserRole[]
  hiddenRoles?: readonly UserRole[]
  lastRole?: UserRole | null
  loginRole?: LoginRole
}

export function visibleRoles(user: RoleState): UserRole[] {
  const roles: UserRole[] = user.roles.length ? [...user.roles] : ["member"]
  const shown = roles.filter((role) => !user.hiddenRoles?.includes(role))
  return shown.length ? shown : roles
}

export function landingRole(user: RoleState): UserRole {
  const shown = visibleRoles(user)
  const pick = user.loginRole && user.loginRole !== "last" ? user.loginRole : user.lastRole
  return pick && shown.includes(pick) ? pick : shown[0]
}
