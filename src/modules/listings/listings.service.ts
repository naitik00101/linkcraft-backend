/**
 * Jobs, projects and collaborations share one collection and one set of rules.
 * Every write checks ownership; removed listings behave as if they do not exist.
 */

import { Injectable, NotFoundException } from "@nestjs/common"
import { InjectModel } from "@nestjs/mongoose"

import { Model, Types } from "mongoose"


import { locationFilter, mustBeObjectId, notExpired, pageWindow, paged, searchRegex } from "../../common/utils/query.util"

import { ApplicationDoc, Lean, ListingDoc, MODELS, OrgDoc } from "../domain/models"

import { listingView, loadOrgs } from "../domain/views"

import { mustBeAllowed, mustBeFree, mustExist } from "../../common/errors/rules"
import { jobRoleCategories, type CloseListingDto, type ListingBodyDto, type ListingQuery, type ListingView, type Paged, type UpdateListingDto } from "@linkcraft/contracts"


@Injectable()
export class ListingsService {
  constructor(
    @InjectModel(MODELS.listing) private readonly model: Model<ListingDoc>,
    @InjectModel(MODELS.org) private readonly orgs: Model<OrgDoc>,
    @InjectModel(MODELS.application) private readonly applications: Model<ApplicationDoc>
  ) {}

  async create(userId: string, dto: ListingBodyDto): Promise<ListingView> {
    const org = await this.orgs.findOne({ ownerId: userId, kind: "company" }).lean<Lean<OrgDoc>>()
    mustBeAllowed(org, "Create your company page before posting")
    const listing = await this.model.create({ ...dto, orgId: org._id, ownerId: userId })
    return listingView(listing.toObject() as Lean<ListingDoc>, org)
  }

  /** Loads a listing and proves the caller owns it (404 hides removed items, 403 for someone else's). */
  private async owned(userId: string, id: string): Promise<Lean<ListingDoc>> {
    mustBeObjectId(id, "Listing not found")
    const listing = await this.model.findById(id).lean<Lean<ListingDoc>>()
    if (!listing || listing.status === "removed") throw new NotFoundException("Listing not found")
    mustBeAllowed(String(listing.ownerId) === userId, "This is not your listing")
    return listing
  }

  async update(userId: string, id: string, dto: UpdateListingDto): Promise<ListingView> {
    await this.owned(userId, id)
    const updated = await this.model
      .findOneAndUpdate({ _id: id, status: { $ne: "removed" } }, { $set: dto }, { returnDocument: "after" })
      .lean<Lean<ListingDoc>>()
    mustExist(updated, "Listing not found")
    return this.withOrg(updated)
  }

  async close(userId: string, id: string, dto: CloseListingDto): Promise<ListingView> {
    const listing = await this.owned(userId, id)
    mustBeFree(listing.status !== "closed", "Already closed")
    const updated = await this.model
      .findOneAndUpdate({ _id: id, status: "open" }, { $set: { status: "closed", closeReason: dto.reason } }, { returnDocument: "after" })
      .lean<Lean<ListingDoc>>()
    mustBeFree(updated, "Already closed")
    return this.withOrg(updated)
  }

  async list(query: ListingQuery): Promise<Paged<ListingView>> {
    // Past the deadline nobody can apply, so the listing leaves the public list (its own page still opens).
    const filter: Record<string, unknown> = { status: "open", deadline: notExpired() }
    if (query.type) filter.type = { $in: query.type }
    if (query.mode) filter.mode = { $in: query.mode }
    if (query.level) filter.level = { $in: [...query.level, "any"] }
    if (query.category) filter.category = { $in: query.category }
    Object.assign(filter, locationFilter(query))
    if (query.orgId && Types.ObjectId.isValid(query.orgId)) filter.orgId = query.orgId
    const and: Record<string, unknown>[] = []
    if (query.q) {
      const rx = searchRegex(query.q)
      and.push({ $or: [{ title: rx }, { description: rx }, { category: rx }] })
    }
    if (query.roles) {
      and.push({ $or: [{ title: { $in: query.roles.map(searchRegex) } }, { category: { $in: jobRoleCategories(query.roles) } }] })
    }
    if (and.length) filter.$and = and
    const { skip, limit } = pageWindow(query.page)
    const [rows, total] = await Promise.all([
      this.model.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean<Lean<ListingDoc>[]>(),
      this.model.countDocuments(filter),
    ])
    const orgs = await loadOrgs(this.orgs, rows.map((l) => l.orgId))
    return paged(rows.map((l) => listingView(l, orgs.get(String(l.orgId))!)), query.page, total)
  }

  async detail(id: string): Promise<ListingView> {
    mustBeObjectId(id, "Listing not found")
    const listing = await this.model.findById(id).lean<Lean<ListingDoc>>()
    if (!listing || listing.status === "removed") throw new NotFoundException("Listing not found")
    return this.withOrg(listing)
  }

  /** Counts applicants for all listings with one aggregate query instead of one query per listing. */
  async mine(userId: string): Promise<ListingView[]> {
    const rows = await this.model
      .find({ ownerId: userId, status: { $ne: "removed" } })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean<Lean<ListingDoc>[]>()
    const [orgs, counts] = await Promise.all([
      loadOrgs(this.orgs, rows.map((l) => l.orgId)),
      this.applications.aggregate<{ _id: Types.ObjectId; n: number }>([
        { $match: { listingId: { $in: rows.map((l) => l._id) } } },
        { $group: { _id: "$listingId", n: { $sum: 1 } } },
      ]),
    ])
    const byListing = new Map(counts.map((c) => [String(c._id), c.n]))
    return rows.map((l) => listingView(l, orgs.get(String(l.orgId))!, byListing.get(String(l._id)) ?? 0))
  }

  private async withOrg(listing: Lean<ListingDoc>): Promise<ListingView> {
    const org = await this.orgs.findById(listing.orgId).lean<Lean<OrgDoc>>()
    return listingView(listing, org!)
  }
}
