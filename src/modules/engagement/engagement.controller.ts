/**
 * Saves, messages, notifications and overview. All routes need a signed-in user.
 */

import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common"
import { Throttle } from "@nestjs/throttler"

import { CurrentUser } from "../../common/decorators/current-user.decorator"

import type { AuthenticatedUser } from "../../common/interfaces/authenticated-user.interface"
import { EmailPrefsBody, MessageBody, MessagesQueryDto, NotificationsQueryDto, SaveBody } from "../domain/dto"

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

  /** Bookmark a listing or event; returns 200 because saving is idempotent. */
  @Post("saves")
  @HttpCode(200)
  save(@CurrentUser("id") userId: string, @Body() body: SaveBody) {
    return this.engagement.save(userId, body)
  }

  /** Remove a bookmark; uses query params so DELETE does not require a request body. */
  @Delete("saves")
  unsave(@CurrentUser("id") userId: string, @Query() query: SaveBody) {
    return this.engagement.unsave(userId, query)
  }

  /** Lightweight key list (saved/applied IDs) so the UI can mark cards without loading full documents. */
  @Get("me/keys")
  keys(@CurrentUser("id") userId: string) {
    return this.engagement.keys(userId)
  }

  /** Full list of items the user has saved. */
  @Get("me/saves")
  mySaves(@CurrentUser("id") userId: string) {
    return this.engagement.mySaves(userId)
  }

  /** List message threads across the user's applications. */
  @Get("me/threads")
  threads(@CurrentUser("id") userId: string) {
    return this.engagement.threads(userId)
  }

  /** Fetch messages in an application thread, optionally polling only messages after a timestamp/cursor. */
  @Get("applications/:id/messages")
  thread(@CurrentUser("id") userId: string, @Param("id") id: string, @Query() query: MessagesQueryDto) {
    return this.engagement.thread(userId, id, query.after)
  }

  /** Send a message in an application thread; looks up the sender's current display name first. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post("applications/:id/messages")
  async send(@CurrentUser("id") userId: string, @Param("id") id: string, @Body() body: MessageBody) {
    const user = await this.users.findById(userId)
    return this.engagement.send(userId, user?.name ?? "Someone", id, body.text)
  }

  /** List recent notifications for the signed-in user. */
  @Get("me/notifications")
  notificationsList(@CurrentUser("id") userId: string, @Query() query: NotificationsQueryDto) {
    return this.notifications.list(userId, query.before)
  }

  /** Mark all of the user's notifications as read. */
  @Post("me/notifications/read")
  @HttpCode(200)
  async markRead(@CurrentUser("id") userId: string) {
    await this.notifications.markAllRead(userId)
    return { message: "Marked as read" }
  }

  @Post("me/notifications/:id/read")
  @HttpCode(200)
  async markOneRead(@CurrentUser("id") userId: string, @Param("id") id: string) {
    await this.notifications.markRead(userId, id)
    return { message: "Marked as read" }
  }

  /** Dashboard overview stats tailored to the user's current roles. */
  @Get("me/overview")
  overview(@CurrentUser() user: AuthenticatedUser) {
    return this.engagement.overview(user.id, user.email, user.roles)
  }

  @Get("me/email-prefs")
  emailPrefs(@CurrentUser("id") userId: string) {
    return this.notifications.getEmailPrefs(userId)
  }

  @Patch("me/email-prefs")
  updateEmailPrefs(@CurrentUser("id") userId: string, @Body() body: EmailPrefsBody) {
    return this.notifications.updateEmailPrefs(userId, body)
  }
}
