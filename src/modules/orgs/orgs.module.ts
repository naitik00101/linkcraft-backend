import { Module } from "@nestjs/common"


import { UsersModule } from "../users/users.module"

import { OrgsController } from "./orgs.controller"

import { OrgsService } from "./orgs.service"


// Company/organizer pages and their public profiles.
@Module({
  imports: [UsersModule],
  controllers: [OrgsController],
  providers: [OrgsService],
})
export class OrgsModule {}
