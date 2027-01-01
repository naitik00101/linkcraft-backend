/**
 * Moderation and verification. Every admin write is also written to the audit log.
 */

import { BadRequestException, Injectable } from "@nestjs/common"
import { InjectModel } from "@nestjs/mongoose"

import { Model } from "mongoose"


import { mustBeObjectId, pageWindow, paged, searchRegex } from "../../common/utils/query.util"
import {
  AuditDoc,
  EventDoc,
  Lean,
  ListingDoc,
  MODELS,
  OrgDoc,
  ProfileDoc,
  ReportDoc,
} from "../domain/models"

import { NotificationsService } from "../domain/notifications.service"

import { listingView, loadOrgs, orgView } from "../domain/views"

import { UsersRepository } from "../users/users.repository"

import { mustExist, orConflict } from "../../common/errors/rules"
import type { AdminPageQuery, AdminUserView, AuditView, ListingView, MessageResponse, OrgView, Paged, ReportBodyDto, ReportView, ResolveReportDto } from "@linkcraft/contracts"


@Injectable()
export class AdminService {
  constructor(
    @InjectModel(MODELS.report) private readonly reports: Model<ReportDoc>,
    @InjectModel(MODELS.audit) private readonly audit: Model<AuditDoc>,
    @InjectModel(MODELS.org) private readonly orgs: Model<OrgDoc>,
    @InjectModel(MODELS.listing) private readonly listings: Model<ListingDoc>,
    @InjectModel(MODELS.event) private readonly events: Model<EventDoc>,
    @InjectModel(MODELS.profile) private readonly profiles: Model<ProfileDoc>,
    private readonly users: UsersRepository,
    private readonly notifications: NotificationsService
  ) {}

  async report(userId: string, dto: ReportBodyDto): Promise<MessageResponse> {
    mustBeObjectId(dto.targetId, "The reported item no longer exists")
    mustExist((await this.targetExists(dto.targetType, dto.targetId)) || null, "The reported item no longer exists")
    await orConflict(this.reports.create({ ...dto, reporterId: userId }), "You already reported this")
    return { message: "Thanks, our team will review this" }
  }

  /** Reports must point at a real item, otherwise the admin queue fills with dead links. */
  private async targetExists(type: string, id: string): Promise<boolean> {
    // Already removed listings are gone for everyone, so they cannot be reported again.
    const lookups: Record<string, () => Promise<unknown>> = {
      listing: () => this.listings.exists({ _id: id, status: { $ne: "removed" } }),
      event: () => this.events.exists({ _id: id }),
      profile: () => this.profiles.exists({ _id: id }),
      organization: () => this.orgs.exists({ _id: id }),
    }
    return Boolean(await lookups[type]?.())
  }

  private log(adminId: string, action: string, targetType: string, targetId: string, note = "") {
    return this.audit.create({ adminId, action, targetType, targetId, note })
  }

  async verifications(): Promise<OrgView[]> {
    const rows = await this.orgs.find({ trust: "pending" }).sort({ updatedAt: 1 }).limit(100).lean<Lean<OrgDoc>[]>()
    return rows.map(orgView)
  }

  /** Only organizations in 'pending' can be decided, so a verified page cannot be re-rejected by mistake. */
  async decideOrg(adminId: string, orgId: string, approve: boolean): Promise<OrgView> {
    mustBeObjectId(orgId, "Organization not found")
    const org = await this.orgs
      .findOneAndUpdate(
        { _id: orgId, trust: "pending" },
        { $set: { trust: approve ? "verified" : "unverified" } },
        { new: true }
      )
      .lean<Lean<OrgDoc>>()
    mustExist(org, "No pending review for this organization")
    await this.log(adminId, approve ? "org.verify" : "org.reject", "organization", orgId, org.name)
    const path = `/dashboard/${org.kind}/profile`
    await this.notifications.notify(
      String(org.ownerId),
      approve ? `${org.name} is now verified` : `Verification for ${org.name} was not approved`,
      // Company and organizer settings both live under /dashboard/<kind>/profile; /dashboard/company/company 404s.
      path,
      true,
      (user) => this.notifications.mail.sendOrgVerificationEmail(user.email, org.name, org.kind, approve)
    )
    return orgView(org)
  }

  async listReports(query: AdminPageQuery): Promise<Paged<ReportView>> {
    const filter: Record<string, unknown> = query.status ? { status: query.status } : {}
    const { skip, limit } = pageWindow(query.page)
    const [rows, total] = await Promise.all([
      this.reports.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean<Lean<ReportDoc>[]>(),
      this.reports.countDocuments(filter),
    ])
    const reporters = await this.users.findManyByIds([...new Set(rows.map((r) => String(r.reporterId)))])
    const names = new Map(reporters.map((u) => [u.id, u.name]))
    return paged(rows.map((r) => ({
        id: String(r._id),
        targetType: r.targetType,
        targetId: String(r.targetId),
        reason: r.reason,
        status: r.status,
        reporterName: names.get(String(r.reporterId)) ?? "Unknown",
        resolution: r.resolution,
        createdAt: r.createdAt.toISOString(),
      })), query.page, total)
  }

