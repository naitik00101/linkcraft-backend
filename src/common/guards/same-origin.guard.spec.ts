import {
  ExecutionContext,
  ForbiddenException,
  UnsupportedMediaTypeException,
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import { SameOriginGuard } from "./same-origin.guard"

function contextFor(method: string, headers: Record<string, string>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ method, headers }) }),
  } as unknown as ExecutionContext
}

const config = {
  get: () => ["http://localhost:3000", "http://127.0.0.1:3000"],
} as unknown as ConfigService
const guard = new SameOriginGuard(config as never)

describe("SameOriginGuard", () => {
  it("lets safe methods through from anywhere", () => {
    expect(guard.canActivate(contextFor("GET", { origin: "https://evil.example" }))).toBe(true)
  })

  it("allows every configured origin and clients that send no origin", () => {
    const json = { "content-type": "application/json" }
    expect(guard.canActivate(contextFor("POST", { ...json, origin: "http://localhost:3000" }))).toBe(true)
    expect(guard.canActivate(contextFor("POST", { ...json, origin: "http://127.0.0.1:3000" }))).toBe(true)
    expect(guard.canActivate(contextFor("POST", json))).toBe(true)
    expect(guard.canActivate(contextFor("POST", {}))).toBe(true)
  })

  it.each([
    "https://evil.example",
    "http://localhost:3001",
    "https://localhost:3000",
    "http://localhost.evil.example:3000",
    "null",
  ])("blocks a write from %s", (origin) => {
    expect(() => guard.canActivate(contextFor("POST", { origin }))).toThrow(ForbiddenException)
  })

  it("blocks a body that is not JSON", () => {
    expect(() =>
      guard.canActivate(contextFor("POST", { "content-type": "text/plain" }))
    ).toThrow(UnsupportedMediaTypeException)
  })
})
