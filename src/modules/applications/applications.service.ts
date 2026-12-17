/**
 * The core business rule: one status machine for applications, proposals and staff applications.
 * Rules enforced here, not in the UI: no duplicates, no self-apply, no closed or full targets,
 * only the owner moves forward, only the applicant withdraws, final states never change.
 */

import { ConflictException, Injectable, NotFoundException } from "@nestjs/common"
import { InjectModel } from "@nestjs/mongoose"

import { Model, Types } from "mongoose"

import { STATUS_TRANSITIONS, WITHDRAWABLE_STATUSES } from "@linkcraft/contracts"

import { mustBeObjectId, pageWindow, paged } from "../../common/utils/query.util"
import { NotificationsService } from "../domain/notifications.service"

import {
  ApplicationDoc,
  EventDoc,
  Lean,
  ListingDoc,
  MODELS,
  OrgDoc,
} from "../domain/models"

import { applicationView } from "../domain/views"

import { UsersRepository } from "../users/users.repository"

import { mustBeAllowed, mustBeFree, mustExist, orConflict } from "../../common/errors/rules"
import type { ApplicationView, ApplicationsQuery, ApplyBodyDto, ChangeStatusDto, Paged } from "@linkcraft/contracts"


const FINAL_LABEL = { application: "hired", proposal: "accepted", staff: "confirmed" } as const
const LABELS: Record<string, string> = {
  shortlisted: "shortlisted",
  in_conversation: "moved to conversation",
  rejected: "not selected",
}

@Injectable()
export class ApplicationsService {
  constructor(
    @InjectModel(MODELS.application) private readonly model: Model<ApplicationDoc>,
    @InjectModel(MODELS.listing) private readonly listings: Model<ListingDoc>,
    @InjectModel(MODELS.event) private readonly events: Model<EventDoc>,
    @InjectModel(MODELS.org) private readonly orgs: Model<OrgDoc>,
    private readonly users: UsersRepository,
    private readonly notifications: NotificationsService
  ) {}

  /** Applies to a job/project/collaboration. The unique index makes double-submit impossible even under a race. */
  async applyToListing(userId: string, listingId: string, dto: ApplyBodyDto): Promise<ApplicationView> {
    mustBeObjectId(listingId, "Listing not found")
    const listing = await this.listings.findById(listingId).lean<Lean<ListingDoc>>()
    if (!listing || listing.status === "removed") throw new NotFoundException("Listing not found")
    mustBeAllowed(String(listing.ownerId) !== userId, "You cannot apply to your own listing")
    mustBeFree(listing.status === "open" && !(listing.deadline && listing.deadline < new Date()), "This listing is closed")
    const [org, user] = await Promise.all([
      this.orgs.findById(listing.orgId).lean<Lean<OrgDoc>>(),
      this.users.findById(userId),
    ])
    const doc = await this.insert({
      kind: listing.type === "project" ? "proposal" : "application",
      listingId: listing._id,
      applicantId: userId,
      applicantName: user!.name,
      ownerId: listing.ownerId,
      title: listing.title,
      orgName: org?.name ?? "",
      note: dto.note,
      links: dto.links,
    })
    await this.notifications.notify(
      String(listing.ownerId),
      `${user!.name} applied to ${listing.title}`,
      "/dashboard/company/applications"
    )
    return applicationView(doc)
  }

  /** Applies to a staff role inside an event. */
  async applyToStaffRole(
    userId: string,
    eventId: string,
    roleId: string,
    dto: ApplyBodyDto
  ): Promise<ApplicationView> {
    if (!Types.ObjectId.isValid(eventId) || !Types.ObjectId.isValid(roleId)) {
      throw new NotFoundException("Role not found")
    }
    const event = await this.events.findById(eventId).lean<Lean<EventDoc>>()
    if (!event || event.status !== "published") throw new NotFoundException("Event not found")
    // Staff are needed before the event, so a started event is closed for applications.
    mustBeFree(event.startsAt >= new Date(), "This event has already started")
    const role = event.staffRoles.find((r) => String(r._id) === roleId)
    mustExist(role, "Role not found")
    mustBeAllowed(String(event.ownerId) !== userId, "You cannot apply to your own event")
    mustBeFree(!(role.filled >= role.slots), "This role is full")
    mustBeFree(!(role.deadline && role.deadline < new Date()), "Applications for this role are closed")
    const [org, user] = await Promise.all([
      this.orgs.findById(event.orgId).lean<Lean<OrgDoc>>(),
      this.users.findById(userId),
    ])
    const doc = await this.insert({
      kind: "staff",
      eventId: event._id,
      roleId: role._id,
      applicantId: userId,
      applicantName: user!.name,
      ownerId: event.ownerId,
      title: event.title,
      roleName: role.role,
      orgName: org?.name ?? "",
      note: dto.note,
      links: dto.links,
    })
    await this.notifications.notify(
      String(event.ownerId),
      `${user!.name} applied for ${role.role} at ${event.title}`,
      "/dashboard/organizer/applications"
    )
    return applicationView(doc)
  }

