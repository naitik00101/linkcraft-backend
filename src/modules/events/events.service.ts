/**
 * Events, staff roles inside events, and registrations with a seat-safe capacity check.
 */

import { ConflictException, Injectable, Logger } from "@nestjs/common"
import { InjectModel } from "@nestjs/mongoose"

import { Model } from "mongoose"


import { mustBeObjectId, isDuplicateKeyError, makeSlug, pageWindow, paged, searchRegex } from "../../common/utils/query.util"

import { EventDoc, Lean, MODELS, OrgDoc, RegistrationDoc } from "../domain/models"

import { eventView, loadOrgs } from "../domain/views"

import { MailService } from "../mail/mail.service"

import { mustBeAllowed, mustBeFree, mustBeValid, mustExist } from "../../common/errors/rules"
import type { EventBodyDto, EventQuery, EventView, Paged, RegistrationBodyDto, RegistrationView, UpdateEventDto } from "@linkcraft/contracts"


@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name)

  constructor(
    @InjectModel(MODELS.event) private readonly model: Model<EventDoc>,
    @InjectModel(MODELS.org) private readonly orgs: Model<OrgDoc>,
    @InjectModel(MODELS.registration) private readonly registrations: Model<RegistrationDoc>,
    private readonly mail: MailService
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
    return eventView(event.toObject() as Lean<EventDoc>, org)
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
    const { staffRoles, ...rest } = dto
    const set: Record<string, unknown> = { ...rest }
    if (staffRoles && event.status === "draft") set.staffRoles = this.toRoles(staffRoles)
    const updated = await this.model.findByIdAndUpdate(id, { $set: set }, { new: true }).lean<Lean<EventDoc>>()
    return this.withOrg(updated!)
  }

  async publish(userId: string, id: string): Promise<EventView> {
    const event = await this.owned(userId, id)
    // Only a draft can go live: a cancelled event must not come back by calling publish again.
    mustBeFree(event.status === "draft", event.status === "published" ? "Already published" : "A cancelled event cannot be published")
    const updated = await this.model
      .findByIdAndUpdate(id, { $set: { status: "published" } }, { new: true })
      .lean<Lean<EventDoc>>()
    return this.withOrg(updated!)
  }

  async cancel(userId: string, id: string): Promise<EventView> {
    const event = await this.owned(userId, id)
    mustBeFree(event.status !== "cancelled", "Already cancelled")
    const updated = await this.model
      .findByIdAndUpdate(id, { $set: { status: "cancelled" } }, { new: true })
      .lean<Lean<EventDoc>>()
    return this.withOrg(updated!)
  }

  async list(query: EventQuery): Promise<Paged<EventView>> {
    const filter: Record<string, unknown> = {
      status: "published",
      startsAt: { $gte: new Date(Date.now() - 86_400_000) },
    }
    if (query.category) filter.category = { $in: query.category }
    if (query.mode) filter.mode = { $in: query.mode }
    if (query.city) filter.city = searchRegex(query.city)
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
    return paged(rows.map((e) => eventView(e, orgs.get(String(e.orgId))!)), query.page, total)
  }

  async mine(userId: string): Promise<EventView[]> {
    const rows = await this.model.find({ ownerId: userId }).sort({ startsAt: -1 }).limit(100).lean<Lean<EventDoc>[]>()
    const orgs = await loadOrgs(this.orgs, rows.map((e) => e.orgId))
    return rows.map((e) => eventView(e, orgs.get(String(e.orgId))!))
  }

  async bySlug(slug: string): Promise<EventView> {
    const event = await this.model
      .findOne({ slug, status: { $in: ["published", "cancelled"] } })
      .lean<Lean<EventDoc>>()
    mustExist(event, "Event not found")
    return this.withOrg(event)
  }

  /** Public registration. The seat is claimed with one atomic update, so the 51st person on a 50-seat event goes to the waitlist
  even when many requests arrive at the same moment. */
  async register(eventId: string, dto: RegistrationBodyDto): Promise<RegistrationView> {
    mustBeObjectId(eventId, "Event not found")
    const found = await this.model.findById(eventId).lean<Lean<EventDoc>>()
    const event = found?.status === "published" ? found : null
    mustExist(event, "Event not found")
    // Past events take no new sign-ups.
    mustBeValid(event.startsAt >= new Date(), "This event has already started")
    mustBeFree(!(await this.registrations.exists({ eventId, email: dto.email })), "This email is already registered")

    const seat = await this.model.updateOne(
      // Seat claim: the capacity check and the increment are one atomic update, so no overbooking.
      // If this matches nothing the event is full (or unpublished) and the person is waitlisted.
      { _id: eventId, status: "published", $expr: { $lt: ["$registeredCount", "$capacity"] } },
      { $inc: { registeredCount: 1 } }
    )
    const status = seat.modifiedCount ? "registered" : "waitlist"

    let registration: Lean<RegistrationDoc>
    try {
      const created = await this.registrations.create({ eventId, name: dto.name, email: dto.email, status })
      registration = created.toObject() as Lean<RegistrationDoc>
    } catch (error) {
      if (status === "registered") await this.model.updateOne({ _id: eventId }, { $inc: { registeredCount: -1 } })
      if (isDuplicateKeyError(error)) {
        throw new ConflictException("This email is already registered")
      }
      throw error
    }

    const body =
      status === "registered"
        ? `You are registered for ${event.title}.`
        : `${event.title} is full. You are on the waitlist and we will email you if a seat opens.`
    this.mail
      .sendNotice(dto.email, `Registration: ${event.title}`, body, `/events/${event.slug}`, "View event")
      .catch((error: Error) => this.logger.error(`registration email failed: ${error.message}`))

    return this.registrationView(registration)
  }

  async registrationsFor(userId: string, eventId: string): Promise<RegistrationView[]> {
    await this.owned(userId, eventId)
    const rows = await this.registrations
      .find({ eventId })
      .sort({ createdAt: 1 })
      .limit(1000)
      .lean<Lean<RegistrationDoc>[]>()
    return rows.map((r) => this.registrationView(r))
  }

  /** Registrations are matched by email because attendees need no account. */
  async registrationsByEmail(email: string): Promise<(RegistrationView & { event: EventView })[]> {
    const rows = await this.registrations
      .find({ email })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean<Lean<RegistrationDoc>[]>()
    const events = await this.model
      .find({ _id: { $in: rows.map((r) => r.eventId) } })
      .lean<Lean<EventDoc>[]>()
    const byId = new Map(events.map((e) => [String(e._id), e]))
    const orgs = await loadOrgs(this.orgs, events.map((e) => e.orgId))
    return rows.flatMap((r) => {
      const event = byId.get(String(r.eventId))
      return event
        ? [{ ...this.registrationView(r), event: eventView(event, orgs.get(String(event.orgId))!) }]
        : []
    })
  }

  private registrationView(r: Lean<RegistrationDoc>): RegistrationView {
    return {
      id: String(r._id),
      name: r.name,
      email: r.email,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
    }
  }

  private async withOrg(event: Lean<EventDoc>): Promise<EventView> {
    const org = await this.orgs.findById(event.orgId).lean<Lean<OrgDoc>>()
    return eventView(event, org!)
  }
}
