/**
 * Events, staff roles inside events, and registrations with a seat-safe capacity check.
 */

import { ConflictException, Injectable, Logger } from "@nestjs/common"
import { InjectModel } from "@nestjs/mongoose"

import { Model, Types } from "mongoose"


import { mustBeObjectId, isDuplicateKeyError, makeSlug, pageWindow, paged, searchRegex } from "../../common/utils/query.util"

import { EventDoc, Lean, MODELS, OrgDoc, RegistrationDoc } from "../domain/models"

import { eventView, loadOrgs, loadParents } from "../domain/views"

import { MailService } from "../mail/mail.service"
import { NotificationsService } from "../domain/notifications.service"

import { mustBeAllowed, mustBeFree, mustBeValid, mustExist } from "../../common/errors/rules"
import type { EventBodyDto, EventQuery, EventView, Paged, RegistrationBodyDto, RegistrationView, UpdateEventDto } from "@linkcraft/contracts"


@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name)

  constructor(
    @InjectModel(MODELS.event) private readonly model: Model<EventDoc>,
    @InjectModel(MODELS.org) private readonly orgs: Model<OrgDoc>,
    @InjectModel(MODELS.registration) private readonly registrations: Model<RegistrationDoc>,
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
    // Shrinking capacity below already confirmed seats would silently overbook the event.
    if (dto.capacity !== undefined) {
      mustBeValid(dto.capacity >= event.registeredCount, "Capacity cannot be lower than already registered attendees")
    }
    const { staffRoles, ...rest } = dto
    const set: Record<string, unknown> = { ...rest }
    if (staffRoles && event.status === "draft") set.staffRoles = this.toRoles(staffRoles)
    const filter: Record<string, unknown> = { _id: id, status: event.status }
    if (dto.capacity !== undefined) filter.registeredCount = { $lte: dto.capacity }
    let updated = await this.model.findOneAndUpdate(filter, { $set: set }, { new: true }).lean<Lean<EventDoc>>()
    mustBeFree(updated, "The event changed, refresh and try again")

    // When a published event gains seats, fill those new seats from the oldest waitlist entries first.
    if (dto.capacity !== undefined && dto.capacity > event.capacity && event.status === "published") {
      if (await this.promoteWaitlisted(id, updated.capacity - updated.registeredCount)) {
        updated = await this.model.findById(id).lean<Lean<EventDoc>>()
      }
    }
    return this.withOrg(updated!)
  }

  async publish(userId: string, id: string): Promise<EventView> {
    const event = await this.owned(userId, id)
    // Only a draft can go live: a cancelled event must not come back by calling publish again.
    mustBeFree(event.status === "draft", event.status === "published" ? "Already published" : "A cancelled event cannot be published")
    const updated = await this.model
      .findOneAndUpdate({ _id: id, status: "draft" }, { $set: { status: "published" } }, { new: true })
      .lean<Lean<EventDoc>>()
    mustBeFree(updated, "The event changed, refresh and try again")
    return this.withOrg(updated)
  }

  async cancel(userId: string, id: string): Promise<EventView> {
    const event = await this.owned(userId, id)
    mustBeFree(event.status !== "cancelled", "Already cancelled")
    const updated = await this.model
      .findOneAndUpdate({ _id: id, status: { $ne: "cancelled" } }, { $set: { status: "cancelled" } }, { new: true })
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

  /** Public registration. The seat is claimed with one atomic update, so the 51st person on a 50-seat event goes to the waitlist
  even when many requests arrive at the same moment. */
  async register(eventId: string, dto: RegistrationBodyDto): Promise<RegistrationView> {
    mustBeObjectId(eventId, "Event not found")
    const found = await this.model.findById(eventId).lean<Lean<EventDoc>>()
    const event = found?.status === "published" ? found : null
    mustExist(event, "Event not found")
    // Past events take no new sign-ups.
    mustBeValid(event.startsAt >= new Date(), "This event has already started")
    mustBeFree(
      !(await this.registrations.exists({ eventId, email: dto.email, status: { $ne: "cancelled" } })),
      "This email is already registered"
    )

    const seat = await this.model.updateOne(
      // Seat claim: the capacity check and the increment are one atomic update, so no overbooking.
      // If this matches nothing the event is full (or unpublished) and the person is waitlisted.
      { _id: eventId, status: "published", $expr: { $lt: ["$registeredCount", "$capacity"] } },
      { $inc: { registeredCount: 1 } }
    )
    const status = seat.modifiedCount ? "registered" : "waitlist"

    let registration: Lean<RegistrationDoc>
    try {
      const now = new Date()
      const reused = await this.registrations
        .findOneAndUpdate(
          { eventId, email: dto.email, status: "cancelled" },
          { $set: { name: dto.name, status, createdAt: now, updatedAt: now } },
          { new: true, overwriteImmutable: true, timestamps: false }
        )
        .lean<Lean<RegistrationDoc>>()
      registration =
        reused ??
        ((await this.registrations.create({ eventId, name: dto.name, email: dto.email, status })).toObject() as Lean<RegistrationDoc>)
    } catch (error) {
      if (status === "registered") await this.model.updateOne({ _id: eventId }, { $inc: { registeredCount: -1 } })
      if (isDuplicateKeyError(error)) {
        throw new ConflictException("This email is already registered")
      }
      throw error
    }

    void this.notifications
      .canSendByEmail(dto.email, "events")
      .then((allowed) =>
        allowed
          ? this.mail.sendEventRegistrationEmail(
              dto.email,
              dto.name,
              event.title,
              status,
              event.slug,
              event.startsAt,
              this.eventLocation(event)
            )
          : undefined
      )
      .catch((error: Error) => this.logger.error(`registration email failed: ${error.message}`))

    return this.registrationView(registration, await this.waitlistPositions([registration]))
  }

  /** Cancels a registration by id (organizer or attendee) or by the caller's email, freeing a confirmed seat for the waitlist. */
  async cancelRegistration(
    user: { id: string; email: string },
    eventId: string,
    registrationId?: string
  ): Promise<RegistrationView> {
    mustBeObjectId(eventId, "Event not found")
    const event = await this.model.findById(eventId).lean<Lean<EventDoc>>()
    mustExist(event, "Event not found")

    let reg: Lean<RegistrationDoc> | null
    if (registrationId) {
      mustBeObjectId(registrationId, "Registration not found")
      reg = await this.registrations.findOne({ _id: registrationId, eventId }).lean<Lean<RegistrationDoc>>()
      mustExist(reg, "Registration not found")
      // Only the event owner or the attendee who owns that email can cancel a specific registration.
      mustBeAllowed(
        String(event.ownerId) === user.id || reg.email.toLowerCase() === user.email.toLowerCase(),
        "You cannot cancel this registration"
      )
    } else {
      reg = await this.registrations
        .findOne({ eventId, email: user.email.toLowerCase(), status: { $in: ["registered", "waitlist"] } })
        .lean<Lean<RegistrationDoc>>()
      mustExist(reg, "Registration not found")
    }

    mustBeFree(reg.status !== "cancelled", "Registration already cancelled")

    // Guard against concurrent cancels on the same row so registeredCount is decremented at most once.
    const updated = await this.registrations.updateOne(
      { _id: reg._id, status: reg.status },
      { $set: { status: "cancelled" } }
    )
    mustBeFree(updated.modifiedCount === 1, "Registration already cancelled")

    // Only confirmed seats free up capacity; waitlisted cancellations leave registeredCount unchanged.
    if (reg.status === "registered") {
      await this.model.updateOne({ _id: eventId, registeredCount: { $gt: 0 } }, { $inc: { registeredCount: -1 } })
      await this.promoteWaitlisted(eventId, 1)
    }

    void this.notifications
      .canSendByEmail(reg.email, "events")
      .then((allowed) =>
        allowed
          ? this.mail.sendEventRegistrationEmail(
              reg.email,
              reg.name,
              event.title,
              "cancelled",
              event.slug,
              event.startsAt,
              this.eventLocation(event)
            )
          : undefined
      )
      .catch((error: Error) => this.logger.error(`cancellation email failed: ${error.message}`))

    return this.registrationView({ ...reg, status: "cancelled" }, new Map())
  }

  /** Moves up to `count` of the oldest waitlisted people into open seats with a fixed number of queries, never past capacity. */
  private async promoteWaitlisted(eventId: string, count: number): Promise<number> {
    if (count < 1) return 0
    const queue = await this.registrations
      .find({ eventId, status: "waitlist" })
      .sort({ createdAt: 1 })
      .limit(count)
      .select("name email")
      .lean<Pick<Lean<RegistrationDoc>, "_id" | "name" | "email">[]>()
    if (!queue.length) return 0

    // Claims min(free seats, queue length) in one atomic update; the old document tells how many seats were taken.
    const before = await this.model
      .findOneAndUpdate(
        { _id: eventId, status: "published", $expr: { $lt: ["$registeredCount", "$capacity"] } },
        [{ $set: { registeredCount: { $min: ["$capacity", { $add: ["$registeredCount", queue.length] }] } } }]
      )
      .lean<Lean<EventDoc>>()
    if (!before) return 0
    const claimed = Math.min(before.capacity - before.registeredCount, queue.length)
    const chosen = queue.slice(0, claimed)
    const ids = chosen.map((r) => r._id)

    const { modifiedCount } = await this.registrations.updateMany(
      { _id: { $in: ids }, status: "waitlist" },
      { $set: { status: "registered" } }
    )
    // Someone in the batch cancelled meanwhile: give their seats back so registeredCount stays exact.
    if (modifiedCount < claimed) {
      await this.model.updateOne({ _id: eventId }, { $inc: { registeredCount: modifiedCount - claimed } })
    }
    const promoted =
      modifiedCount === chosen.length
        ? chosen
        : await this.registrations
            .find({ _id: { $in: ids }, status: "registered" })
            .select("name email")
            .lean<Pick<Lean<RegistrationDoc>, "_id" | "name" | "email">[]>()

    void this.notifications
      .blockedEmails(promoted.map((p) => p.email), "events")
      .then((blocked) =>
        Promise.allSettled(
          promoted
            .filter((p) => !blocked.has(p.email.toLowerCase()))
            .map((p) =>
              this.mail.sendEventRegistrationEmail(
                p.email,
                p.name,
                before.title,
                "promoted",
                before.slug,
                before.startsAt,
                this.eventLocation(before)
              )
            )
        )
      )
      .catch((error: Error) => this.logger.error(`waitlist promotion email failed: ${error.message}`))
    return modifiedCount
  }

  /** 1-based queue place of each waitlisted row, from one aggregate over the events involved. */
  private async waitlistPositions(rows: Lean<RegistrationDoc>[]): Promise<Map<string, number>> {
    const waiting = rows.filter((r) => r.status === "waitlist")
    if (!waiting.length) return new Map()
    const ranked = await this.registrations.aggregate<{ _id: Types.ObjectId; position: number }>([
      { $match: { eventId: { $in: waiting.map((r) => new Types.ObjectId(String(r.eventId))) }, status: "waitlist" } },
      {
        $setWindowFields: {
          partitionBy: "$eventId",
          sortBy: { createdAt: 1, _id: 1 },
          output: { position: { $sum: 1, window: { documents: ["unbounded", "current"] } } },
        },
      },
      { $match: { _id: { $in: waiting.map((r) => r._id) } } },
      { $project: { position: 1 } },
    ])
    return new Map(ranked.map((r) => [String(r._id), r.position]))
  }

  async registrationsFor(userId: string, eventId: string): Promise<RegistrationView[]> {
    await this.owned(userId, eventId)
    const rows = await this.registrations
      .find({ eventId })
      .sort({ createdAt: 1 })
      .limit(1000)
      .lean<Lean<RegistrationDoc>[]>()
    const positions = await this.waitlistPositions(rows)
    return rows.map((r) => this.registrationView(r, positions))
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
    const [orgs, positions] = await Promise.all([
      loadOrgs(this.orgs, events.map((e) => e.orgId)),
      this.waitlistPositions(rows),
    ])
    const parents = await loadParents(this.orgs, orgs.values())
    return rows.flatMap((r) => {
      const event = byId.get(String(r.eventId))
      return event
        ? [{ ...this.registrationView(r, positions), event: eventView(event, orgs.get(String(event.orgId))!, parents) }]
        : []
    })
  }

  private registrationView(r: Lean<RegistrationDoc>, positions: Map<string, number>): RegistrationView {
    return {
      id: String(r._id),
      name: r.name,
      email: r.email,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      waitlistPosition: r.status === "waitlist" ? (positions.get(String(r._id)) ?? null) : null,
    }
  }

  private eventLocation(event: Pick<Lean<EventDoc>, "venue" | "city" | "mode">): string | undefined {
    const place = [event.venue, event.city]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(", ")
    if (place) return place
    return event.mode === "remote" ? "Remote" : undefined
  }

  private async notifyEventCancelled(event: Lean<EventDoc>): Promise<void> {
    const attendees = await this.registrations
      .find({ eventId: event._id, status: { $in: ["registered", "waitlist"] } })
      .select("name email")
      .lean<Pick<Lean<RegistrationDoc>, "name" | "email">[]>()
    const blocked = await this.notifications.blockedEmails(
      attendees.map((a) => a.email),
      "events"
    )
    const recipients = attendees.filter((a) => !blocked.has(a.email.toLowerCase()))
    const batchSize = 20
    for (let i = 0; i < recipients.length; i += batchSize) {
      const batch = recipients.slice(i, i + batchSize)
      const results = await Promise.allSettled(
        batch.map((attendee) =>
          this.mail.sendEventCancelledEmail(attendee.email, attendee.name, event.title, event.slug)
        )
      )
      for (const result of results) {
        if (result.status === "rejected") {
          const reason = result.reason instanceof Error ? result.reason.message : String(result.reason)
          this.logger.error(`event cancelled email failed: ${reason}`)
        }
      }
    }
  }

  private async withOrg(event: Lean<EventDoc>): Promise<EventView> {
    const org = await this.orgs.findById(event.orgId).lean<Lean<OrgDoc>>()
    return eventView(event, org!, await loadParents(this.orgs, [org!]))
  }
}
