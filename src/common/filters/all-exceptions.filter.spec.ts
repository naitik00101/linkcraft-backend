import { type ArgumentsHost, Logger } from "@nestjs/common"
import type { ConfigService } from "@nestjs/config"
import type { Request, Response } from "express"

import type { Env } from "../../config/env.validation"
import { requestContext } from "../context/request-context"
import { AllExceptionsFilter } from "./all-exceptions.filter"

afterEach(() => jest.restoreAllMocks())

describe("AllExceptionsFilter 5xx alert", () => {
  it("posts a summary without stack, headers, body or secrets in production and keeps the response", () => {
    jest.spyOn(Logger.prototype, "error").mockImplementation()
    const fetchSpy = jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null))
    const env: Partial<Env> = { ERROR_WEBHOOK_URL: "https://hooks.example.com/alert", NODE_ENV: "production" }
    const config = { get: (key: keyof Env) => env[key] } as unknown as ConfigService<Env, true>
    const req = {
      method: "POST",
      url: "/api/auth/login?token=leak",
      path: "/api/auth/login",
      headers: { authorization: "Bearer secret-token" },
      body: { password: "hunter2" },
    } as unknown as Request
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() }
    const host = {
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => res as unknown as Response }),
    } as unknown as ArgumentsHost

    requestContext.run({ requestId: "req-12345678", userId: "user-1", method: "POST", path: req.path, startedAt: Date.now() }, () =>
      new AllExceptionsFilter(config).catch(new Error("db password=hunter2 failed"), host)
    )

    expect(res.status).toHaveBeenCalledWith(500)
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      statusCode: 500,
      message: "Internal server error",
      path: "/api/auth/login?token=leak",
      timestamp: expect.any(String),
    })
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe("https://hooks.example.com/alert")
    const sent = String(init?.body)
    expect(JSON.parse(sent)).toEqual({
      status: 500,
      message: "Error",
      method: "POST",
      path: "/api/auth/login",
      requestId: "req-12345678",
      userId: "user-1",
      timestamp: expect.any(String),
    })
    expect(sent).not.toMatch(/stack|hunter2|Bearer|token|password/i)
  })
})
