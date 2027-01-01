/**
 * Company and organizer pages plus the Unverified -> Pending -> Verified trust flow (admin approves).
 */

import { Injectable } from "@nestjs/common"
import { InjectModel } from "@nestjs/mongoose"

import { Model } from "mongoose"

import type {
  CompanyEventsOrgDto,
  EventView,
  ListingView,
  MessageResponse,
  OrgKind,
  OrgView,
  UpdateOrgDto,
  UpsertOrgDto,
  UserRole,
  VerificationBodyDto,
} from "@linkcraft/contracts"

import { isDuplicateKeyError, makeSlug, notExpired } from "../../common/utils/query.util"
import {
  EventDoc,
  Lean,
  ListingDoc,
  MODELS,
  OrgDoc,
} from "../domain/models"

import { eventView, listingView, loadParents, orgView } from "../domain/views"

import { UsersRepository } from "../users/users.repository"

import { mustBeAllowed, mustBeFree, mustExist, mustBeValid, orConflict } from "../../common/errors/rules"


@Injectable()
export class OrgsService {
  constructor(
    @InjectModel(MODELS.org) private readonly model: Model<OrgDoc>,
    @InjectModel(MODELS.listing) private readonly listings: Model<ListingDoc>,
    @InjectModel(MODELS.event) private readonly events: Model<EventDoc>,
    private readonly users: UsersRepository
  ) {}

  private requireRole(roles: UserRole[], kind: OrgKind): void {
    mustBeAllowed(roles.includes(kind), `Add the ${kind} role to your account first`)
  }

  private async view(org: Lean<OrgDoc>): Promise<OrgView> {
    return orgView(org, await loadParents(this.model, [org]))
  }

  async mine(userId: string, kind: OrgKind): Promise<OrgView | null> {
    const org = await this.model.findOne({ ownerId: userId, kind }).lean<Lean<OrgDoc>>()
    return org ? this.view(org) : null
  }

  async create(userId: string, roles: UserRole[], dto: UpsertOrgDto): Promise<OrgView> {
    this.requireRole(roles, dto.kind)
    const org = await orConflict(
      this.model.create({ ...dto, ownerId: userId, slug: makeSlug(dto.name) }),
      "You already have this page"
    )
    return this.view(org.toObject() as Lean<OrgDoc>)
  }

  async update(userId: string, dto: UpdateOrgDto): Promise<OrgView> {
    const { kind, ...changes } = dto
    const current = await this.model.findOne({ ownerId: userId, kind }).lean<Lean<OrgDoc>>()
    mustExist(current, "Create your page first")
    // A verified badge vouches for a specific name and website; changing either needs a new review.
    const identityChanged =
      (changes.name !== undefined && changes.name !== current.name) ||
      (changes.website !== undefined && changes.website !== current.website)
    const set = identityChanged && current.trust === "verified" ? { ...changes, trust: "unverified" } : changes
    const org = await this.model
      .findOneAndUpdate({ _id: current._id, name: current.name, website: current.website }, { $set: set }, { returnDocument: "after" })
      .lean<Lean<OrgDoc>>()
    mustBeFree(org, "Your page changed, refresh and try again")
    return this.view(org)
  }

  async createCompanyEvents(userId: string, dto: CompanyEventsOrgDto): Promise<OrgView> {
    const company = await this.model.findOne({ ownerId: userId, kind: "company" }).lean<Lean<OrgDoc>>()
    mustBeValid(company, "Create your company page first.")
    const filter = { ownerId: userId, kind: "organizer" as const, parentOrgId: { $in: [null, company._id] } }
    const update = { $set: { ...dto, parentOrgId: company._id }, $setOnInsert: { slug: makeSlug(dto.name) } }
    await this.users.addRole(userId, "organizer")
    let org: Lean<OrgDoc> | null
    try {
      org = await this.model.findOneAndUpdate(filter, update, { returnDocument: "after", upsert: true }).lean<Lean<OrgDoc>>()
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error
      org = await this.model.findOneAndUpdate(filter, update, { returnDocument: "after" }).lean<Lean<OrgDoc>>()
    }
    mustBeFree(org, "Your events page is linked to another company.")
    return orgView(org, new Map([[String(company._id), company]]))
  }

  /** Needs an about text, a website and the legal details admins check; the legal details are never public. */
  async requestVerification(userId: string, kind: OrgKind, dto: VerificationBodyDto): Promise<MessageResponse> {
    const org = await this.model.findOne({ ownerId: userId, kind }).lean<Lean<OrgDoc>>()
    mustExist(org, "Create your page first")
    mustBeValid(org.trust !== "verified", "Already verified")
    mustBeValid(org.about && org.website, "Add an about text and a website before requesting review")
    const sent = await this.model.updateOne(
      { _id: org._id, trust: { $ne: "verified" } },
      { $set: { trust: "pending", verification: { ...dto, submittedAt: new Date() } } }
    )
    mustBeValid(sent.matchedCount, "Already verified")
    return { message: "Sent for review" }
  }

  async companyPage(slug: string): Promise<{ org: OrgView; listings: ListingView[]; eventsOrg: OrgView | null }> {
    const org = await this.findPublic(slug, "company")
    const [rows, eventsOrg, parents] = await Promise.all([
      this.listings
        .find({ orgId: org._id, status: "open", deadline: notExpired() })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean<Lean<ListingDoc>[]>(),
      this.model.findOne({ kind: "organizer", parentOrgId: org._id }).lean<Lean<OrgDoc>>(),
      loadParents(this.model, [org]),
    ])
    return {
      org: orgView(org, parents),
      listings: rows.map((l) => listingView(l, org)),
      eventsOrg: eventsOrg && orgView(eventsOrg, new Map([[String(org._id), org]])),
    }
  }

  async organizerPage(slug: string): Promise<{ org: OrgView; events: EventView[] }> {
    const org = await this.findPublic(slug, "organizer")
    const [rows, parents] = await Promise.all([
      this.events.find({ orgId: org._id, status: "published" }).sort({ startsAt: 1 }).limit(50).lean<Lean<EventDoc>[]>(),
      loadParents(this.model, [org]),
    ])
    return { org: orgView(org, parents), events: rows.map((e) => eventView(e, org, parents)) }
  }

  private async findPublic(slug: string, kind: OrgKind): Promise<Lean<OrgDoc>> {
    const org = await this.model.findOne({ slug, kind }).lean<Lean<OrgDoc>>()
    mustExist(org, "Page not found")
    return org
  }
}
