/**
 * Events and the paid staff roles inside them; people apply to roles through ApplicationsService.
 */

import { Injectable, Logger } from "@nestjs/common"
import { InjectModel } from "@nestjs/mongoose"

import { Model } from "mongoose"


import { locationFilter, mustBeObjectId, makeSlug, pageWindow, paged, searchRegex } from "../../common/utils/query.util"

import { ApplicationDoc, EventDoc, Lean, MODELS, OrgDoc } from "../domain/models"

import { eventView, loadOrgs, loadParents } from "../domain/views"

import { MailService } from "../mail/mail.service"
import { NotificationsService } from "../domain/notifications.service"

import { mustBeAllowed, mustBeFree, mustBeValid, mustExist } from "../../common/errors/rules"
import type { EventBodyDto, EventQuery, EventView, Paged, UpdateEventDto } from "@linkcraft/contracts"


@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name)

  constructor(
    @InjectModel(MODELS.event) private readonly model: Model<EventDoc>,
    @InjectModel(MODELS.org) private readonly orgs: Model<OrgDoc>,
    @InjectModel(MODELS.application) private readonly applications: Model<ApplicationDoc>,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService
  ) {}

  private toRoles(dto: EventBodyDto["staffRoles"]) {
    return dto.map((r) => ({ ...r, filled: 0 }))
  }

  async create(userId: string, dto: EventBodyDto): Promise<EventView> {
    const org = await this.orgs.findOne({ ownerId: userId, kind: "organizer" }).lean<Lean<OrgDoc>>()
    mustBeAllowed(org, "Create your organizer page before adding events")
    const event = await this.model.create({
      ...dto,
      staffRoles: this.toRoles(dto.staffRoles),
      orgId: org._id,
      ownerId: userId,
      slug: makeSlug(dto.title),
    })
    return eventView(event.toObject() as Lean<EventDoc>, org, await loadParents(this.orgs, [org]))
  }

  private async owned(userId: string, id: string): Promise<Lean<EventDoc>> {
    mustBeObjectId(id, "Event not found")
    const event = await this.model.findById(id).lean<Lean<EventDoc>>()
    mustExist(event, "Event not found")
    mustBeAllowed(String(event.ownerId) === userId, "This is not your event")
    return event
  }

  async update(userId: string, id: string, dto: UpdateEventDto): Promise<EventView> {
    const event = await this.owned(userId, id)
    // A cancelled event is closed for good; editing it would only confuse people who already got the cancel notice.
    mustBeFree(event.status !== "cancelled", "This event was cancelled")
    mustBeFree(event.status !== "published" || event.startsAt >= new Date(), "This event has already started")
    const { staffRoles, ...rest } = dto
    const set: Record<string, unknown> = { ...rest }
    if (staffRoles) mustBeFree(event.status === "draft", "Staff roles cannot be changed after publishing")
    const nextRoles = staffRoles ? this.toRoles(staffRoles) : null
    if (nextRoles) set.staffRoles = nextRoles
    mustBeValid(
      (nextRoles ?? event.staffRoles).reduce((sum, role) => sum + role.slots, 0) <= (dto.capacity ?? event.capacity),
      "Role slots add up to more than the event capacity"
    )
    const filter: Record<string, unknown> = { _id: id, status: event.status }
    const updated = await this.model.findOneAndUpdate(filter, { $set: set }, { returnDocument: "after" }).lean<Lean<EventDoc>>()
    mustBeFree(updated, "The event changed, refresh and try again")
    return this.withOrg(updated)
  }

  async publish(userId: string, id: string): Promise<EventView> {
    const event = await this.owned(userId, id)
    // Only a draft can go live: a cancelled event must not come back by calling publish again.
    mustBeFree(event.status === "draft", event.status === "published" ? "Already published" : "A cancelled event cannot be published")
    const updated = await this.model
      .findOneAndUpdate({ _id: id, status: "draft" }, { $set: { status: "published" } }, { returnDocument: "after" })
      .lean<Lean<EventDoc>>()
    mustBeFree(updated, "The event changed, refresh and try again")
    return this.withOrg(updated)
  }

  async cancel(userId: string, id: string): Promise<EventView> {
    const event = await this.owned(userId, id)
    mustBeFree(event.status !== "cancelled", "Already cancelled")
    mustBeFree(event.status !== "published" || event.startsAt >= new Date(), "This event has already started")
    const updated = await this.model
      .findOneAndUpdate({ _id: id, status: { $ne: "cancelled" } }, { $set: { status: "cancelled" } }, { returnDocument: "after" })
      .lean<Lean<EventDoc>>()
    mustBeFree(updated, "Already cancelled")
    void this.notifyEventCancelled(updated).catch((error: Error) =>
      this.logger.error(`event cancellation emails failed: ${error.message}`)
    )
    return this.withOrg(updated)
  }

  async list(query: EventQuery): Promise<Paged<EventView>> {
    const filter: Record<string, unknown> = {
      status: "published",
      startsAt: { $gte: new Date(Date.now() - 86_400_000) },
    }
    if (query.category) filter.category = { $in: query.category }
    if (query.mode) filter.mode = { $in: query.mode }
    Object.assign(filter, locationFilter(query))
    if (query.staff) filter["staffRoles.0"] = { $exists: true }
    if (query.q) {
      const rx = searchRegex(query.q)
      filter.$or = [{ title: rx }, { about: rx }, { category: rx }]
    }
    const { skip, limit } = pageWindow(query.page)
    const [rows, total] = await Promise.all([
      this.model.find(filter).sort({ startsAt: 1 }).skip(skip).limit(limit).lean<Lean<EventDoc>[]>(),
      this.model.countDocuments(filter),
    ])
    const orgs = await loadOrgs(this.orgs, rows.map((e) => e.orgId))
    const parents = await loadParents(this.orgs, orgs.values())
    return paged(rows.map((e) => eventView(e, orgs.get(String(e.orgId))!, parents)), query.page, total)
  }

  async mine(userId: string): Promise<EventView[]> {
    const rows = await this.model.find({ ownerId: userId }).sort({ startsAt: -1 }).limit(100).lean<Lean<EventDoc>[]>()
    const orgs = await loadOrgs(this.orgs, rows.map((e) => e.orgId))
    const parents = await loadParents(this.orgs, orgs.values())
    return rows.map((e) => eventView(e, orgs.get(String(e.orgId))!, parents))
  }

  async bySlug(slug: string): Promise<EventView> {
    const event = await this.model
      .findOne({ slug, status: { $in: ["published", "cancelled"] } })
      .lean<Lean<EventDoc>>()
    mustExist(event, "Event not found")
    return this.withOrg(event)
  }

  private async notifyEventCancelled(event: Lean<EventDoc>): Promise<void> {
    const crew = await this.applications
      .find({ eventId: event._id, kind: "staff", status: { $nin: ["rejected", "withdrawn"] } })
      .select("applicantId roleName")
      .lean<Pick<Lean<ApplicationDoc>, "applicantId" | "roleName">[]>()
    const batchSize = 20
    for (let i = 0; i < crew.length; i += batchSize) {
      await Promise.allSettled(
        crew.slice(i, i + batchSize).map((member) =>
          this.notifications.notify(
            String(member.applicantId),
            `${event.title} was cancelled${member.roleName ? ` (your ${member.roleName} role)` : ""}`,
            "/dashboard/member/crew",
            true,
            (user) => this.mail.sendEventCancelledEmail(user.email, user.name, event.title, event.slug),
            { topic: "events" }
          )
        )
      )
    }
  }

  private async withOrg(event: Lean<EventDoc>): Promise<EventView> {
    const org = await this.orgs.findById(event.orgId).lean<Lean<OrgDoc>>()
    return eventView(event, org!, await loadParents(this.orgs, [org!]))
  }
}
