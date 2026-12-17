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
