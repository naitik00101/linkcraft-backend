/**
 * Owner endpoints (/orgs/me) and public pages (/companies/:slug, /organizers/:slug).
 */

import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common"


import { CurrentUser } from "../../common/decorators/current-user.decorator"

import { Public } from "../../common/decorators/public.decorator"

import type { AuthenticatedUser } from "../../common/interfaces/authenticated-user.interface"
import { OrgKindQueryDto, UpdateOrgBody, UpsertOrgBody } from "../domain/dto"

import { OrgsService } from "./orgs.service"


@Controller()
export class OrgsController {
  constructor(private readonly orgs: OrgsService) {}

  @Get("orgs/me")
  mine(@CurrentUser("id") userId: string, @Query() query: OrgKindQueryDto) {
    return this.orgs.mine(userId, query.kind)
  }

  @Post("orgs/me")
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: UpsertOrgBody) {
    return this.orgs.create(user.id, user.roles, body)
  }

  @Patch("orgs/me")
  update(@CurrentUser("id") userId: string, @Body() body: UpdateOrgBody) {
    return this.orgs.update(userId, body)
  }

  @Post("orgs/me/verification")
  @HttpCode(200)
  requestVerification(@CurrentUser("id") userId: string, @Query() query: OrgKindQueryDto) {
    return this.orgs.requestVerification(userId, query.kind)
  }

  @Public()
  @Get("companies/:slug")
  company(@Param("slug") slug: string) {
    return this.orgs.companyPage(slug)
  }

  @Public()
  @Get("organizers/:slug")
  organizer(@Param("slug") slug: string) {
    return this.orgs.organizerPage(slug)
  }
}
