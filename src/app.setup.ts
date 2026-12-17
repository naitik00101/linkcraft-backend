/**
 * Express-level setup shared by the real server and the e2e tests,
 * so tests exercise exactly the same middleware as production.
 */

import { ConfigService } from "@nestjs/config"
import type { NestExpressApplication } from "@nestjs/platform-express"
import cookieParser from "cookie-parser"
import helmet from "helmet"

import type { Env } from "./config/env.validation"

/** Registers helmet, cookie parsing and the /api prefix. */
export function setupApp(app: NestExpressApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  app.set("trust proxy", config.get("TRUST_PROXY", { infer: true }))
  app.use(helmet())
  app.use(cookieParser())
  app.setGlobalPrefix("api")
  app.enableShutdownHooks()
}
