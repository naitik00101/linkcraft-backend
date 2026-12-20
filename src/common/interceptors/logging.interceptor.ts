/**
 * Logs every request as it completes: method, URL, status code and response time.
 */

import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  Logger,
  NestInterceptor,
} from "@nestjs/common"
import type { Request, Response } from "express"
import { Observable } from "rxjs"
import { tap } from "rxjs/operators"

// 5xx failures already get a full error log with stack trace from AllExceptionsFilter; this logs one summary line per request either way.
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger("HTTP")

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp()
    const request = http.getRequest<Request>()
    const response = http.getResponse<Response>()
    const { method, originalUrl } = request
    const start = Date.now()

    return next.handle().pipe(
      tap({
        next: () =>
          this.logger.log(
            `${method} ${originalUrl} ${response.statusCode} +${Date.now() - start}ms`
          ),
        error: (error: unknown) => {
          const status = error instanceof HttpException ? error.getStatus() : 500
          this.logger.log(`${method} ${originalUrl} ${status} +${Date.now() - start}ms`)
        },
      })
    )
  }
}
