/**
 * The core business rule: one status machine for applications, proposals and staff applications.
 * Rules enforced here, not in the UI: no duplicates, no self-apply, no closed or full targets,
 * only the owner moves forward, only the applicant withdraws, final states never change.
 *
 * Who calls this file: ApplicationsController, for these routes (all under /api, all need a signed-in user):
 *   POST  /listings/:id/applications                 → applyToListing
 *   POST  /events/:id/roles/:roleId/applications     → applyToStaffRole
 *   GET   /me/applications                           → mine      (what I sent)
 *   GET   /me/received-applications                  → received  (what I got as owner)
 *   GET   /listings/:id/applications                 → forListing
 *   GET   /events/:id/applications                   → forEvent
 *   PATCH /applications/:id/status                   → changeStatus (owner only)
 *   POST  /applications/:id/withdraw                 → withdraw     (applicant only)
 *
 * Data flow:
 *   HTTP request → ApplicationsController → ApplicationsService → MongoDB (applications, listings, events, orgs)
 *   → views.ts applicationView() → JSON response.
 *   Every state change also goes → NotificationsService → bell row (and sometimes an email) for the other person.
 *
 * Words used in this file:
 *   - "owner"     = the company or organizer user who posted the listing/event (stored as ownerId on each application).
 *   - "applicant" = the member or freelancer who applied (stored as applicantId).
 *   - "kind"      = "application" (job/collaboration), "proposal" (project listing) or "staff" (crew role on an event).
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
  ProfileDoc,
} from "../domain/models"

import { applicationView, loadPhones, loadPublicSlugs, sharesPhone } from "../domain/views"

import { UsersRepository } from "../users/users.repository"
import { ProfilesService } from "../profiles/profiles.service"

import { mustBeAllowed, mustBeFree, mustBeValid, mustExist, orConflict } from "../../common/errors/rules"
import type { ApplicationView, ApplicationsQuery, ApplyBodyDto, ChangeStatusDto, Paged } from "@linkcraft/contracts"


// Wording for the applicant's alert when the owner picks the final "hired" status.
// The database status is always "hired", but people expect different words per kind:
// a job is "hired", a project proposal is "accepted", an event crew member is "confirmed".
const FINAL_LABEL = { application: "hired", proposal: "accepted", staff: "confirmed" } as const
// How often one person may apply to the same target in total. Every round alerts the owner, so an endless
// apply/withdraw loop would be a way to flood someone's inbox.
const MAX_APPLY_ROUNDS = 3
// Wording for the non-final statuses, used in the alert text "Your application for X was <label>".
// "rejected" is softened to "not selected" on purpose, because the applicant reads this text.
const LABELS: Record<string, string> = {
  shortlisted: "shortlisted",
  in_conversation: "moved to conversation",
  rejected: "not selected",
}

/**
 * Owns every read and write of the applications collection.
 * All permission checks (owner vs applicant) live here, not in the controller, so no route can skip them.
 */
@Injectable()
export class ApplicationsService {
  // Nest injects the Mongo models registered once in DomainModule, the user lookup (for display names)
  // and the notification sender (for bell alerts and emails).
  constructor(
    @InjectModel(MODELS.application) private readonly model: Model<ApplicationDoc>,
    @InjectModel(MODELS.listing) private readonly listings: Model<ListingDoc>,
    @InjectModel(MODELS.event) private readonly events: Model<EventDoc>,
    @InjectModel(MODELS.org) private readonly orgs: Model<OrgDoc>,
    @InjectModel(MODELS.profile) private readonly profiles: Model<ProfileDoc>,
    private readonly users: UsersRepository,
    private readonly notifications: NotificationsService,
    private readonly profileService: ProfilesService
  ) {}

  private async hasPhone(userId: string): Promise<boolean> {
    return Boolean(await this.profiles.exists({ userId, phone: { $nin: ["", null] } }))
  }

