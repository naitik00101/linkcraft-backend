import { Injectable } from "@nestjs/common"
import { InjectModel } from "@nestjs/mongoose"

import { Model } from "mongoose"

import type { InviteBodyDto, InviteView, MessageResponse } from "@linkcraft/contracts"

import { mustBeAllowed, mustBeValid, mustExist, orConflict } from "../../common/errors/rules"
import { InviteDoc, Lean, ListingDoc, MODELS, OrgDoc, ProfileDoc } from "../domain/models"
import { NotificationsService } from "../domain/notifications.service"
import { loadOrgs, orgRef } from "../domain/views"


@Injectable()
export class InvitesService {
  constructor(
    @InjectModel(MODELS.invite) private readonly model: Model<InviteDoc>,
    @InjectModel(MODELS.listing) private readonly listings: Model<ListingDoc>,
    @InjectModel(MODELS.org) private readonly orgs: Model<OrgDoc>,
    @InjectModel(MODELS.profile) private readonly profiles: Model<ProfileDoc>,
    private readonly notifications: NotificationsService
  ) {}

  async send(userId: string, dto: InviteBodyDto): Promise<InviteView> {
    const found = await this.listings.findById(dto.listingId).lean<Lean<ListingDoc>>()
    const listing = found?.status === "removed" ? null : found
    mustExist(listing, "Listing not found")
    mustBeAllowed(String(listing.ownerId) === userId, "This is not your listing")
    mustBeValid(
      listing.status === "open" && !(listing.deadline && listing.deadline < new Date()),
      "This listing is closed."
    )
    const [org, profile] = await Promise.all([
      this.orgs.findById(listing.orgId).lean<Lean<OrgDoc>>(),
      this.profiles
        .findOne({ slug: dto.freelancerSlug, isPublic: true, isFreelancer: true })
        .lean<Lean<ProfileDoc>>(),
    ])
    mustExist(org, "Listing not found")
    mustExist(profile, "Freelancer not found")
    mustBeValid(String(profile.userId) !== userId, "You cannot invite yourself.")
    const invite = await orConflict(
      this.model.create({
        listingId: listing._id,
        orgId: listing.orgId,
        senderId: userId,
        freelancerId: profile.userId,
        profileId: profile._id,
        note: dto.note,
      }),
      "Already invited."
    )
    const path = `/opportunities/${listing._id}`
    await this.notifications.notify(
      String(profile.userId),
      `${org.name} invited you to apply: ${listing.title}`,
      path,
      true,
      (freelancer) =>
        this.notifications.mail.sendProjectInviteEmail(
          freelancer.email,
          freelancer.name,
          org.name,
          listing.title,
          dto.note,
          path
        ),
      { topic: "invites" }
    )
    return this.view(invite.toObject() as Lean<InviteDoc>, listing, org, profile)
  }

  sent(userId: string): Promise<InviteView[]> {
    return this.list({ senderId: userId })
  }

  received(userId: string): Promise<InviteView[]> {
    return this.list({ freelancerId: userId })
  }

  async markSeen(userId: string): Promise<MessageResponse> {
    await this.model.updateMany({ freelancerId: userId, seenAt: { $exists: false } }, { $set: { seenAt: new Date() } })
    return { message: "Invites marked as seen" }
  }

  private async list(filter: { senderId: string } | { freelancerId: string }): Promise<InviteView[]> {
    const rows = await this.model.find(filter).sort({ createdAt: -1 }).limit(100).lean<Lean<InviteDoc>[]>()
    const [listings, orgs, profiles] = await Promise.all([
      this.listings
        .find({ _id: { $in: rows.map((i) => i.listingId) }, status: { $ne: "removed" } })
        .lean<Lean<ListingDoc>[]>(),
      loadOrgs(this.orgs, rows.map((i) => i.orgId)),
      this.profiles.find({ _id: { $in: rows.map((i) => i.profileId) } }).lean<Lean<ProfileDoc>[]>(),
    ])
    const listingById = new Map(listings.map((l) => [String(l._id), l]))
    const profileById = new Map(profiles.map((p) => [String(p._id), p]))
    return rows.flatMap((i) => {
      const listing = listingById.get(String(i.listingId))
      const org = orgs.get(String(i.orgId))
      const profile = profileById.get(String(i.profileId))
      return listing && org && profile ? [this.view(i, listing, org, profile)] : []
    })
  }

  private view(i: Lean<InviteDoc>, l: Lean<ListingDoc>, org: Lean<OrgDoc>, p: Lean<ProfileDoc>): InviteView {
    return {
      id: String(i._id),
      note: i.note,
      createdAt: i.createdAt.toISOString(),
      seen: Boolean(i.seenAt),
      listing: { id: String(l._id), title: l.title, type: l.type, status: l.status },
      org: orgRef(org),
      freelancer: { slug: p.slug, name: p.name, headline: p.headline },
    }
  }
}
