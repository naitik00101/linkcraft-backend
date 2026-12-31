/**
 * Turns every thrown error into the same JSON error shape the frontend expects.
 * 5xx details are logged server-side and never sent to the client.
 */

import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import type { Request, Response } from "express"
import { ZodValidationException } from "nestjs-zod"
import type { ApiErrorResponse, ApiFieldError } from "@linkcraft/contracts"

import type { Env } from "../../config/env.validation"
import { requestContext } from "../context/request-context"

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name)

  constructor(private readonly config: ConfigService<Env, true>) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp()
    const request = ctx.getRequest<Request>()
    const response = ctx.getResponse<Response>()

    const status = this.statusOf(exception)

    const body: ApiErrorResponse = {
      success: false,
      statusCode: status,
      message: this.messageOf(exception, status),
      path: request.url,
      timestamp: new Date().toISOString(),
    }

    if (exception instanceof ZodValidationException) {
      body.message = "Validation failed"
      body.errors = this.fieldErrorsOf(exception)
    }

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        `${request.method} ${request.url} ${status}`,
        exception instanceof Error ? exception.stack : String(exception)
      )
    }

    response.status(status).json(body)

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) this.alert(exception, status, request, body.timestamp)
  }

  private alert(exception: unknown, status: number, request: Request, timestamp: string): void {
    const url = this.config.get("ERROR_WEBHOOK_URL", { infer: true })
    if (!url) return
    const production = this.config.get("NODE_ENV", { infer: true }) === "production"
    const store = requestContext.getStore()
    const summary = {
      status,
      message: exception instanceof Error ? (production ? exception.name : exception.message) : "Internal server error",
      method: request.method,
      path: request.path,
      requestId: store?.requestId,
      userId: store?.userId,
      timestamp,
      stack: production || !(exception instanceof Error) ? undefined : exception.stack,
    }
    try {
      fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(summary),
        signal: AbortSignal.timeout(3000),
      }).catch(() => this.logger.warn("Error webhook delivery failed"))
    } catch {
      this.logger.warn("Error webhook delivery failed")
    }
  }

  /** Body-parser errors (too big, bad JSON) are not HttpExceptions but carry a 4xx status; keep it instead of a fake 500. */
  private statusOf(exception: unknown): number {
    if (exception instanceof HttpException) return exception.getStatus()
    const status = (exception as { status?: unknown } | null)?.status
    if (typeof status === "number" && status >= 400 && status < 500) return status
    return HttpStatus.INTERNAL_SERVER_ERROR
  }

  private messageOf(exception: unknown, status: number): string {
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) return "Internal server error"
    if (!(exception instanceof HttpException)) {
      return status === HttpStatus.PAYLOAD_TOO_LARGE ? "Request body too large" : "Request failed"
    }

    const payload = exception.getResponse()
    if (typeof payload === "string") return payload
    const message = (payload as { message?: string | string[] }).message
    return Array.isArray(message) ? message.join(", ") : (message ?? exception.message)
  }

  /** Flattens zod issues into [{ path, message }] so forms can show errors next to the right field. */
  private fieldErrorsOf(exception: ZodValidationException): ApiFieldError[] {
    const error = exception.getZodError() as { issues: { path: PropertyKey[]; message: string }[] }
    return error.issues.map((issue) => ({
      path: issue.path.map(String).join("."),
      message: issue.message,
    }))
  }
}