  /** The first application asks for a phone so the team can reach the applicant; later ones reuse the saved one. */
  private async requirePhone(userId: string, phone: string | undefined): Promise<void> {
    if (phone) return this.profileService.savePhone(userId, phone)
    mustBeValid(await this.hasPhone(userId), "Add a phone number so the team can reach you about this application.")
  }

  /**
   * Applies to a job/project/collaboration. The unique index makes double-submit impossible even under a race.
   *
   * Who may call: any signed-in user, except the person who owns the listing.
   * Body: { note, links } (both optional, validated by ApplyBodySchema).
   * Returns: the new application as an ApplicationView, with status "applied".
   * Throws:
   *   - 404 if the id is not a valid ObjectId, or the listing is missing or was removed by an admin.
   *   - 403 if you try to apply to your own listing.
   *   - 409 if the listing is closed or past its deadline, or if you already applied before.
   */
  async applyToListing(userId: string, listingId: string, dto: ApplyBodyDto): Promise<ApplicationView> {
    // Reject a malformed id first, so a bad URL becomes a clean 404 instead of a Mongo CastError (500).
    mustBeObjectId(listingId, "Listing not found")
    // Load the listing as a plain object (lean): we only read it here, we never save it back.
    const listing = await this.listings.findById(listingId).lean<Lean<ListingDoc>>()
    // A removed listing (admin takedown) must look exactly like a missing one, so nobody learns it existed.
    if (!listing || listing.status === "removed") throw new NotFoundException("Listing not found")
    // You cannot apply to your own posting: it would fake applicant numbers and make no sense in your own inbox.
    mustBeAllowed(String(listing.ownerId) !== userId, "You cannot apply to your own listing")
    // Only an "open" listing whose deadline has not passed accepts applications. No deadline means it never expires.
    mustBeFree(listing.status === "open" && !(listing.deadline && listing.deadline < new Date()), "This listing is closed")
    await this.requirePhone(userId, dto.phone)
    // The org (for its name) and the user (for their name) do not depend on each other,
    // so both lookups run in parallel and we wait for one round trip instead of two.
    const [org, user] = await Promise.all([
      this.orgs.findById(listing.orgId).lean<Lean<OrgDoc>>(),
      this.users.findById(userId),
    ])
    // Names and the title are copied onto the application row (denormalised), so inbox lists and chats
    // can show them later without joining users, orgs and listings on every read.
    // A "project" listing receives proposals; jobs and collaborations receive normal applications.
    // user! is safe: the login guard already loaded this user from the database for this request.
    // org?.name ?? "" keeps the insert valid even in the rare case the org was deleted.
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
    // Tell the listing owner a new applicant arrived (bell only, no email, to avoid one email per applicant).
    // notify() catches its own errors, so a failed alert can never undo the application that was just saved.
    // console.debug("[applications] notify owner about new application", String(listing.ownerId), String(doc._id))
    const path = "/dashboard/company/applications"
    const notePreview = this.previewNote(dto.note)
    await this.notifications.notify(
      String(listing.ownerId),
      `${user!.name} applied to ${listing.title}`,
      path,
      true,
      (owner) =>
        this.notifications.mail.sendApplicationReceivedEmail(
          owner.email,
          owner.name,
          user!.name,
          listing.title,
          path,
          undefined,
          notePreview
        ),
      { topic: "applications" }
    )
    // Map the database row to the public view so internal fields (like ownerId) never reach the browser.
    return (await this.views([doc], userId))[0]
  }

