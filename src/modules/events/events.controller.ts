/**
 * Organizer endpoints need the organizer role; reading events and registering are public.
 */

import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common"

import { Throttle } from "@nestjs/throttler"


import { CurrentUser } from "../../common/decorators/current-user.decorator"

import { Public } from "../../common/decorators/public.decorator"

import { Roles } from "../../common/decorators/roles.decorator"

import type { AuthenticatedUser } from "../../common/interfaces/authenticated-user.interface"
import { EventBody, EventQueryDto, RegistrationBody, UpdateEventBody } from "../domain/dto"

import { EventsService } from "./events.service"


@Controller()
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Roles("organizer")
  @Post("events")
  create(@CurrentUser("id") userId: string, @Body() body: EventBody) {
    return this.events.create(userId, body)
  }

  @Roles("organizer")
  @Patch("events/:id")
  update(@CurrentUser("id") userId: string, @Param("id") id: string, @Body() body: UpdateEventBody) {
    return this.events.update(userId, id, body)
  }

  @Roles("organizer")
  @Post("events/:id/publish")
  @HttpCode(200)
  publish(@CurrentUser("id") userId: string, @Param("id") id: string) {
    return this.events.publish(userId, id)
  }

  @Roles("organizer")
  @Post("events/:id/cancel")
  @HttpCode(200)
  cancel(@CurrentUser("id") userId: string, @Param("id") id: string) {
    return this.events.cancel(userId, id)
  }

  @Roles("organizer")
  @Get("me/events")
  mine(@CurrentUser("id") userId: string) {
    return this.events.mine(userId)
  }

  @Roles("organizer")
  @Get("events/:id/registrations")
  registrations(@CurrentUser("id") userId: string, @Param("id") id: string) {
    return this.events.registrationsFor(userId, id)
  }

  @Get("me/registrations")
  myRegistrations(@CurrentUser() user: AuthenticatedUser) {
    return this.events.registrationsByEmail(user.email)
  }

  @Public()
  @Get("events")
  list(@Query() query: EventQueryDto) {
    return this.events.list(query)
  }

  @Public()
  @Get("events/:slug")
  bySlug(@Param("slug") slug: string) {
    return this.events.bySlug(slug)
  }

  // Registration needs no account, so it gets its own stricter per-IP limit against bots.
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60 * 60_000 } })
  @Post("events/:id/registrations")
  register(@Param("id") id: string, @Body() body: RegistrationBody) {
    return this.events.register(id, body)
  }

  // Authenticated attendees can give up their own seat so the waitlist moves forward.
  @Post("events/:id/registrations/cancel")
  @HttpCode(200)
  cancelOwnRegistration(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string) {
    return this.events.cancelRegistration(user, id)
  }

  // Organizers or the matching attendee can cancel a specific registration by id.
  @Post("events/:id/registrations/:registrationId/cancel")
  @HttpCode(200)
  cancelRegistration(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Param("registrationId") registrationId: string
  ) {
    return this.events.cancelRegistration(user, id, registrationId)
  }
}
