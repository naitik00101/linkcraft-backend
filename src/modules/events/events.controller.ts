/**
 * Organizer endpoints need the organizer role; reading events is public. Crew applications live in ApplicationsController.
 */

import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common"


import { CurrentUser } from "../../common/decorators/current-user.decorator"

import { Public } from "../../common/decorators/public.decorator"

import { Roles, RequireOnboarded } from "../../common/decorators/roles.decorator"

import { EventBody, EventQueryDto, UpdateEventBody } from "../domain/dto"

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

  @RequireOnboarded("organizer")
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
}