  /**
   * Applies to a staff role inside an event.
   *
   * Who may call: any signed-in user, except the organizer who owns the event.
   * Body: { note, links } (same shape as a listing application).
   * Returns: the new staff application as an ApplicationView, with status "applied".
   * Throws:
   *   - 404 if either id is malformed, the event is missing or not published, or the role does not exist on it.
   *   - 403 if you try to apply to your own event.
   *   - 409 if the event already started, the role has no free slots, the role deadline passed,
   *     or you already applied to this same role.
   * Note: applying does NOT take a slot. A slot is only taken when the organizer confirms you (see changeStatus).
   */
  async applyToStaffRole(
    userId: string,
    eventId: string,
    roleId: string,
    dto: ApplyBodyDto
  ): Promise<ApplicationView> {
    // Both ids come from the URL. A malformed one would make Mongo throw a CastError (500), so answer 404 instead.
    if (!Types.ObjectId.isValid(eventId) || !Types.ObjectId.isValid(roleId)) {
      throw new NotFoundException("Role not found")
    }
    // Read-only lookup of the event, including its embedded staffRoles array.
    const event = await this.events.findById(eventId).lean<Lean<EventDoc>>()
    // Drafts and cancelled events are invisible to the public, so they answer 404 just like a missing event.
    if (!event || event.status !== "published") throw new NotFoundException("Event not found")
    // Staff are needed before the event, so a started event is closed for applications.
    mustBeFree(event.startsAt >= new Date(), "This event has already started")
    // Roles live inside the event document, so we search the array in memory (no extra query needed).
    const role = event.staffRoles.find((r) => String(r._id) === roleId)
    // The organizer may have deleted this role after the page was loaded.
    mustExist(role, "Role not found")
    // Organizers cannot staff their own event through the application flow.
    mustBeAllowed(String(event.ownerId) !== userId, "You cannot apply to your own event")
    // Early, friendly check that slots are left. It is only a hint here: the real, race-safe slot claim
    // happens atomically in changeStatus when the organizer confirms someone.
    mustBeFree(!(role.filled >= role.slots), "This role is full")
    // Each role can have its own application deadline; no deadline means it stays open until the event starts.
    mustBeFree(!(role.deadline && role.deadline < new Date()), "Applications for this role are closed")
    await this.requirePhone(userId, dto.phone)
    // Org name and user name are independent lookups, so they run in parallel (one round trip, not two).
    const [org, user] = await Promise.all([
      this.orgs.findById(event.orgId).lean<Lean<OrgDoc>>(),
      this.users.findById(userId),
    ])
    // Same denormalised copy as listings, plus roleId and roleName so the inbox can show "Stage crew · Event X".
    // The unique index (applicantId, eventId, roleId) allows one application per role, but several roles per event.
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
    // Tell the organizer someone applied for the role (bell only). notify() never throws.
    // console.debug("[applications] notify organizer about staff application", String(event.ownerId), role.role)
    const path = "/dashboard/organizer/staff"
    const notePreview = this.previewNote(dto.note)
    await this.notifications.notify(
      String(event.ownerId),
      `${user!.name} applied for ${role.role} at ${event.title}`,
      path,
      true,
      (owner) =>
        this.notifications.mail.sendApplicationReceivedEmail(
          owner.email,
          owner.name,
          user!.name,
          event.title,
          path,
          role.role,
          notePreview
        ),
      { topic: "applications" }
    )
    // Only the public view leaves the server; ownerId and other internal fields stay hidden.
    return (await this.views([doc], userId))[0]
  }

  /**
   * Creates the row with its first history entry, or reopens the caller's own withdrawn row.
   *
   * Who may call: only applyToListing and applyToStaffRole (private helper).
   * Returns: the saved application as a plain object (same shape a lean() query returns).
   * Throws: 409 "You have already applied" when a unique index already holds an active row for this person,
   * either (applicantId, listingId) for listings or (applicantId, eventId, roleId) for staff roles.
   */
  private async insert(input: Record<string, unknown>): Promise<Lean<ApplicationDoc>> {
    // Every application starts at "applied". The history array records each status with a time,
    // which the frontend shows as a timeline ("Applied 2 Jan → Shortlisted 4 Jan → ...").
    const reopened = await this.reopenWithdrawn(input)
    if (reopened) return reopened
    // orConflict catches Mongo's duplicate-key error (11000). The uniqueness check runs inside MongoDB,
    // so even two clicks in the same millisecond produce only one row; the loser gets a friendly 409.
    // console.debug("[applications] insert", input.applicantId, input.listingId ?? input.eventId)
    const doc = await orConflict(
      this.model.create({
        ...input,
        status: "applied",
        history: [{ status: "applied", at: new Date() }],
      }),
      "You have already applied"
    )
    // create() returns a full Mongoose document; toObject() turns it into the plain shape applicationView expects.
    return doc.toObject() as Lean<ApplicationDoc>
  }

