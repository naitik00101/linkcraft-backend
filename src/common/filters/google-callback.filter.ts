import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Injectable, Logger } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import type { Response } from "express"

import type { Env } from "../../config/env.validation"

@Injectable()
@Catch()
export class GoogleCallbackFilter implements ExceptionFilter {
  private readonly logger = new Logger(GoogleCallbackFilter.name)

  constructor(private readonly config: ConfigService<Env, true>) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (!(exception instanceof HttpException) || exception.getStatus() >= 500) {
      this.logger.error(
        "Google callback failed",
        exception instanceof Error ? exception.stack : String(exception)
      )
    } else {
      this.logger.warn(`Google callback rejected: ${exception.message}`)
    }
    const login = new URL("/login", this.config.get("FRONTEND_URL", { infer: true }))
    login.searchParams.set("error", "google")
    host.switchToHttp().getResponse<Response>().redirect(login.toString())
  }
}
