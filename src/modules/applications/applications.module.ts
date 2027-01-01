import { Module } from "@nestjs/common"


import { UsersModule } from "../users/users.module"
import { ProfilesModule } from "../profiles/profiles.module"

import { ApplicationsController } from "./applications.controller"

import { ApplicationsService } from "./applications.service"


// Applications, status changes, withdrawals and the per-application chat.
// UsersModule is imported for UsersRepository (applicant display names).
// Mongo models and NotificationsService need no import here: DomainModule is @Global and provides them everywhere.
/** Nest module that wires ApplicationsController to ApplicationsService. */
@Module({
  imports: [UsersModule, ProfilesModule],
  controllers: [ApplicationsController],
  providers: [ApplicationsService],
})
export class ApplicationsModule {}