  /**
   * Applying again after withdrawing. The unique index allows one row per person and target, so the old row goes
   * back to "applied" with the new note; its history keeps every earlier step.
   * Returns null when there is nothing to reopen, and insert() then takes the normal path.
   */
  private async reopenWithdrawn(input: Record<string, unknown>): Promise<Lean<ApplicationDoc> | null> {
    const target = input.listingId
      ? { listingId: input.listingId }
      : { eventId: input.eventId, roleId: input.roleId }
    const withdrawn: Record<string, unknown> = { applicantId: input.applicantId, ...target, status: "withdrawn" }
    const previous = await this.model.findOne(withdrawn).lean<Lean<ApplicationDoc>>()
    if (!previous) return null
    const rounds = previous.history.filter((h) => h.status === "applied").length
    mustBeFree(rounds < MAX_APPLY_ROUNDS, "You have withdrawn from this too many times to apply again")
    // status stays in the filter, so a double click reopens the row once and the second click gets the 409.
    return this.model
      .findOneAndUpdate(
        withdrawn,
        { $set: { ...input, status: "applied" }, $push: { history: { status: "applied", at: new Date() } } },
        { returnDocument: "after" }
      )
      .lean<Lean<ApplicationDoc>>()
  }

  /**
   * Lists applications the signed-in user has SENT ("My applications" for members and freelancers).
   * Who may call: any signed-in user. The filter applicantId = userId means you can only ever see your own.
   * Returns: one page (20 rows) of ApplicationView, newest first, optionally filtered by kind and status.
   * Throws: 404 only if the user id is somehow malformed (see page()).
   */
  async mine(userId: string, query: ApplicationsQuery): Promise<Paged<ApplicationView>> {
    return this.page({ applicantId: userId }, query)
  }

  /**
   * Lists applications the signed-in user has RECEIVED as the owner of listings or events (company/organizer inbox).
   * Who may call: any signed-in user. The filter ownerId = userId scopes rows to things you posted.
   * Returns: one page of ApplicationView, newest first, optionally filtered by kind and status.
   */
  async received(userId: string, query: ApplicationsQuery): Promise<Paged<ApplicationView>> {
    return this.page({ ownerId: userId }, query)
  }

  /**
   * Lists the applications of one listing.
   * Who may call: the listing owner. ownerId = userId inside the filter is the permission check:
   * asking for someone else's listing returns an empty page instead of a 403, so it reveals nothing.
   * Returns: one page of ApplicationView for that listing.
   * Throws: 404 if listingId is not a valid ObjectId.
   */
  async forListing(userId: string, listingId: string, query: ApplicationsQuery) {
    return this.page({ ownerId: userId, listingId }, query)
  }

  /**
   * Lists the staff applications of one event.
   * Who may call: the event organizer. Same idea as forListing: ownerId in the filter hides other people's data.
   * Returns: one page of ApplicationView for that event (all roles together).
   * Throws: 404 if eventId is not a valid ObjectId.
   */
  async forEvent(userId: string, eventId: string, query: ApplicationsQuery) {
    return this.page({ ownerId: userId, eventId }, query)
  }

