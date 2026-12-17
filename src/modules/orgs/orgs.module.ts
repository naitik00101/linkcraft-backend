import { Module } from "@nestjs/common"


import { OrgsController } from "./orgs.controller"

import { OrgsService } from "./orgs.service"


// Company/organizer pages and their public profiles.
@Module({
  controllers: [OrgsController],
  providers: [OrgsService],
})
export class OrgsModule {}
