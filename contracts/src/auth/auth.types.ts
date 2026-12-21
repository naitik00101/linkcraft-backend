import type { UserRole } from "./roles"

// Public user shape sent to the frontend; never includes password hash or tokens.
export interface AuthUser {
  id: string
  email: string
  name: string
  roles: UserRole[]
  isEmailVerified: boolean
  hasPassword?: boolean
  lastLoginAt: string | null
}

export interface AuthResponse {
  user: AuthUser
}

export interface MessageResponse {
  message: string
}
