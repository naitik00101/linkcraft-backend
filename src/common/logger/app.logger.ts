import { AsyncLocalStorage } from "node:async_hooks"
import { hostname } from "node:os"
import { inspect, styleText } from "node:util"

import { ConsoleLogger, Logger, type LogLevel } from "@nestjs/common"
import type { NextFunction, Request, Response } from "express"

import { contextFields, requestContext, requestIdFrom } from "../context/request-context"

const SECRET_KEYS = new Set(["password", "currentPassword", "newPassword", "otp", "code", "token", "authorization"])
const ORIGIN = `(linkcraft-backend/${process.pid} on ${hostname()})`
const LEVELS: Record<LogLevel, [string, Parameters<typeof styleText>[0]]> = {
  verbose: ["TRACE", "gray"],
  debug: ["DEBUG", "blue"],
  log: ["INFO", "green"],
  warn: ["WARN", "yellow"],
  error: ["ERROR", "red"],
  fatal: ["FATAL", "bgRed"],
}

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact)
  if (Buffer.isBuffer(value)) return `<Buffer ${value.length} bytes>`
  if (value === null || typeof value !== "object") return value
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      typeof item === "string" && (SECRET_KEYS.has(key) || key.endsWith("Hash")) ? "[REDACTED]" : redact(item),
    ])
  )
}

export class AppLogger extends ConsoleLogger {
  protected formatMessage(logLevel: LogLevel, message: unknown): string {
    const [label, color] = LEVELS[logLevel]
    const text = typeof message === "string" ? styleText("cyan", message) : this.stringifyMessage(redact(message), logLevel)
    const { requestId, userId, elapsedMs } = contextFields()
    const tag = requestId ? styleText("gray", ` [${requestId}${userId ? ` user=${userId}` : ""} +${elapsedMs}ms]`) : ""
    return `[${Date.now()}] ${styleText(color, label)} ${ORIGIN}${tag}: ${text}\n`
  }

  protected getJsonLogObject(
    message: unknown,
    options: { context: string; logLevel: LogLevel; writeStreamType?: "stdout" | "stderr"; errorStack?: unknown }
  ) {
    return { ...super.getJsonLogObject(redact(message), options), ...contextFields() }
  }
}

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const requestId = requestIdFrom(req.headers["x-request-id"])
  const start = Date.now()
  res.setHeader("x-request-id", requestId)
  requestContext.run({ requestId, method: req.method, path: req.path, startedAt: start }, () => {
    const route = `${req.method} ${req.path}`
    Logger.log(`→ ${route}`)
    res.on(
      "close",
      AsyncLocalStorage.bind(() => {
        const line = `← ${route} ${res.statusCode} ${Date.now() - start}ms`
        if (res.statusCode >= 500) Logger.error(line)
        else if (res.statusCode >= 400) Logger.warn(line)
        else Logger.log(line)
      })
    )
    next()
  })
}

export function logQuery(collection: string, method: string, ...args: unknown[]): void {
  const printed = args.map((arg) => inspect(redact(arg), { depth: null, compact: true, breakLength: Infinity }))
  Logger.log(`Query: ${collection}.${method}(${printed.join(", ")})`)
}
