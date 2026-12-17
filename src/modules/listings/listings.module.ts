import { Module } from "@nestjs/common"


import { ListingsController } from "./listings.controller"

import { ListingsService } from "./listings.service"


// Public listing search plus owner-side create/update/close.
@Module({
  controllers: [ListingsController],
  providers: [ListingsService],
})
export class ListingsModule {}
