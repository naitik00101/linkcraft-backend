/**
 * Saves, messages, notifications and overview. All routes need a signed-in user.
 */

import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from "@nestjs/common"


import { CurrentUser } from "../../common/decorators/current-user.decorator"

import type { AuthenticatedUser } from "../../common/interfaces/authenticated-user.interface"
import { MessageBody, MessagesQueryDto, SaveBody } from "../domain/dto"

import { NotificationsService } from "../domain/notifications.service"

import { UsersRepository } from "../users/users.repository"

import { EngagementService } from "./engagement.service"


@Controller()
export class EngagementController {
  constructor(
    private readonly engagement: EngagementService,
    private readonly notifications: NotificationsService,
    private readonly users: UsersRepository
  ) {}

  @Post("saves")
  @HttpCode(200)
  save(@CurrentUser("id") userId: string, @Body() body: SaveBody) {
    return this.engagement.save(userId, body)
  }

  @Delete("saves")
  unsave(@CurrentUser("id") userId: string, @Query() query: SaveBody) {
    return this.engagement.unsave(userId, query)
  }

  @Get("me/keys")
  keys(@CurrentUser("id") userId: string) {
    return this.engagement.keys(userId)
  }

  @Get("me/saves")
  mySaves(@CurrentUser("id") userId: string) {
    return this.engagement.mySaves(userId)
  }

  @Get("me/threads")
  threads(@CurrentUser("id") userId: string) {
    return this.engagement.threads(userId)
  }

  @Get("applications/:id/messages")
  thread(@CurrentUser("id") userId: string, @Param("id") id: string, @Query() query: MessagesQueryDto) {
    return this.engagement.thread(userId, id, query.after)
  }

  @Post("applications/:id/messages")
  async send(@CurrentUser("id") userId: string, @Param("id") id: string, @Body() body: MessageBody) {
    const user = await this.users.findById(userId)
    return this.engagement.send(userId, user?.name ?? "Someone", id, body.text)
  }

  @Get("me/notifications")
  notificationsList(@CurrentUser("id") userId: string) {
    return this.notifications.list(userId)
  }

  @Post("me/notifications/read")
  @HttpCode(200)
  async markRead(@CurrentUser("id") userId: string) {
    await this.notifications.markAllRead(userId)
    return { message: "Marked as read" }
  }

  @Get("me/overview")
  overview(@CurrentUser() user: AuthenticatedUser) {
    return this.engagement.overview(user.id, user.email, user.roles)
  }
}
