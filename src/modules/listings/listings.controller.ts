/**
 * Create/edit/close need the company role; reading is public.
 */

import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common"


import { CurrentUser } from "../../common/decorators/current-user.decorator"

import { Public } from "../../common/decorators/public.decorator"

import { Roles } from "../../common/decorators/roles.decorator"

import { CloseListingBody, ListingBody, ListingQueryDto, UpdateListingBody } from "../domain/dto"

import { ListingsService } from "./listings.service"


@Controller()
export class ListingsController {
  constructor(private readonly listings: ListingsService) {}

  @Roles("company")
  @Post("listings")
  create(@CurrentUser("id") userId: string, @Body() body: ListingBody) {
    return this.listings.create(userId, body)
  }

  @Roles("company")
  @Patch("listings/:id")
  update(@CurrentUser("id") userId: string, @Param("id") id: string, @Body() body: UpdateListingBody) {
    return this.listings.update(userId, id, body)
  }

  @Roles("company")
  @Post("listings/:id/close")
  @HttpCode(200)
  close(@CurrentUser("id") userId: string, @Param("id") id: string, @Body() body: CloseListingBody) {
    return this.listings.close(userId, id, body)
  }

  @Roles("company")
  @Get("me/listings")
  mine(@CurrentUser("id") userId: string) {
    return this.listings.mine(userId)
  }

  @Public()
  @Get("listings")
  list(@Query() query: ListingQueryDto) {
    return this.listings.list(query)
  }

  @Public()
  @Get("listings/:id")
  detail(@Param("id") id: string) {
    return this.listings.detail(id)
  }
}