  /**
   * Shared paging helper used by the four list methods above.
   *
   * base  = the fixed filter that scopes rows to the caller (applicantId or ownerId, maybe plus listingId/eventId).
   * query = optional kind/status filters and the 1-based page number from the URL.
   * Returns: Paged<ApplicationView> = { items, page, pageSize, total } so the frontend can draw a pager.
   * Throws: 404 if any id in base is not a valid ObjectId.
   */
  private async page(base: Record<string, unknown>, query: ApplicationsQuery): Promise<Paged<ApplicationView>> {
    // Every string in base is an id from the URL or the session. A malformed one would make Mongo
    // throw a CastError (500), so it is turned into a plain 404 before any query runs.
    for (const value of Object.values(base)) {
      if (typeof value === "string" && !Types.ObjectId.isValid(value)) throw new NotFoundException("Not found")
    }
    // Copy base so the caller's object is not changed, then add each optional filter only if the client sent it.
    const filter: Record<string, unknown> = { ...base }
    if (query.kind) filter.kind = query.kind === "listing" ? { $ne: "staff" } : query.kind
    if (query.status) filter.status = query.status
    // Turn the page number into skip/limit (PAGE_SIZE = 20 rows per page).
    const { skip, limit } = pageWindow(query.page)
    // The page of rows and the total count use the same filter but do not depend on each other,
    // so they run in parallel. The (applicantId, createdAt) and (ownerId, createdAt) indexes keep both fast.
    const [rows, total] = await Promise.all([
      this.model.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean<Lean<ApplicationDoc>[]>(),
      this.model.countDocuments(filter),
    ])
    // Map each row to the public view, then wrap it in the standard paging envelope.
    return paged(await this.views(rows, String(base.applicantId ?? base.ownerId)), query.page, total)
  }

