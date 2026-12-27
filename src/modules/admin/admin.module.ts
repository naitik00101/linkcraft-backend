import { Module } from "@nestjs/common"


import { EventsService } from "../events/events.service"

import { MailModule } from "../mail/mail.module"

import { UsersModule } from "../users/users.module"

import { AdminController } from "./admin.controller"

import { AdminService } from "./admin.service"


// Admin moderation: verification queue, reports and audit trail (admin role only).
@Module({
  imports: [UsersModule, MailModule],
  controllers: [AdminController],
  providers: [AdminService, EventsService],
})
export class AdminModule {}
