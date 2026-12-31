/**
 * Events, staff roles inside events, and registrations with a seat-safe capacity check.
 */

import { ConflictException, Injectable, Logger } from "@nestjs/common"
import { InjectModel } from "@nestjs/mongoose"

import { Model } from "mongoose"


import { locationFilter, mustBeObjectId, isDuplicateKeyError, makeSlug, pageWindow, paged, searchRegex } from "../../common/utils/query.util"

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
    if (staffRoles) {
      // People may already have applied to or filled the published roles, so replacing the list would orphan them.
      mustBeFree(event.status === "draft", "Staff roles cannot be changed after publishing")
      set.staffRoles = this.toRoles(staffRoles)
    }
    // Shrinking capacity below already confirmed seats would silently overbook the event. The check is part of
    // the write, so a seat taken between our read and this update cannot slip through.
    const seatsFit = dto.capacity === undefined ? {} : { registeredCount: { $lte: dto.capacity } }
    let updated = await this.model
      .findOneAndUpdate({ _id: id, status: event.status, ...seatsFit }, { $set: set }, { new: true })
      .lean<Lean<EventDoc>>()
    if (!updated) {
      const current = await this.owned(userId, id)
      mustBeValid(
        dto.capacity === undefined || dto.capacity >= current.registeredCount,
        "Capacity cannot be lower than already registered attendees"
      )
      throw new ConflictException("The event changed, refresh and try again")
    }

    // When a published event gains seats, fill those new seats from the oldest waitlist entries first.
    if (dto.capacity !== undefined && dto.capacity > event.capacity && event.status === "published") {
      const openSeats = dto.capacity - event.registeredCount
      let promoted = 0
      for (let i = 0; i < openSeats; i++) {
        if (!(await this.promoteNextWaitlisted(id))) break
        promoted++
      }
      if (promoted > 0) {
        updated = (await this.model.findById(id).lean<Lean<EventDoc>>()) ?? updated
      }
    }
    return this.withOrg(updated)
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
    void this.notifyEventCancelled(updated!).catch((error: Error) =>
      this.logger.error(`event cancellation emails failed: ${error.message}`)
    )
    return this.withOrg(updated!)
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
    const previous = await this.registrations.findOne({ eventId, email: dto.email }).lean<Lean<RegistrationDoc>>()
    mustBeFree(!previous || previous.status === "cancelled", "This email is already registered")
    mustBeFree(previous?.cancelledBy !== "organizer", "The organizer cancelled this registration")

    const seat = await this.model.updateOne(
      // Seat claim: the capacity check and the increment are one atomic update, so no overbooking.
      // If this matches nothing the event is full (or unpublished) and the person is waitlisted.
      { _id: eventId, status: "published", $expr: { $lt: ["$registeredCount", "$capacity"] } },
      { $inc: { registeredCount: 1 } }
    )
    const status = seat.modifiedCount ? "registered" : "waitlist"

    let registration: Lean<RegistrationDoc>
    try {
      registration = previous
        ? await this.reopenRegistration(previous._id, dto.name, status)
        : ((
            await this.registrations.create({ eventId, name: dto.name, email: dto.email, status })
          ).toObject() as Lean<RegistrationDoc>)
    } catch (error) {
      if (status === "registered") await this.model.updateOne({ _id: eventId }, { $inc: { registeredCount: -1 } })
      if (isDuplicateKeyError(error)) {
        throw new ConflictException("This email is already registered")
      }
      throw error
    }

    this.mail
      .sendEventRegistrationEmail(
        dto.email,
        dto.name,
        event.title,
        status,
        event.slug,
        event.startsAt,
        this.eventLocation(event)
      )
      .catch((error: Error) => this.logger.error(`registration email failed: ${error.message}`))

    return this.registrationView(registration)
  }

  /**
   * Signing up again after cancelling reuses the cancelled row (one row per email and event).
   * createdAt is the waitlist position, so it restarts now: a returning person queues behind everyone already waiting.
   */
  private async reopenRegistration(
    id: RegistrationDoc["eventId"],
    name: string,
    status: "registered" | "waitlist"
  ): Promise<Lean<RegistrationDoc>> {
    const reopened = await this.registrations
      .findOneAndUpdate(
        { _id: id, status: "cancelled" },
        { $set: { name, status, createdAt: new Date() }, $unset: { cancelledBy: "" } },
        { new: true, overwriteImmutable: true }
      )
      .lean<Lean<RegistrationDoc>>()
    mustBeFree(reopened, "This email is already registered")
    return reopened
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

    const byAttendee = reg.email.toLowerCase() === user.email.toLowerCase()
    // Guard against concurrent cancels on the same row so registeredCount is decremented at most once.
    const updated = await this.registrations.updateOne(
      { _id: reg._id, status: reg.status },
      { $set: { status: "cancelled", cancelledBy: byAttendee ? "attendee" : "organizer" } }
    )
    mustBeFree(updated.modifiedCount === 1, "Registration already cancelled")

    // Only confirmed seats free up capacity; waitlisted cancellations leave registeredCount unchanged.
    if (reg.status === "registered") {
      await this.model.updateOne({ _id: eventId, registeredCount: { $gt: 0 } }, { $inc: { registeredCount: -1 } })
      await this.promoteNextWaitlisted(eventId)
    }

    this.mail
      .sendEventRegistrationEmail(
        reg.email,
        reg.name,
        event.title,
        "cancelled",
        event.slug,
        event.startsAt,
        this.eventLocation(event)
      )
      .catch((error: Error) => this.logger.error(`cancellation email failed: ${error.message}`))

    return this.registrationView({ ...reg, status: "cancelled" })
  }

  /** Atomically claims one open seat on a published event and promotes the oldest waitlisted person into it. */
  private async promoteNextWaitlisted(eventId: string): Promise<boolean> {
    // Claim the seat before touching any registration so parallel promotions cannot exceed capacity.
    const seat = await this.model
      .findOneAndUpdate(
        { _id: eventId, status: "published", $expr: { $lt: ["$registeredCount", "$capacity"] } },
        { $inc: { registeredCount: 1 } },
        { new: true }
      )
      .lean<Lean<EventDoc>>()
    if (!seat) return false

    const promoted = await this.registrations
      .findOneAndUpdate(
        { eventId, status: "waitlist" },
        { $set: { status: "registered" } },
        { sort: { createdAt: 1 }, new: true }
      )
      .lean<Lean<RegistrationDoc>>()

    if (!promoted) {
      // Release the reserved seat when the waitlist is empty so registeredCount stays accurate.
      await this.model.updateOne({ _id: eventId, registeredCount: { $gt: 0 } }, { $inc: { registeredCount: -1 } })
      return false
    }

    // this.logger.debug(`promoted ${promoted.email} for event ${eventId}`)
    this.mail
      .sendEventRegistrationEmail(
        promoted.email,
        promoted.name,
        seat.title,
        "promoted",
        seat.slug,
        seat.startsAt,
        this.eventLocation(seat)
      )
      .catch((error: Error) => this.logger.error(`waitlist promotion email failed: ${error.message}`))
    return true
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

  private eventLocation(event: Pick<Lean<EventDoc>, "venue" | "city" | "state" | "country" | "mode">): string | undefined {
    const place = [event.venue, event.city, event.state, event.country]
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
    const batchSize = 20
    for (let i = 0; i < attendees.length; i += batchSize) {
      const batch = attendees.slice(i, i + batchSize)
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
    return eventView(event, org!)
  }
}
