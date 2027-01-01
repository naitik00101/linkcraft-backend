/**
 * POST /contact is public; the support inbox routes are admin only.
 */

import { Body, Controller, Get, HttpCode, Param, Post, Query } from "@nestjs/common"
import { Throttle } from "@nestjs/throttler"

import { CurrentUser } from "../../common/decorators/current-user.decorator"
import { Public } from "../../common/decorators/public.decorator"
import { Roles } from "../../common/decorators/roles.decorator"
import { AdminPageQueryDto, ContactBody } from "../domain/dto"
import { ContactService } from "./contact.service"

@Controller()
export class ContactController {
  constructor(private readonly contact: ContactService) {}

  // Anyone can write and every message can send an email, so the limit is tight.
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60 * 60_000 } })
  @Post("contact")
  @HttpCode(200)
  send(@Body() body: ContactBody) {
    return this.contact.send(body)
  }

  @Roles("admin")
  @Get("admin/contact-messages")
  list(@Query() query: AdminPageQueryDto) {
    return this.contact.list(query)
  }

  @Roles("admin")
  @Post("admin/contact-messages/:id/handled")
  @HttpCode(200)
  markHandled(@CurrentUser("id") adminId: string, @Param("id") id: string) {
    return this.contact.markHandled(adminId, id)
  }
}
