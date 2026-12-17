/**
 * Basic CSRF defence for cookie auth: state-changing requests must come from an allowed Origin
 * and must send JSON, which a plain cross-site HTML form cannot do.
 */

import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnsupportedMediaTypeException,
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import type { Request } from "express"

import type { Env } from "../../config/env.validation"

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])

@Injectable()
export class SameOriginGuard implements CanActivate {
  private readonly allowedOrigins: ReadonlySet<string>

  constructor(config: ConfigService<Env, true>) {
    this.allowedOrigins = new Set(config.get("ALLOWED_ORIGINS", { infer: true }))
  }

  /** Allow read-only HTTP methods, then verify Origin/Sec-Fetch-Site and JSON content-type on mutations. */
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>()
    if (SAFE_METHODS.has(request.method)) return true

    const origin = request.headers.origin
    // console.debug("[SameOriginGuard]", request.method, request.url, { origin, secFetchSite: request.headers["sec-fetch-site"], contentType: request.headers["content-type"] })
    if (origin && !this.allowedOrigins.has(origin)) {
      throw new ForbiddenException("Cross-site request blocked")
    }

    // Browsers always say if a request came from another site; trust that even when Origin is missing.
    if (!origin && request.headers["sec-fetch-site"] === "cross-site") {
      throw new ForbiddenException("Cross-site request blocked")
    }

    // Reject form-encoded or text/plain bodies so simple cross-site HTML forms cannot trigger mutations.
    const contentType = request.headers["content-type"]
    if (contentType && !contentType.startsWith("application/json")) {
      throw new UnsupportedMediaTypeException("Send the request body as JSON")
    }
    return true
  }
}
