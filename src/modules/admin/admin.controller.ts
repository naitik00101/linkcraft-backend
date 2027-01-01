/**
 * Admin-only routes (@Roles('admin')). POST /reports is the one route any signed-in user can call.
 */

import { Body, Controller, Get, HttpCode, Param, Post, Query } from "@nestjs/common"
import { Throttle } from "@nestjs/throttler"


import { CurrentUser } from "../../common/decorators/current-user.decorator"


import { Roles } from "../../common/decorators/roles.decorator"

import { AdminPageQueryDto, ReportBody, ResolveReportBody } from "../domain/dto"

import { AdminService } from "./admin.service"


@Controller()
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  /** Open to any signed-in user (no @Roles('admin')) so members can flag abusive listings or orgs. */
  @Throttle({ default: { limit: 10, ttl: 60 * 60_000 } })
  @Post("reports")
  @HttpCode(200)
  report(@CurrentUser("id") userId: string, @Body() body: ReportBody) {
    return this.admin.report(userId, body)
  }

  /** Dashboard summary counts for the admin panel. */
  @Roles("admin")
  @Get("admin/overview")
  overview() {
    return this.admin.overview()
  }

  /** Lists organizations awaiting manual verification review. */
  @Roles("admin")
  @Get("admin/verifications")
  verifications() {
    return this.admin.verifications()
  }

  /** Marks an organization as verified and records an audit entry under the acting admin. */
  @Roles("admin")
  @Post("admin/orgs/:id/verify")
  @HttpCode(200)
  verify(@CurrentUser("id") adminId: string, @Param("id") id: string) {
    return this.admin.decideOrg(adminId, id, true)
  }

  /** Rejects an organization verification request and records an audit entry. */
  @Roles("admin")
  @Post("admin/orgs/:id/reject")
  @HttpCode(200)
  reject(@CurrentUser("id") adminId: string, @Param("id") id: string) {
    return this.admin.decideOrg(adminId, id, false)
  }

  @Roles("admin")
  @Get("admin/reports")
  reports(@Query() query: AdminPageQueryDto) {
    return this.admin.listReports(query)
  }

  @Roles("admin")
  @Post("admin/reports/:id/resolve")
  @HttpCode(200)
  resolve(@CurrentUser("id") adminId: string, @Param("id") id: string, @Body() body: ResolveReportBody) {
    return this.admin.resolveReport(adminId, id, body)
  }

  @Roles("admin")
  @Post("admin/listings/:id/remove")
  @HttpCode(200)
  removeListing(@CurrentUser("id") adminId: string, @Param("id") id: string) {
    return this.admin.removeListing(adminId, id)
  }

  @Roles("admin")
  @Get("admin/audit")
  audit(@Query() query: AdminPageQueryDto) {
    return this.admin.listAudit(query)
  }

  @Roles("admin")
  @Get("admin/users")
  users(@Query() query: AdminPageQueryDto) {
    return this.admin.listUsers(query)
  }

  @Roles("admin")
  @Get("admin/orgs")
  orgs(@Query() query: AdminPageQueryDto) {
    return this.admin.listOrgs(query)
  }

  @Roles("admin")
  @Get("admin/listings")
  listings(@Query() query: AdminPageQueryDto) {
    return this.admin.listListings(query)
  }

  @Roles("admin")
  @Get("admin/events")
  events(@Query() query: AdminPageQueryDto) {
    return this.admin.listEvents(query)
  }

  @Roles("admin")
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post("admin/events/:id/cancel")
  @HttpCode(200)
  cancelEvent(@CurrentUser("id") adminId: string, @Param("id") id: string) {
    return this.admin.cancelEvent(adminId, id)
  }

  @Roles("admin")
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get("admin/stats")
  stats() {
    return this.admin.stats()
  }
}