  /** Creates the row with its first history entry; a duplicate-key error becomes a friendly 409. */
  private async insert(input: Record<string, unknown>): Promise<Lean<ApplicationDoc>> {
    const doc = await orConflict(
      this.model.create({
        ...input,
        status: "applied",
        history: [{ status: "applied", at: new Date() }],
      }),
      "You have already applied"
    )
    return doc.toObject() as Lean<ApplicationDoc>
  }

  async mine(userId: string, query: ApplicationsQuery): Promise<Paged<ApplicationView>> {
    return this.page({ applicantId: userId }, query)
  }

  async received(userId: string, query: ApplicationsQuery): Promise<Paged<ApplicationView>> {
    return this.page({ ownerId: userId }, query)
  }

  async forListing(userId: string, listingId: string, query: ApplicationsQuery) {
    return this.page({ ownerId: userId, listingId }, query)
  }

  async forEvent(userId: string, eventId: string, query: ApplicationsQuery) {
    return this.page({ ownerId: userId, eventId }, query)
  }

  private async page(base: Record<string, unknown>, query: ApplicationsQuery): Promise<Paged<ApplicationView>> {
    for (const value of Object.values(base)) {
      if (typeof value === "string" && !Types.ObjectId.isValid(value)) throw new NotFoundException("Not found")
    }
    const filter: Record<string, unknown> = { ...base }
    if (query.kind) filter.kind = query.kind
    if (query.status) filter.status = query.status
    const { skip, limit } = pageWindow(query.page)
    const [rows, total] = await Promise.all([
      this.model.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean<Lean<ApplicationDoc>[]>(),
      this.model.countDocuments(filter),
    ])
    return paged(rows.map(applicationView), query.page, total)
  }

  /** Owner moves an application forward. The write is conditional on the status we read, so two owners clicking at once cannot both win. */
  async changeStatus(userId: string, id: string, dto: ChangeStatusDto): Promise<ApplicationView> {
    const application = await this.find(id)
    mustBeAllowed(String(application.ownerId) === userId, "Only the owner can change status")
    mustBeFree(
      STATUS_TRANSITIONS[application.status].includes(dto.status),
      `Cannot move from ${application.status} to ${dto.status}`
    )

    // Staff roles have limited slots, so confirming one claims a slot before the status is written.
    const claimsSlot = dto.status === "hired" && application.kind === "staff"
    // Staff "hired" takes one slot atomically; if the status write below loses a race the slot is given back.
    // this.logger.debug(`claim slot app=${application._id} status=${dto.status}`)
    if (claimsSlot) {
      const event = await this.events.findById(application.eventId).lean<Lean<EventDoc>>()
      const role = event?.staffRoles.find((r) => String(r._id) === String(application.roleId))
      mustExist(role, "Role not found")
      const claimed = await this.events.updateOne(
        { _id: application.eventId, staffRoles: { $elemMatch: { _id: role._id, filled: { $lt: role.slots } } } },
        { $inc: { "staffRoles.$.filled": 1 } }
      )
      mustBeFree(claimed.modifiedCount, "This role is full")
    }

    const updated = await this.model
      .findOneAndUpdate(
        { _id: id, ownerId: userId, status: application.status },
        { $set: { status: dto.status }, $push: { history: { status: dto.status, at: new Date() } } },
        { new: true }
      )
      .lean<Lean<ApplicationDoc>>()
    if (!updated) {
      // Lost a race with another change: give the slot back so the role is not shown as fuller than it is.
      // this.logger.debug(`status race lost for app=${application._id}, releasing slot`)
      if (claimsSlot) await this.releaseSlot(application)
      throw new ConflictException("The status changed, refresh and try again")
    }

    const label = dto.status === "hired" ? FINAL_LABEL[application.kind] : LABELS[dto.status]
    await this.notifications.notify(
      String(application.applicantId),
      `Your application for ${application.roleName || application.title} was ${label}`,
      "/dashboard/member/applications",
      true
    )
    return applicationView(updated)
  }

  /** Undoes a staff slot claim when the status write lost a race. */
  private releaseSlot(application: Lean<ApplicationDoc>) {
    return this.events.updateOne(
      { _id: application.eventId, "staffRoles._id": application.roleId },
      { $inc: { "staffRoles.$.filled": -1 } }
    )
  }

  /** Applicant withdraws before a final decision. */
  async withdraw(userId: string, id: string): Promise<ApplicationView> {
    const application = await this.find(id)
    mustBeAllowed(String(application.applicantId) === userId, "Not your application")
    mustBeFree(WITHDRAWABLE_STATUSES.includes(application.status), "This application can no longer be withdrawn")
    const updated = await this.model
      .findOneAndUpdate(
        { _id: id, applicantId: userId, status: application.status },
        { $set: { status: "withdrawn" }, $push: { history: { status: "withdrawn", at: new Date() } } },
        { new: true }
      )
      .lean<Lean<ApplicationDoc>>()
    mustBeFree(updated, "The status changed, refresh and try again")
    await this.notifications.notify(
      String(application.ownerId),
      `${application.applicantName} withdrew from ${application.roleName || application.title}`,
      "/dashboard/company/applications"
    )
    return applicationView(updated)
  }

  private async find(id: string): Promise<Lean<ApplicationDoc>> {
    mustBeObjectId(id, "Application not found")
    const application = await this.model.findById(id).lean<Lean<ApplicationDoc>>()
    mustExist(application, "Application not found")
    return application
  }
}
