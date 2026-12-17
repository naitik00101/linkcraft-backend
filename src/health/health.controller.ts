/**
 * Liveness probe that also reports whether MongoDB is reachable.
 */

import { Controller, Get } from "@nestjs/common"
import { InjectConnection } from "@nestjs/mongoose"
import { Connection } from "mongoose"

import { Public } from "../common/decorators/public.decorator"

@Controller("health")
export class HealthController {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  /** Public so container/load-balancer health checks work without auth cookies. */
  @Public()
  @Get()
  check() {
    // Mongoose readyState === 1 means the primary connection is open and ready for queries.
    return {
      status: this.connection.readyState === 1 ? "ok" : "degraded",
      database: this.connection.readyState === 1 ? "up" : "down",
      uptime: Math.round(process.uptime()),
    }
  }
}