  /**
   * Owner moves an application forward. The write is conditional on the status we read, so two owners clicking at once cannot both win.
   *
   * Who may call: only the owner of the listing/event the application belongs to.
   * Body: { status } where status is one of shortlisted, in_conversation, hired, rejected.
   * Allowed moves come from STATUS_TRANSITIONS, e.g. applied → shortlisted → in_conversation → hired/rejected.
   * hired, rejected and withdrawn are final: nothing can move out of them.
   * Returns: the updated ApplicationView.
   * Throws:
   *   - 404 if the application id is malformed or missing, or (staff only) the role was deleted from the event.
   *   - 403 if you are not the owner.
   *   - 409 if the move is not allowed from the current status, the staff role is already full,
   *     or someone else changed the status between our read and our write.
   */
  async changeStatus(userId: string, id: string, dto: ChangeStatusDto): Promise<ApplicationView> {
    // Load the application (404 if missing). Its current status is remembered and used as a condition in the write below.
    const application = await this.find(id)
    // Only the person who posted the listing/event decides; an applicant can never move their own application forward.
    mustBeAllowed(String(application.ownerId) === userId, "Only the owner can change status")
    // Check the status machine, e.g. a rejected application can never become hired later, so decisions stay final.
    mustBeFree(
      STATUS_TRANSITIONS[application.status].includes(dto.status),
      `Cannot move from ${application.status} to ${dto.status}`
    )

    // Staff roles have limited slots, so confirming one claims a slot before the status is written.
    const claimsSlot = dto.status === "hired" && application.kind === "staff"
    if (claimsSlot) {
      mustBeValid(
        await this.hasPhone(userId),
        "Add your phone in Settings → Profile first, so confirmed crew can reach you on event day."
      )
    }
    // Staff "hired" takes one slot atomically; if the status write below loses a race the slot is given back.
    // this.logger.debug(`claim slot app=${application._id} status=${dto.status}`)
    if (claimsSlot) {
      // Read the event only to learn this role's slot limit (role.slots).
      const event = await this.events.findById(application.eventId).lean<Lean<EventDoc>>()
      // Find the role inside the event's embedded array. event?. covers an event that was deleted meanwhile.
      const role = event?.staffRoles.find((r) => String(r._id) === String(application.roleId))
      // The organizer may have removed the role after this person applied; then there is nothing to confirm.
      mustExist(role, "Role not found")
      // Atomic claim. The filter only matches if THIS role still has filled < slots, and the $inc runs
      // in the same single-document operation, so there is no gap between "check" and "add one".
      // If two owners confirm the last free slot at the same moment, only one update matches; the other gets modifiedCount 0.
      // "staffRoles.$" means "the array element that $elemMatch matched", so only this role's counter moves.
      const claimed = await this.events.updateOne(
        { _id: application.eventId, staffRoles: { $elemMatch: { _id: role._id, filled: { $lt: role.slots } } } },
        { $inc: { "staffRoles.$.filled": 1 } }
      )
      // modifiedCount 0 means the role filled up in the meantime (or the event vanished): answer 409.
      // console.debug("[applications] slot claim result", String(application._id), claimed.modifiedCount)
      mustBeFree(claimed.modifiedCount, "This role is full")
    }

    // Conditional write (optimistic locking without a version field):
    //   - status: application.status → only matches if nobody changed the status since we read it above.
    //     If another request won, nothing matches and `updated` is null.
    //   - ownerId: userId → ownership is checked again inside the same atomic operation.
    // $set and $push happen in ONE write, so the status and its history timeline can never disagree.
    // { returnDocument: "after" } returns the document after the change, which is what we send back.
    // console.debug("[applications] conditional status write", id, application.status, "→", dto.status)
    const updated = await this.model
      .findOneAndUpdate(
        { _id: id, ownerId: userId, status: application.status },
        { $set: { status: dto.status }, $push: { history: { status: dto.status, at: new Date() } } },
        { returnDocument: "after" }
      )
      .lean<Lean<ApplicationDoc>>()
    if (!updated) {
      // Lost a race with another change: give the slot back so the role is not shown as fuller than it is.
      // this.logger.debug(`status race lost for app=${application._id}, releasing slot`)
      if (claimsSlot) await this.releaseSlot(application)
      throw new ConflictException("The status changed, refresh and try again")
    }

    // Pick the human wording for the alert: "hired" depends on kind (hired/accepted/confirmed), the rest come from LABELS.
    const label = dto.status === "hired" ? FINAL_LABEL[application.kind] : LABELS[dto.status]
    const workspace = await this.notifications.applicantWorkspace(String(application.applicantId), application.kind)
    const page = application.kind === "staff" ? "crew" : workspace === "freelancer" && application.kind === "proposal" ? "proposals" : "applications"
    const path = `/dashboard/${workspace}/${page}`
    const title = application.roleName ? `${application.roleName} · ${application.title}` : application.title
    // Tell the applicant. The last argument `true` also sends an email, because a decision on your
    // application matters enough to reach you outside the app. Staff applications name the role; others use the title.
    // console.debug("[applications] notify applicant of status", String(application.applicantId), dto.status)
    await this.notifications.notify(
      String(application.applicantId),
      `Your application for ${application.roleName || application.title} was ${label}`,
      path,
      true,
      (applicant) =>
        this.notifications.mail.sendApplicationStatusEmail(
          applicant.email,
          applicant.name || application.applicantName,
          title,
          application.orgName,
          label,
          path
        ),
      { topic: "applications" }
    )
    // Send back the fresh row from the conditional write, mapped to the public view.
    return (await this.views([updated], userId))[0]
  }

  /**
   * Undoes a staff slot claim when the status write lost a race.
   *
   * Who may call: only changeStatus (private helper).
   * Returns: the Mongo update result (the caller does not need it).
   * Does not throw if the event or role is gone; the update then simply matches nothing.
   */
  private releaseSlot(application: Lean<ApplicationDoc>) {
    // "staffRoles._id" finds the role inside the event's array, "$" points at that element,
    // and $inc -1 gives back the slot that changeStatus just took, in one atomic write.
    // console.debug("[applications] releasing staff slot", String(application.eventId), String(application.roleId))
    return this.events.updateOne(
      { _id: application.eventId, "staffRoles._id": application.roleId },
      { $inc: { "staffRoles.$.filled": -1 } }
    )
  }

