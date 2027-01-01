/**
 * Shapes attached to a request after login (AuthenticatedUser) and stored inside the access token (JwtPayload).
 */

import type { UserRole } from "@linkcraft/contracts"

export interface AuthenticatedUser {
  id: string
  email: string
  roles: UserRole[]
  onboardedRoles: UserRole[]
  sessionId: string
}

export interface JwtPayload {
  sub: string
  sid: string
}
