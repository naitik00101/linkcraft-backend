import { EventEmitter } from "node:events"
import { stripVTControlCharacters } from "node:util"

import { Logger } from "@nestjs/common"
import type { NextFunction, Request, Response } from "express"
import { Types } from "mongoose"

import { AppLogger, logQuery, redact, requestLogger } from "./app.logger"

afterEach(() => jest.restoreAllMocks())

describe("redact", () => {
  it("hides secret keys at any depth and keeps everything else", () => {
    expect(
      redact({
        email: "a@b.com",
        password: "hunter2",
        nested: { token: "t", list: [{ code: "123456", name: "x" }] },
        tags: ["a", "b"],
      })
    ).toEqual({
      email: "a@b.com",
      password: "[REDACTED]",
      nested: { token: "[REDACTED]", list: [{ code: "[REDACTED]", name: "x" }] },
      tags: ["a", "b"],
    })
  })

  it("passes through empty and primitive values", () => {
    expect(redact(undefined)).toBeUndefined()
    expect(redact(null)).toBeNull()
    expect(redact("text")).toBe("text")
  })

  it("hides *Hash strings and keeps projections, ObjectIds and dates intact", () => {
    const id = new Types.ObjectId()
    const at = new Date(0)
    const result = redact({ _id: id, $set: { refreshTokenHash: "r", at }, projection: { passwordHash: 1 } })
    expect(result).toEqual({ _id: id, $set: { refreshTokenHash: "[REDACTED]", at }, projection: { passwordHash: 1 } })
    expect((result as { _id: unknown })._id).toBe(id)
  })
})

describe("AppLogger", () => {
  it("prints the pino-pretty line shape without context", () => {
    const write = jest.spyOn(process.stdout, "write").mockImplementation(() => true)
    new AppLogger().log("→ GET /api/health", "HTTP")
    expect(stripVTControlCharacters(String(write.mock.calls[0][0]))).toMatch(
      /^\[\d{13}\] INFO \(linkcraft-backend\/\d+ on .+\): → GET \/api\/health\n$/
    )
  })
})

describe("requestLogger", () => {
  it.each([
    [200, "log"],
    [404, "warn"],
    [500, "error"],
  ] as const)("logs a %i response at %s level with method, path and time", (status, level) => {
    const spies = {
      log: jest.spyOn(Logger, "log").mockImplementation(),
      warn: jest.spyOn(Logger, "warn").mockImplementation(),
      error: jest.spyOn(Logger, "error").mockImplementation(),
    }
    const res = Object.assign(new EventEmitter(), { statusCode: status, setHeader: jest.fn() })
    const next: NextFunction = jest.fn()

    requestLogger({ method: "GET", path: "/api/x", headers: {} } as Request, res as unknown as Response, next)
    expect(spies.log).toHaveBeenCalledWith("→ GET /api/x")
    expect(next).toHaveBeenCalled()

    res.emit("close")
    expect(spies[level]).toHaveBeenLastCalledWith(expect.stringMatching(new RegExp(`^← GET /api/x ${status} \\d+ms$`)))
  })
})

describe("logQuery", () => {
  it("prints the whole query on one line with secrets hidden", () => {
    const log = jest.spyOn(Logger, "log").mockImplementation()
    logQuery("users", "findOne", { email: "a@b.com", passwordHash: "h", a: { b: { c: { d: 1 } } } }, { projection: {} })
    expect(log).toHaveBeenCalledWith(
      "Query: users.findOne({ email: 'a@b.com', passwordHash: '[REDACTED]', a: { b: { c: { d: 1 } } } }, { projection: {} })"
    )
  })
})
