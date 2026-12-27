import { Body, Controller, Get, HttpCode, Post } from "@nestjs/common"

import { Throttle } from "@nestjs/throttler"


import { CurrentUser } from "../../common/decorators/current-user.decorator"

import { Roles } from "../../common/decorators/roles.decorator"

import { InviteBody } from "../domain/dto"

import { InvitesService } from "./invites.service"


@Controller()
export class InvitesController {
  constructor(private readonly invites: InvitesService) {}

  @Roles("company")
  @Throttle({ default: { limit: 30, ttl: 60 * 60_000 } })
  @Post("invites")
  send(@CurrentUser("id") userId: string, @Body() body: InviteBody) {
    return this.invites.send(userId, body)
  }

  @Roles("company")
  @Get("me/invites/sent")
  sent(@CurrentUser("id") userId: string) {
    return this.invites.sent(userId)
  }

  @Roles("freelancer")
  @Get("me/invites")
  received(@CurrentUser("id") userId: string) {
    return this.invites.received(userId)
  }

  @Roles("freelancer")
  @Post("me/invites/seen")
  @HttpCode(200)
  markSeen(@CurrentUser("id") userId: string) {
    return this.invites.markSeen(userId)
  }
}