  async resolveReport(adminId: string, id: string, dto: ResolveReportDto): Promise<MessageResponse> {
    mustBeObjectId(id, "Report not found")
    const report = await this.reports.findOneAndUpdate(
      { _id: id, status: "open" },
      {
        $set: {
          status: dto.action === "dismiss" ? "dismissed" : "resolved",
          resolution: dto.note || dto.action,
          resolvedBy: adminId,
        },
      },
      { new: true }
    )
    mustExist(report, "Open report not found")
    if (dto.action === "remove") await this.removeTarget(report.targetType, String(report.targetId))
    await this.log(adminId, `report.${dto.action}`, report.targetType, String(report.targetId), dto.note)
    return { message: "Report updated" }
  }

  /** 'Remove' hides content without deleting it, so the audit trail stays meaningful. */
  private async removeTarget(type: string, id: string): Promise<void> {
    if (type === "listing") await this.listings.updateOne({ _id: id }, { $set: { status: "removed" } })
    else if (type === "event") await this.events.updateOne({ _id: id }, { $set: { status: "cancelled" } })
    else if (type === "profile") await this.profiles.updateOne({ _id: id }, { $set: { isPublic: false } })
    else if (type === "organization") await this.orgs.updateOne({ _id: id }, { $set: { trust: "unverified" } })
    else throw new BadRequestException("Unknown target")
  }

  async removeListing(adminId: string, id: string): Promise<MessageResponse> {
    mustBeObjectId(id, "Listing not found")
    const result = await this.listings.updateOne({ _id: id }, { $set: { status: "removed" } })
    mustExist(result.matchedCount > 0, "Listing not found")
    await this.log(adminId, "listing.remove", "listing", id)
    return { message: "Listing removed" }
  }

  async listAudit(query: AdminPageQuery): Promise<Paged<AuditView>> {
    const { skip, limit } = pageWindow(query.page)
    const [rows, total] = await Promise.all([
      this.audit.find().sort({ createdAt: -1 }).skip(skip).limit(limit).lean<Lean<AuditDoc>[]>(),
      this.audit.countDocuments(),
    ])
    const admins = await this.users.findManyByIds([...new Set(rows.map((r) => String(r.adminId)))])
    const names = new Map(admins.map((u) => [u.id, u.name]))
    return paged(rows.map((r) => ({
        id: String(r._id),
        adminName: names.get(String(r.adminId)) ?? "Admin",
        action: r.action,
        targetType: r.targetType,
        targetId: r.targetId,
        note: r.note,
        createdAt: r.createdAt.toISOString(),
      })), query.page, total)
  }

  async listUsers(query: AdminPageQuery): Promise<Paged<AdminUserView>> {
    const rx = query.q ? searchRegex(query.q) : null
    const filter = rx ? { $or: [{ name: rx }, { email: rx }] } : {}
    const { skip, limit } = pageWindow(query.page)
    const { items, total } = await this.users.list(filter, skip, limit)
    return paged(items.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        roles: u.roles,
        isEmailVerified: u.isEmailVerified,
        createdAt: u.createdAt.toISOString(),
      })), query.page, total)
  }

  async listOrgs(query: AdminPageQuery): Promise<Paged<OrgView>> {
    const filter: Record<string, unknown> = {}
    if (query.status) filter.trust = query.status
    if (query.q) filter.name = searchRegex(query.q)
    const { skip, limit } = pageWindow(query.page)
    const [rows, total] = await Promise.all([
      this.orgs.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean<Lean<OrgDoc>[]>(),
      this.orgs.countDocuments(filter),
    ])
    return paged(rows.map(orgView), query.page, total)
  }

  async listListings(query: AdminPageQuery): Promise<Paged<ListingView>> {
    const filter: Record<string, unknown> = {}
    if (query.status) filter.status = query.status
    if (query.q) filter.title = searchRegex(query.q)
    const { skip, limit } = pageWindow(query.page)
    const [rows, total] = await Promise.all([
      this.listings.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean<Lean<ListingDoc>[]>(),
      this.listings.countDocuments(filter),
    ])
    const orgs = await loadOrgs(this.orgs, rows.map((l) => l.orgId))
    return paged(rows.map((l) => listingView(l, orgs.get(String(l.orgId))!)), query.page, total)
  }

  async overview(): Promise<Record<string, number>> {
    const [openReports, pending, users, orgs, listings] = await Promise.all([
      this.reports.countDocuments({ status: "open" }),
      this.orgs.countDocuments({ trust: "pending" }),
      this.users.list({}, 0, 1).then((r) => r.total),
      this.orgs.countDocuments(),
      this.listings.countDocuments({ status: "open" }),
    ])
    return { openReports, pending, users, orgs, listings }
  }
}
