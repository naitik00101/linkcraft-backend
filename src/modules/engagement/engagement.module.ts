import { Module } from "@nestjs/common"


import { UsersModule } from "../users/users.module"

import { EngagementController } from "./engagement.controller"

import { EngagementService } from "./engagement.service"


// Cross-cutting user engagement: saves, notifications and reports.
@Module({
  imports: [UsersModule],
  controllers: [EngagementController],
  providers: [EngagementService],
})
export class EngagementModule {}
