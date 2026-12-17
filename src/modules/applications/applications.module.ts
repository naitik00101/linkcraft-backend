import { Module } from "@nestjs/common"


import { UsersModule } from "../users/users.module"

import { ApplicationsController } from "./applications.controller"

import { ApplicationsService } from "./applications.service"


// Applications, status changes, withdrawals and the per-application chat.
@Module({
  imports: [UsersModule],
  controllers: [ApplicationsController],
  providers: [ApplicationsService],
})
export class ApplicationsModule {}
