import { Module } from "@nestjs/common"


import { UsersModule } from "../users/users.module"

import { AdminController } from "./admin.controller"

import { AdminService } from "./admin.service"


// Admin moderation: verification queue, reports and audit trail (admin role only).
@Module({
  imports: [UsersModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
