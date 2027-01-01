import { Module } from "@nestjs/common"


import { UsersModule } from "../users/users.module"

import { ProfilesController } from "./profiles.controller"

import { ProfilesService } from "./profiles.service"
import { OnboardingService } from "./onboarding.service"


// Member and freelancer profiles and the public freelancer directory.
@Module({
  imports: [UsersModule],
  controllers: [ProfilesController],
  providers: [ProfilesService, OnboardingService],
  exports: [ProfilesService],
})
export class ProfilesModule {}
