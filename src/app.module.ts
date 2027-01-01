/**
 * Root module. Wires config, MongoDB, rate limiting and every feature module.
 * Guard order matters: same-origin check -> rate limit -> JWT login -> role check.
 */

import { Module } from "@nestjs/common"
import { ConfigModule, ConfigService } from "@nestjs/config"
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from "@nestjs/core"
import { MongooseModule } from "@nestjs/mongoose"
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler"
import type { Connection } from "mongoose"
import { ZodValidationPipe } from "nestjs-zod"

import { AllExceptionsFilter } from "./common/filters/all-exceptions.filter"
import { JwtAuthGuard } from "./common/guards/jwt-auth.guard"
import { RolesGuard } from "./common/guards/roles.guard"
import { SameOriginGuard } from "./common/guards/same-origin.guard"
import { ResponseInterceptor } from "./common/interceptors/response.interceptor"
import { logQuery } from "./common/logger/app.logger"
import { Env, validateEnv } from "./config/env.validation"
import { HealthController } from "./health/health.controller"
import { AdminModule } from "./modules/admin/admin.module"
import { ApplicationsModule } from "./modules/applications/applications.module"
import { AuthModule } from "./modules/auth/auth.module"
import { ContactModule } from "./modules/contact/contact.module"
import { DomainModule } from "./modules/domain/domain.module"
import { EngagementModule } from "./modules/engagement/engagement.module"
import { EventsModule } from "./modules/events/events.module"
import { InvitesModule } from "./modules/invites/invites.module"
import { ListingsModule } from "./modules/listings/listings.module"
import { OrgsModule } from "./modules/orgs/orgs.module"
import { ProfilesModule } from "./modules/profiles/profiles.module"

@Module({
  imports: [
    // Load .env once at startup and fail fast if any required variable is missing or malformed.
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: [".env"],
      validate: validateEnv,
    }),
    // Wait up to 10s for MongoDB so startup fails clearly instead of hanging indefinitely.
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        uri: config.get("MONGODB_URI", { infer: true }),
        serverSelectionTimeoutMS: 10_000,
        onConnectionCreate: (connection: Connection) => {
          if (config.get("NODE_ENV", { infer: true }) !== "production") connection.set("debug", logQuery)
        },
      }),
    }),
    // Cap each client at 60 requests per minute in normal environments; disabled in tests so suites don't flake.
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        throttlers: [{ name: "default", ttl: 60_000, limit: 60 }],
        skipIf: () => config.get("NODE_ENV", { infer: true }) === "test",
      }),
    }),
    AuthModule,
    DomainModule,
    ProfilesModule,
    OrgsModule,
    ListingsModule,
    ApplicationsModule,
    EventsModule,
    EngagementModule,
    ContactModule,
    InvitesModule,
    AdminModule,
  ],
  controllers: [HealthController],
  // Global pipes, filters and guards. They run for every route unless a route opts out (e.g. @Public()).
  // Guard order is deliberate: reject cross-site requests before rate-limiting, authenticate before checking roles.
  providers: [
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_GUARD, useClass: SameOriginGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
