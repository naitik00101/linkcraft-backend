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
import type { Request, Response } from "express"
import { ZodValidationException } from "nestjs-zod"
import type { ApiErrorResponse, ApiFieldError } from "@linkcraft/contracts"

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name)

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
