/**
 * Member and freelancer profiles. A profile is created lazily on first read so sign-up stays simple.
 */

import { Injectable } from "@nestjs/common"
import { InjectModel } from "@nestjs/mongoose"

import { Model, Types } from "mongoose"


import { locationFilter, makeSlug, pageWindow, paged, searchRegex } from "../../common/utils/query.util"

import { ApplicationDoc, InviteDoc, Lean, MODELS, OrgDoc, ProfileDoc, ProfileVisitDoc, ReportDoc } from "../domain/models"

import { loadOrgs, myProfileView, profileView } from "../domain/views"

import type { UserDocument } from "../users/schemas/user.schema"
import { accountState, UsersRepository } from "../users/users.repository"

import { mustBeValid, mustExist } from "../../common/errors/rules"
import {
  type ApplicationStatus,
  type FreelancerQuery,
  type LoginRole,
  type MessageResponse,
  type MyProfileView,
  type Paged,
  type ProfileView,
  type ProfileViewsResponse,
  type RolePrefsDto,
  type RolesResponse,
  type RoleSummaryView,
  type UpdateProfileDto,
  type UserRole,
} from "@linkcraft/contracts"

const IN_PROGRESS: ApplicationStatus[] = ["shortlisted", "in_conversation"]

const ROLE_LABELS: Record<UserRole, string> = {
  member: "Member",
  freelancer: "Freelancer",
  company: "Company",
  organizer: "Organizer",
  admin: "Admin",
}

