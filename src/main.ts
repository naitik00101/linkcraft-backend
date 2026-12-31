/**
 * Process entry point: builds the Nest app, applies shared setup, starts listening.
 */

import { Logger } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { NestFactory } from "@nestjs/core"
import type { NestExpressApplication } from "@nestjs/platform-express"

import { AppModule } from "./app.module"
import { setupApp } from "./app.setup"
import { AppLogger } from "./common/logger/app.logger"
import type { Env } from "./config/env.validation"

/** Boots the HTTP server on the PORT from the validated environment. */
async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true })
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  const json = config.get("NODE_ENV", { infer: true }) === "production"
  app.useLogger(new AppLogger({ depth: null, maxArrayLength: Infinity, maxStringLength: Infinity, json }))
  setupApp(app)

  const port = config.get("PORT", { infer: true })
  await app.listen(port)
  Logger.log(`API listening on http://localhost:${port}/api`, "Bootstrap")
}

void bootstrap()
