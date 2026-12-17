/**
 * Apply, list (own and received), change status and withdraw. Authorisation is inside the service.
 */

import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common"


import { CurrentUser } from "../../common/decorators/current-user.decorator"

import { ApplicationsQueryDto, ApplyBody, ChangeStatusBody } from "../domain/dto"

import { ApplicationsService } from "./applications.service"


@Controller()
export class ApplicationsController {
  constructor(private readonly applications: ApplicationsService) {}

  @Post("listings/:id/applications")
  applyToListing(@CurrentUser("id") userId: string, @Param("id") id: string, @Body() body: ApplyBody) {
    return this.applications.applyToListing(userId, id, body)
  }

  @Post("events/:id/roles/:roleId/applications")
  applyToStaffRole(
    @CurrentUser("id") userId: string,
    @Param("id") id: string,
    @Param("roleId") roleId: string,
    @Body() body: ApplyBody
  ) {
    return this.applications.applyToStaffRole(userId, id, roleId, body)
  }

  @Get("me/applications")
  mine(@CurrentUser("id") userId: string, @Query() query: ApplicationsQueryDto) {
    return this.applications.mine(userId, query)
  }

  @Get("me/received-applications")
  received(@CurrentUser("id") userId: string, @Query() query: ApplicationsQueryDto) {
    return this.applications.received(userId, query)
  }

  @Get("listings/:id/applications")
  forListing(@CurrentUser("id") userId: string, @Param("id") id: string, @Query() query: ApplicationsQueryDto) {
    return this.applications.forListing(userId, id, query)
  }

  @Get("events/:id/applications")
  forEvent(@CurrentUser("id") userId: string, @Param("id") id: string, @Query() query: ApplicationsQueryDto) {
    return this.applications.forEvent(userId, id, query)
  }

  @Patch("applications/:id/status")
  changeStatus(@CurrentUser("id") userId: string, @Param("id") id: string, @Body() body: ChangeStatusBody) {
    return this.applications.changeStatus(userId, id, body)
  }

  @Post("applications/:id/withdraw")
  @HttpCode(200)
  withdraw(@CurrentUser("id") userId: string, @Param("id") id: string) {
    return this.applications.withdraw(userId, id)
  }
}
