import { ExecutionContext, ForbiddenException } from "@nestjs/common"
import { Reflector } from "@nestjs/core"
import type { UserRole } from "@linkcraft/contracts"

import { ONBOARDED_KEY, ROLES_KEY } from "../decorators/roles.decorator"
import { RolesGuard } from "./roles.guard"

function contextFor(user?: { roles: UserRole[]; onboardedRoles?: UserRole[] }): ExecutionContext {
  return {
    getHandler: () => "handler",
    getClass: () => "class",
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext
}

function guardRequiring(roles?: UserRole[], onboarded?: UserRole[]) {
  const metadata: Record<string, UserRole[] | undefined> = { [ROLES_KEY]: roles, [ONBOARDED_KEY]: onboarded }
  const reflector = { getAllAndOverride: (key: string) => metadata[key] } as unknown as Reflector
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

  it("blocks a user who has not finished onboarding for any listed role", () => {
    const guard = guardRequiring(undefined, ["member", "freelancer"])
    expect(() => guard.canActivate(contextFor({ roles: ["member"], onboardedRoles: [] }))).toThrow(ForbiddenException)
    expect(guard.canActivate(contextFor({ roles: ["member", "freelancer"], onboardedRoles: ["freelancer"] }))).toBe(true)
  })

  it("checks the role before onboarding", () => {
    const guard = guardRequiring(["company"], ["company"])
    expect(() => guard.canActivate(contextFor({ roles: ["member"], onboardedRoles: ["member"] }))).toThrow(
      "Your account does not have access to this resource"
    )
  })

  it("rejects a missing user", () => {
    expect(() => guardRequiring(["admin"]).canActivate(contextFor())).toThrow(
      ForbiddenException
    )
  })
})
