/**
 * Profile and role endpoints. Reads of freelancer lists/pages are public, everything else is the signed-in owner.
 */

import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common"


import { CurrentUser } from "../../common/decorators/current-user.decorator"

import { Public } from "../../common/decorators/public.decorator"

import { AddRoleBody, FreelancerQueryDto, UpdateProfileBody } from "../domain/dto"

import { ProfilesService } from "./profiles.service"


@Controller()
export class ProfilesController {
  constructor(private readonly profiles: ProfilesService) {}

  /** Return the signed-in user's own profile. */
  @Get("profiles/me")
  mine(@CurrentUser("id") userId: string) {
    return this.profiles.mine(userId)
  }

  /** Update the signed-in user's profile fields. */
  @Patch("profiles/me")
  update(@CurrentUser("id") userId: string, @Body() body: UpdateProfileBody) {
    return this.profiles.update(userId, body)
  }

  /** Let a signed-in user opt into an additional non-admin role (e.g. freelancer or company). */
  @Post("me/roles")
  @HttpCode(200)
  addRole(@CurrentUser("id") userId: string, @Body() body: AddRoleBody) {
    return this.profiles.addRole(userId, body.role)
  }

  /** Public directory of freelancers with query filters. */
  @Public()
  @Get("freelancers")
  list(@Query() query: FreelancerQueryDto) {
    return this.profiles.listFreelancers(query)
  }

  /** Public freelancer profile page looked up by URL slug. */
  @Public()
  @Get("freelancers/:slug")
  bySlug(@Param("slug") slug: string) {
    return this.profiles.bySlug(slug)
  }
}