  /**
   * Applicant withdraws before a final decision.
   *
   * Who may call: only the applicant who created the application.
   * Allowed only while the status is in WITHDRAWABLE_STATUSES (applied, shortlisted, in_conversation).
   * Returns: the updated ApplicationView with status "withdrawn".
   * Throws:
   *   - 404 if the id is malformed or the application does not exist.
   *   - 403 if it is not your application.
   *   - 409 if it is already final (hired, rejected, withdrawn) or the status changed while you were clicking.
   * Note: a hired staff member cannot withdraw (hired is final), so there is never a slot to give back here.
   */
  async withdraw(userId: string, id: string): Promise<ApplicationView> {
    // Load the application (404 if missing) and remember its current status for the conditional write.
    const application = await this.find(id)
    // Only the applicant can pull out; the owner rejects instead of withdrawing.
    mustBeAllowed(String(application.applicantId) === userId, "Not your application")
    // After a final decision there is nothing left to withdraw from.
    mustBeFree(WITHDRAWABLE_STATUSES.includes(application.status), "This application can no longer be withdrawn")
    // Same race-safe pattern as changeStatus: the filter repeats the status we read, so if the owner
    // hired or rejected you a moment earlier, this write matches nothing and returns null.
    // applicantId in the filter re-checks ownership inside the atomic write.
    // console.debug("[applications] conditional withdraw", id, application.status)
    const updated = await this.model
      .findOneAndUpdate(
        { _id: id, applicantId: userId, status: application.status },
        { $set: { status: "withdrawn" }, $push: { history: { status: "withdrawn", at: new Date() } } },
        { returnDocument: "after" }
      )
      .lean<Lean<ApplicationDoc>>()
    // null means we lost the race: answer 409 so the frontend reloads and shows the real status.
    mustBeFree(updated, "The status changed, refresh and try again")
    // Tell the owner, so they stop spending time on this candidate. Bell only, no email.
    // console.debug("[applications] notify owner of withdrawal", String(application.ownerId))
    await this.notifications.notify(
      String(application.ownerId),
      `${application.applicantName} withdrew from ${application.roleName || application.title}`,
      // Staff withdrawals go to the organizer event inbox; listing applications and proposals go to the company inbox.
      application.kind === "staff" ? "/dashboard/organizer/applications" : "/dashboard/company/applications"
    )
    return (await this.views([updated], userId))[0]
  }

  /**
   * Loads one application by id, for changeStatus and withdraw.
   *
   * Returns: the application as a plain object.
   * Throws: 404 if the id is malformed or no application has it.
   * Permission checks are left to the caller, because the owner rule and the applicant rule are different.
   */
  private async views(rows: Lean<ApplicationDoc>[], viewerId: string): Promise<ApplicationView[]> {
    const peer = (a: Lean<ApplicationDoc>) => String(String(a.ownerId) === viewerId ? a.applicantId : a.ownerId)
    const [slugs, phones] = await Promise.all([
      loadPublicSlugs(this.profiles, rows.map((a) => a.applicantId)),
      loadPhones(this.profiles, rows.filter((a) => sharesPhone(a, viewerId)).map(peer)),
    ])
    return rows.map((a) => applicationView(a, slugs, sharesPhone(a, viewerId) ? (phones.get(peer(a)) ?? "") : ""))
  }

  private previewNote(note?: string): string | undefined {
    if (!note) return undefined
    const normalized = note.trim().replace(/\s+/g, " ")
    if (!normalized) return undefined
    return normalized.length <= 240 ? normalized : `${normalized.slice(0, 237).trimEnd()}...`
  }

  private async find(id: string): Promise<Lean<ApplicationDoc>> {
    // Bad ids become 404 here instead of a Mongo CastError (500).
    mustBeObjectId(id, "Application not found")
    const application = await this.model.findById(id).lean<Lean<ApplicationDoc>>()
    // mustExist also narrows the type, so TypeScript knows `application` is not null below.
    mustExist(application, "Application not found")
    return application
  }
}
