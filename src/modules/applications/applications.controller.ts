/**
 * Apply, list (own and received), change status and withdraw. Authorisation is inside the service.
 *
 * Every route here needs a signed-in user (the global JwtAuthGuard runs first; none of these is @Public).
 * No @Roles is used on purpose: anyone may apply, and the "only the owner / only the applicant" rules
 * depend on the specific application, so ApplicationsService checks them after loading the row.
 *
 * Data flow:
 *   browser → /api/... route here → zod DTO validates body/query (400 on bad input)
 *   → ApplicationsService (rules + MongoDB) → applicationView() → JSON back to the browser.
 */

import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common"
import { Throttle } from "@nestjs/throttler"

import { RequireOnboarded } from "../../common/decorators/roles.decorator"
import { CurrentUser } from "../../common/decorators/current-user.decorator"

import { ApplicationsQueryDto, ApplyBody, ChangeStatusBody } from "../domain/dto"

import { ApplicationsService } from "./applications.service"


@Controller()
export class ApplicationsController {
  constructor(private readonly applications: ApplicationsService) {}

  /** Submit an application to a job/gig listing; service enforces duplicate and self-apply checks. */
  @Throttle({ default: { limit: 30, ttl: 60 * 60_000 } })
  @RequireOnboarded("member", "freelancer")
  @Post("listings/:id/applications")
  applyToListing(@CurrentUser("id") userId: string, @Param("id") id: string, @Body() body: ApplyBody) {
    return this.applications.applyToListing(userId, id, body)
  }

  /** Submit an application for a specific staff role on an event. */
  @Throttle({ default: { limit: 30, ttl: 60 * 60_000 } })
  @RequireOnboarded("member", "freelancer")
  @Post("events/:id/roles/:roleId/applications")
  applyToStaffRole(
    @CurrentUser("id") userId: string,
    @Param("id") id: string,
    @Param("roleId") roleId: string,
    @Body() body: ApplyBody
  ) {
    return this.applications.applyToStaffRole(userId, id, roleId, body)
  }

  /** List applications submitted by the current user. */
  @Get("me/applications")
  mine(@CurrentUser("id") userId: string, @Query() query: ApplicationsQueryDto) {
    return this.applications.mine(userId, query)
  }

  /** List applications received across listings and events owned by the current user. */
  @Get("me/received-applications")
  received(@CurrentUser("id") userId: string, @Query() query: ApplicationsQueryDto) {
    return this.applications.received(userId, query)
  }

  /** Owner-only view of applications for a single listing; ownership is verified in the service. */
  @Get("listings/:id/applications")
  forListing(@CurrentUser("id") userId: string, @Param("id") id: string, @Query() query: ApplicationsQueryDto) {
    return this.applications.forListing(userId, id, query)
  }

  /** Owner-only view of applications for a single event; ownership is verified in the service. */
  @Get("events/:id/applications")
  forEvent(@CurrentUser("id") userId: string, @Param("id") id: string, @Query() query: ApplicationsQueryDto) {
    return this.applications.forEvent(userId, id, query)
  }

  /** Listing/event owner updates an application's status (e.g. shortlisted, accepted, rejected). */
  @Patch("applications/:id/status")
  changeStatus(@CurrentUser("id") userId: string, @Param("id") id: string, @Body() body: ChangeStatusBody) {
    return this.applications.changeStatus(userId, id, body)
  }

  /** Applicant withdraws their own pending application; returns 200 because it mutates state without creating a resource. */
  @Post("applications/:id/withdraw")
  @HttpCode(200)
  withdraw(@CurrentUser("id") userId: string, @Param("id") id: string) {
    return this.applications.withdraw(userId, id)
  }
}
