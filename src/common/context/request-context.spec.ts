import { EventEmitter } from "node:events"

import { Logger } from "@nestjs/common"
import type { Request, Response } from "express"

import { requestLogger } from "../logger/app.logger"
import { contextFields, requestIdFrom, setContextUserId } from "./request-context"

afterEach(() => jest.restoreAllMocks())

describe("request context", () => {
  it("generates a request id, echoes it and keeps it across an await", async () => {
    jest.spyOn(Logger, "log").mockImplementation()
    const res = Object.assign(new EventEmitter(), { statusCode: 200, setHeader: jest.fn() })
    let seen: ReturnType<typeof contextFields> = {}

    await new Promise<void>((resolve) => {
      requestLogger({ method: "GET", path: "/api/x", headers: {} } as Request, res as unknown as Response, () => {
        setContextUserId("user-1")
        void new Promise((wait) => setTimeout(wait, 5)).then(() => {
          seen = contextFields()
          resolve()
        })
      })
    })

    expect(seen.requestId).toMatch(/^[0-9a-f-]{36}$/)
    expect(seen.userId).toBe("user-1")
    expect(res.setHeader).toHaveBeenCalledWith("x-request-id", seen.requestId)
    expect(contextFields()).toEqual({})
  })

  it("keeps safe incoming ids and replaces unsafe ones", () => {
    expect(requestIdFrom("abcd-1234-EFGH")).toBe("abcd-1234-EFGH")
    for (const unsafe of ["short", "has space 12345", "a\nforged-log-line", "x".repeat(65), ["abcd-1234-EFGH"], undefined]) {
      expect(requestIdFrom(unsafe)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    }
  })
})
