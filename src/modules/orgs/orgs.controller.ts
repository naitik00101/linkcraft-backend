/**
 * Owner endpoints (/orgs/me) and public pages (/companies/:slug, /organizers/:slug).
 */

import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common"


import { CurrentUser } from "../../common/decorators/current-user.decorator"

import { Public } from "../../common/decorators/public.decorator"

import { Roles } from "../../common/decorators/roles.decorator"

import type { AuthenticatedUser } from "../../common/interfaces/authenticated-user.interface"
import { CompanyEventsOrgBody, OrgKindQueryDto, UpdateOrgBody, UpsertOrgBody, VerificationBody } from "../domain/dto"

import { OrgsService } from "./orgs.service"


@Controller()
export class OrgsController {
  constructor(private readonly orgs: OrgsService) {}

  /** Fetch the caller's organization (filtered by ?kind=company|organizer when supplied). */
  @Get("orgs/me")
  mine(@CurrentUser("id") userId: string, @Query() query: OrgKindQueryDto) {
    return this.orgs.mine(userId, query.kind)
  }

  /** Create or initialize the caller's organization; passes user.roles so the service can grant the matching role. */
  @Post("orgs/me")
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: UpsertOrgBody) {
    return this.orgs.create(user.id, user.roles, body)
  }

  /** Update the caller's organization profile fields. */
  @Patch("orgs/me")
  update(@CurrentUser("id") userId: string, @Body() body: UpdateOrgBody) {
    return this.orgs.update(userId, body)
  }

  @Roles("company")
  @Post("orgs/me/company-events")
  @HttpCode(200)
  companyEvents(@CurrentUser("id") userId: string, @Body() body: CompanyEventsOrgBody) {
    return this.orgs.createCompanyEvents(userId, body)
  }

  /** Submit the organization for admin verification review. */
  @Post("orgs/me/verification")
  @HttpCode(200)
  requestVerification(
    @CurrentUser("id") userId: string,
    @Query() query: OrgKindQueryDto,
    @Body() body: VerificationBody
  ) {
    return this.orgs.requestVerification(userId, query.kind, body)
  }

  /** Public company profile page looked up by URL slug. */
  @Public()
  @Get("companies/:slug")
  company(@Param("slug") slug: string) {
    return this.orgs.companyPage(slug)
  }

  /** Public event-organizer profile page looked up by URL slug. */
  @Public()
  @Get("organizers/:slug")
  organizer(@Param("slug") slug: string) {
    return this.orgs.organizerPage(slug)
  }
}
