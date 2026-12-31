/**
 * Member and freelancer profiles. A profile is created lazily on first read so sign-up stays simple.
 */

import { Injectable } from "@nestjs/common"
import { InjectModel } from "@nestjs/mongoose"

import { Model } from "mongoose"


import { locationFilter, makeSlug, pageWindow, paged, searchRegex } from "../../common/utils/query.util"

import { Lean, MODELS, ProfileDoc } from "../domain/models"

import { myProfileView, profileView } from "../domain/views"

import { UsersRepository } from "../users/users.repository"

import { mustExist } from "../../common/errors/rules"
import type { FreelancerQuery, MessageResponse, MyProfileView, Paged, ProfileView, UpdateProfileDto, UserRole } from "@linkcraft/contracts"


@Injectable()
export class ProfilesService {
  constructor(
    @InjectModel(MODELS.profile) private readonly model: Model<ProfileDoc>,
    private readonly users: UsersRepository
  ) {}

  /** Upsert with $setOnInsert is race-safe when two requests arrive together. */
  private async ensure(userId: string): Promise<Lean<ProfileDoc>> {
    const existing = await this.model.findOne({ userId }).lean<Lean<ProfileDoc>>()
    if (existing) return existing
    const user = await this.users.findById(userId)
    mustExist(user, "Account not found")
    // Normalize missing or empty name/roles on legacy or partial user records so profile creation and slugging never fail.
    const safeName = user.name?.trim() || user.email?.split("@")[0] || "Member"
    const roles: UserRole[] = user.roles?.length ? user.roles : ["member"]
    await this.model.updateOne(
      { userId },
      {
        $setOnInsert: {
          userId,
          name: safeName,
          slug: makeSlug(safeName),
          isFreelancer: roles.includes("freelancer"),
        },
      },
      { upsert: true }
    )
    return (await this.model.findOne({ userId }).lean<Lean<ProfileDoc>>())!
  }

  async mine(userId: string): Promise<MyProfileView> {
    return myProfileView(await this.ensure(userId))
  }

  async update(userId: string, dto: UpdateProfileDto): Promise<MyProfileView> {
    await this.ensure(userId)
    const updated = await this.model
      .findOneAndUpdate({ userId }, { $set: dto }, { new: true })
      .lean<Lean<ProfileDoc>>()
    return myProfileView(updated!)
  }

  async addRole(userId: string, role: UserRole): Promise<MessageResponse> {
    await this.users.addRole(userId, role)
    if (role === "freelancer") {
      await this.ensure(userId)
      await this.model.updateOne({ userId }, { $set: { isFreelancer: true } })
    }
    return { message: "Role added" }
  }

  /** Public list. Only freelancers who opted in and filled a headline appear; no contact details are returned. */
  async listFreelancers(query: FreelancerQuery): Promise<Paged<ProfileView>> {
    const filter: Record<string, unknown> = {
      isPublic: true,
      isFreelancer: true,
      headline: { $ne: "" },
    }
    if (query.category) filter.category = { $in: query.category }
    if (query.availability) filter.availability = { $in: query.availability }
    Object.assign(filter, locationFilter(query))
    if (query.q) {
      const rx = searchRegex(query.q)
      filter.$or = [{ name: rx }, { headline: rx }, { skills: rx }, { category: rx }]
    }
    const { skip, limit } = pageWindow(query.page)
    const [items, total] = await Promise.all([
      this.model.find(filter).sort({ updatedAt: -1 }).skip(skip).limit(limit).lean<Lean<ProfileDoc>[]>(),
      this.model.countDocuments(filter),
    ])
    return paged(items.map(profileView), query.page, total)
  }

  async bySlug(slug: string): Promise<ProfileView> {
    const profile = await this.model
      .findOne({ slug, isPublic: true, isFreelancer: true })
      .lean<Lean<ProfileDoc>>()
    mustExist(profile, "Profile not found")
    return profileView(profile)
  }
}
