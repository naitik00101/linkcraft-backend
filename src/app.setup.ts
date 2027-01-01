/**
 * Express-level setup shared by the real server and the e2e tests,
 * so tests exercise exactly the same middleware as production.
 */

import { ConfigService } from "@nestjs/config"
import type { NestExpressApplication } from "@nestjs/platform-express"
import cookieParser from "cookie-parser"
import helmet from "helmet"

import { requestLogger } from "./common/logger/app.logger"
import type { Env } from "./config/env.validation"

/** Registers helmet, cookie parsing and the /api prefix. */
export function setupApp(app: NestExpressApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  // Trust reverse-proxy headers (e.g. X-Forwarded-For) so rate limiting sees real client IPs.
  app.set("trust proxy", config.get("TRUST_PROXY", { infer: true }))
  app.use(requestLogger)
  // Set standard security headers and parse incoming cookies before any guard runs.
  app.use(helmet())
  app.use(cookieParser())
  app.setGlobalPrefix("api")
  // Let NestJS close MongoDB and other resources cleanly on SIGTERM/SIGINT.
  app.enableShutdownHooks()
}