@Injectable()
export class ProfilesService {
  constructor(
    @InjectModel(MODELS.profile) private readonly model: Model<ProfileDoc>,
    @InjectModel(MODELS.org) private readonly orgs: Model<OrgDoc>,
    @InjectModel(MODELS.application) private readonly applications: Model<ApplicationDoc>,
    @InjectModel(MODELS.invite) private readonly invites: Model<InviteDoc>,
    @InjectModel(MODELS.report) private readonly reports: Model<ReportDoc>,
    @InjectModel(MODELS.profileVisit) private readonly visits: Model<ProfileVisitDoc>,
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

  async savePhone(userId: string, phone: string): Promise<void> {
    await this.ensure(userId)
    await this.model.updateOne({ userId }, { $set: { phone } })
  }

  async mine(userId: string): Promise<MyProfileView> {
    return myProfileView(await this.ensure(userId))
  }

  async update(userId: string, dto: UpdateProfileDto): Promise<MyProfileView> {
    const profile = await this.ensure(userId)
    // An admin takedown keeps the profile private; only an admin can lift it.
    const set = profile.hiddenByAdmin ? { ...dto, isPublic: false } : dto
    const updated = await this.model
      .findOneAndUpdate({ userId }, { $set: set }, { returnDocument: "after" })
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

  async roles(userId: string): Promise<RolesResponse> {
    const user = await this.users.findById(userId)
    mustExist(user, "Account not found")
    return this.rolesView(user)
  }

  async updateRolePrefs(userId: string, dto: RolePrefsDto): Promise<RolesResponse> {
    const user = await this.users.findById(userId)
    mustExist(user, "Account not found")
    const current = accountState(user)
    const hiddenRoles: UserRole[] = dto.hiddenRoles ? [...new Set(dto.hiddenRoles)] : current.hiddenRoles
    mustBeValid(hiddenRoles.every((role) => current.roles.includes(role)), "You can only hide roles you have.")
    mustBeValid(current.roles.some((role) => !hiddenRoles.includes(role)), "Keep at least one role visible.")
    const opens = (role: LoginRole) => role === "last" || (current.roles.includes(role) && !hiddenRoles.includes(role))
    const loginRole = dto.loginRole ?? (opens(current.loginRole) ? current.loginRole : "last")
    mustBeValid(opens(loginRole), "Pick a visible role to open at login.")
    const updated = await this.users.setRolePrefs(userId, user.updatedAt, { loginRole, hiddenRoles })
    mustExist(updated, "Account not found")
    return this.rolesView(updated)
  }

  async setActiveRole(userId: string, role: UserRole): Promise<MessageResponse> {
    const user = await this.users.findById(userId)
    mustExist(user, "Account not found")
    mustBeValid(accountState(user).roles.includes(role), "You do not have this role.")
    await this.users.setLastRole(userId, role)
    return { message: "Role switched" }
  }

  private async rolesView(user: UserDocument): Promise<RolesResponse> {
    const { name, roles, lastRole, loginRole, hiddenRoles } = accountState(user)
    const [orgs, counts] = await Promise.all([
      this.orgs.find({ ownerId: user._id }).lean<Lean<OrgDoc>[]>(),
      Promise.all(roles.map((role) => this.attentionCount(user.id, role))),
    ])
    const company = orgs.find((o) => o.kind === "company")
    const events = orgs.find((o) => o.kind === "organizer")
    const merged = company && events && String(events.parentOrgId) === String(company._id) ? events : null
    const subtitle = (role: UserRole) => {
      if (role === "company") return company ? [company.name, merged?.name].filter(Boolean).join(" · ") : name
      if (role === "organizer") return events?.name ?? name
      return name
    }
    return {
      roles: roles.map((role, i): RoleSummaryView => ({
        role,
        label: ROLE_LABELS[role],
        subtitle: subtitle(role),
        count: counts[i],
        hidden: hiddenRoles.includes(role),
        mergedInto: role === "organizer" && merged ? "company" : null,
      })),
      lastRole,
      loginRole,
    }
  }

  private attentionCount(userId: string, role: UserRole): Promise<number> {
    switch (role) {
      case "member":
        return this.applications
          .countDocuments({ applicantId: userId, kind: { $in: ["application", "staff"] }, status: { $in: IN_PROGRESS } })
          .exec()
      case "freelancer":
        return Promise.all([
          this.applications.countDocuments({ applicantId: userId, kind: "proposal", status: { $in: IN_PROGRESS } }),
          this.invites.countDocuments({ freelancerId: userId, seenAt: null }),
        ]).then(([proposals, invites]) => proposals + invites)
      case "company":
        return this.applications
          .countDocuments({ ownerId: userId, kind: { $in: ["application", "proposal"] }, status: "applied" })
          .exec()
      case "organizer":
        return this.applications.countDocuments({ ownerId: userId, kind: "staff", status: "applied" }).exec()
      case "admin":
        return this.reports.countDocuments({ status: "open" }).exec()
    }
  }

  async recordView(userId: string, slug: string): Promise<MessageResponse> {
    const [profile, org] = await Promise.all([
      this.model.findOne({ slug, isPublic: true, isFreelancer: true }).lean<Lean<ProfileDoc>>(),
      this.orgs.findOne({ ownerId: userId, kind: "company" }).lean<Lean<OrgDoc>>(),
    ])
    mustExist(profile, "Profile not found")
    if (!org || String(profile.userId) === userId) return { message: "View not recorded" }
    await this.visits.updateOne(
      { profileId: profile._id, orgId: org._id, day: new Date().toISOString().slice(0, 10) },
      { $set: { updatedAt: new Date() } },
      { upsert: true }
    )
    return { message: "View recorded" }
  }

  async profileViews(userId: string): Promise<ProfileViewsResponse> {
    const profile = await this.model.exists({ userId })
    if (!profile) return { total: 0, items: [] }
    const [result] = await this.visits.aggregate<{
      items: { _id: Types.ObjectId; lastViewedAt: Date }[]
      total: { n: number }[]
    }>([
      { $match: { profileId: profile._id, updatedAt: { $gte: new Date(Date.now() - 7 * 86_400_000) } } },
      { $group: { _id: "$orgId", lastViewedAt: { $max: "$updatedAt" } } },
      { $facet: { items: [{ $sort: { lastViewedAt: -1 } }, { $limit: 20 }], total: [{ $count: "n" }] } },
    ])
    const orgs = await loadOrgs(this.orgs, result.items.map((v) => v._id))
    return {
      total: result.total[0]?.n ?? 0,
      items: result.items.flatMap((v) => {
        const org = orgs.get(String(v._id))
        return org ? [{ org: { slug: org.slug, name: org.name, trust: org.trust }, lastViewedAt: v.lastViewedAt.toISOString() }] : []
      }),
    }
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
