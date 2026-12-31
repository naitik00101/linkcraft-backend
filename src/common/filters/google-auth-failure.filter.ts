/**
 * Sends the browser back to the web app's login page when Google sign-in is cancelled or fails.
 * The callback is a full page load on the API's own origin, so the normal JSON error would be all the user sees.
 */

import { ArgumentsHost, Catch, ExceptionFilter, Logger } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import type { Request, Response } from "express"

import type { Env } from "../../config/env.validation"
import { readOAuthState } from "../utils/oauth-state.util"

@Catch()
export class GoogleAuthFailureFilter implements ExceptionFilter {
  private readonly logger = new Logger(GoogleAuthFailureFilter.name)

  constructor(private readonly config: ConfigService<Env, true>) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp()
    // The reason stays in the log: it can hold details about the OAuth client.
    this.logger.warn(`Google sign-in failed: ${exception instanceof Error ? exception.message : String(exception)}`)
    const url = new URL("/login", this.config.get("FRONTEND_URL", { infer: true }))
    url.searchParams.set("error", "google")
    const { next } = readOAuthState(http.getRequest<Request>().query.state)
    if (next) url.searchParams.set("next", next)
    http.getResponse<Response>().redirect(url.toString())
  }
}
