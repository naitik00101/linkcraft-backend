import { ExecutionContext, ForbiddenException } from "@nestjs/common"
import { Reflector } from "@nestjs/core"
import type { UserRole } from "@linkcraft/contracts"

import { RolesGuard } from "./roles.guard"

function contextFor(user?: { roles: UserRole[] }): ExecutionContext {
  return {
    getHandler: () => "handler",
    getClass: () => "class",
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext
}

function guardRequiring(roles?: UserRole[]) {
  const reflector = { getAllAndOverride: () => roles } as unknown as Reflector
  return new RolesGuard(reflector)
}

describe("RolesGuard", () => {
  it("allows routes without role metadata", () => {
    expect(guardRequiring().canActivate(contextFor({ roles: ["member"] }))).toBe(true)
  })

  it("allows a user holding any required role", () => {
    const guard = guardRequiring(["company", "admin"])
    expect(guard.canActivate(contextFor({ roles: ["member", "company"] }))).toBe(true)
  })

  it("rejects a user without a required role", () => {
    const guard = guardRequiring(["admin"])
    expect(() => guard.canActivate(contextFor({ roles: ["member"] }))).toThrow(
      ForbiddenException
    )
  })

  it("rejects a missing user", () => {
    expect(() => guardRequiring(["admin"]).canActivate(contextFor())).toThrow(
      ForbiddenException
    )
  })
})
