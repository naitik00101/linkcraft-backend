/**
 * Company and organizer pages plus the Unverified -> Pending -> Verified trust flow (admin approves).
 */

import { Injectable } from "@nestjs/common"
import { InjectModel } from "@nestjs/mongoose"

import { Model } from "mongoose"

import type {
  EventView,
  ListingView,
  MessageResponse,
  OrgKind,
  OrgView,
  UpdateOrgDto,
  UpsertOrgDto,
  UserRole,
} from "@linkcraft/contracts"

import { makeSlug, notExpired } from "../../common/utils/query.util"
import {
  EventDoc,
  Lean,
  ListingDoc,
  MODELS,
  OrgDoc,
} from "../domain/models"

import { eventView, listingView, orgView } from "../domain/views"

import { mustBeAllowed, mustExist, mustBeValid, orConflict } from "../../common/errors/rules"


@Injectable()
export class OrgsService {
  constructor(
    @InjectModel(MODELS.org) private readonly model: Model<OrgDoc>,
    @InjectModel(MODELS.listing) private readonly listings: Model<ListingDoc>,
    @InjectModel(MODELS.event) private readonly events: Model<EventDoc>
  ) {}

  private requireRole(roles: UserRole[], kind: OrgKind): void {
    mustBeAllowed(roles.includes(kind), `Add the ${kind} role to your account first`)
  }

  async mine(userId: string, kind: OrgKind): Promise<OrgView | null> {
    const org = await this.model.findOne({ ownerId: userId, kind }).lean<Lean<OrgDoc>>()
    return org ? orgView(org) : null
  }

  async create(userId: string, roles: UserRole[], dto: UpsertOrgDto): Promise<OrgView> {
    this.requireRole(roles, dto.kind)
    const org = await orConflict(
      this.model.create({ ...dto, ownerId: userId, slug: makeSlug(dto.name) }),
      "You already have this page"
    )
    return orgView(org.toObject() as Lean<OrgDoc>)
  }

  async update(userId: string, dto: UpdateOrgDto): Promise<OrgView> {
    const { kind, ...changes } = dto
    const org = await this.model
      .findOneAndUpdate({ ownerId: userId, kind }, { $set: changes }, { new: true })
      .lean<Lean<OrgDoc>>()
    mustExist(org, "Create your page first")
    return orgView(org)
  }

  /** Needs an about text and a website so admins have something to check. */
  async requestVerification(userId: string, kind: OrgKind): Promise<MessageResponse> {
    const org = await this.model.findOne({ ownerId: userId, kind })
    mustExist(org, "Create your page first")
    mustBeValid(org.trust !== "verified", "Already verified")
    mustBeValid(org.about && org.website, "Add an about text and a website before requesting review")
    org.trust = "pending"
    await org.save()
    return { message: "Sent for review" }
  }

  async companyPage(slug: string): Promise<{ org: OrgView; listings: ListingView[] }> {
    const org = await this.findPublic(slug, "company")
    const rows = await this.listings
      .find({ orgId: org._id, status: "open", deadline: notExpired() })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean<Lean<ListingDoc>[]>()
    return { org: orgView(org), listings: rows.map((l) => listingView(l, org)) }
  }

  async organizerPage(slug: string): Promise<{ org: OrgView; events: EventView[] }> {
    const org = await this.findPublic(slug, "organizer")
    const rows = await this.events
      .find({ orgId: org._id, status: "published" })
      .sort({ startsAt: 1 })
      .limit(50)
      .lean<Lean<EventDoc>[]>()
    return { org: orgView(org), events: rows.map((e) => eventView(e, org)) }
  }

  private async findPublic(slug: string, kind: OrgKind): Promise<Lean<OrgDoc>> {
    const org = await this.model.findOne({ slug, kind }).lean<Lean<OrgDoc>>()
    mustExist(org, "Page not found")
    return org
  }
}
