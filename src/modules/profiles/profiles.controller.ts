/**
 * Profile and role endpoints. Reads of freelancer lists/pages are public, everything else is the signed-in owner.
 */

import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common"


import { CurrentUser } from "../../common/decorators/current-user.decorator"

import { Public } from "../../common/decorators/public.decorator"

import { Roles } from "../../common/decorators/roles.decorator"

import { ActiveRoleBody, AddRoleBody, CompleteOnboardingBody, FreelancerQueryDto, RolePrefsBody, UpdateProfileBody } from "../domain/dto"

import { ProfilesService } from "./profiles.service"
import { OnboardingService } from "./onboarding.service"


@Controller()
export class ProfilesController {
  constructor(
    private readonly profiles: ProfilesService,
    private readonly onboarding: OnboardingService
  ) {}

  @Get("me/onboarding")
  onboardingStatus(@CurrentUser("id") userId: string) {
    return this.onboarding.status(userId)
  }

  @Post("me/onboarding/complete")
  @HttpCode(200)
  completeOnboarding(@CurrentUser("id") userId: string, @Body() body: CompleteOnboardingBody) {
    return this.onboarding.complete(userId, body.role)
  }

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

  @Get("me/roles")
  roles(@CurrentUser("id") userId: string) {
    return this.profiles.roles(userId)
  }

  @Patch("me/roles")
  updateRolePrefs(@CurrentUser("id") userId: string, @Body() body: RolePrefsBody) {
    return this.profiles.updateRolePrefs(userId, body)
  }

  @Post("me/roles/active")
  @HttpCode(200)
  setActiveRole(@CurrentUser("id") userId: string, @Body() body: ActiveRoleBody) {
    return this.profiles.setActiveRole(userId, body.role)
  }

  @Get("me/profile-views")
  profileViews(@CurrentUser("id") userId: string) {
    return this.profiles.profileViews(userId)
  }

  @Roles("company")
  @Post("freelancers/:slug/views")
  @HttpCode(200)
  recordView(@CurrentUser("id") userId: string, @Param("slug") slug: string) {
    return this.profiles.recordView(userId, slug)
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
