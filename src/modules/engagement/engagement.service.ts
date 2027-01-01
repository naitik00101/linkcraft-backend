/**
 * Saves, messages (inside an application only), per-user keys and dashboard counters.
 */

import { Injectable } from "@nestjs/common"
import { mustBeObjectId, isDuplicateKeyError } from "../../common/utils/query.util"

import { InjectModel } from "@nestjs/mongoose"

import { Model, Types } from "mongoose"

import type {
  KeysResponse,
  MessageView,
  OverviewResponse,
  SaveBodyDto,
  SaveView,
  ThreadView,
  UserRole,
} from "@linkcraft/contracts"

import {
  ApplicationDoc,
  EventDoc,
  Lean,
  ListingDoc,
  MessageDoc,
  MODELS,
  ProfileDoc,
  SaveDoc,
} from "../domain/models"

import { NotificationsService } from "../domain/notifications.service"

import { mustBeAllowed, mustBeFree, mustExist } from "../../common/errors/rules"


@Injectable()
export class EngagementService {
  constructor(
    @InjectModel(MODELS.save) private readonly saves: Model<SaveDoc>,
    @InjectModel(MODELS.message) private readonly messages: Model<MessageDoc>,
    @InjectModel(MODELS.application) private readonly applications: Model<ApplicationDoc>,
    @InjectModel(MODELS.listing) private readonly listings: Model<ListingDoc>,
    @InjectModel(MODELS.event) private readonly events: Model<EventDoc>,
    @InjectModel(MODELS.profile) private readonly profiles: Model<ProfileDoc>,
    private readonly notifications: NotificationsService
  ) {}

  /** Only things that are still visible can be saved, so the saved list never fills with dead links. */
  private async saveTargetExists(dto: SaveBodyDto): Promise<boolean> {
    mustBeObjectId(dto.targetId, "Item not found")
    if (dto.targetType === "listing") return Boolean(await this.listings.exists({ _id: dto.targetId, status: { $ne: "removed" } }))
    if (dto.targetType === "event") return Boolean(await this.events.exists({ _id: dto.targetId, status: "published" }))
    return Boolean(await this.profiles.exists({ _id: dto.targetId, isPublic: true, isFreelancer: true }))
  }

  async save(userId: string, dto: SaveBodyDto): Promise<{ saved: true }> {
    mustExist(await this.saveTargetExists(dto), "Item not found")
    try {
      await this.saves.create({ userId, targetType: dto.targetType, targetId: dto.targetId })
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error
    }
    return { saved: true }
  }

  async unsave(userId: string, dto: SaveBodyDto): Promise<{ saved: false }> {
    mustBeObjectId(dto.targetId, "Item not found")
    await this.saves.deleteOne({ userId, targetType: dto.targetType, targetId: dto.targetId })
    return { saved: false }
  }

  async mySaves(userId: string): Promise<SaveView[]> {
    const rows = await this.saves.find({ userId }).sort({ createdAt: -1 }).limit(100).lean<Lean<SaveDoc>[]>()
    const idsOf = (type: string) => rows.filter((r) => r.targetType === type).map((r) => r.targetId)
    // Same visibility rules as the public pages, so a saved item never links to a 404.
    const [listings, events, profiles] = await Promise.all([
      this.listings
        .find({ _id: { $in: idsOf("listing") }, status: { $ne: "removed" } })
        .lean<Lean<ListingDoc>[]>(),
      this.events
        .find({ _id: { $in: idsOf("event") }, status: { $ne: "draft" } })
        .lean<Lean<EventDoc>[]>(),
      this.profiles
        .find({ _id: { $in: idsOf("freelancer") }, isPublic: true, isFreelancer: true })
        .lean<Lean<ProfileDoc>[]>(),
    ])
    const views = new Map<string, Omit<SaveView, "id" | "targetType" | "targetId">>()
    listings.forEach((l) =>
      views.set(String(l._id), { title: l.title, subtitle: `${l.type} · ${l.category}`, href: `/opportunities/${l._id}` })
    )
    events.forEach((e) =>
      views.set(String(e._id), { title: e.title, subtitle: [e.city || e.country, e.category].filter(Boolean).join(" · "), href: `/events/${e.slug}` })
    )
    profiles.forEach((p) =>
      views.set(String(p._id), { title: p.name, subtitle: p.headline, href: `/freelancers/${p.slug}` })
    )
    return rows.flatMap((r) => {
      const view = views.get(String(r.targetId))
      return view ? [{ id: String(r._id), targetType: r.targetType, targetId: String(r.targetId), ...view }] : []
    })
  }

  /** Compact list of what the user already applied to or saved, so every card can show its state from one request. */
  async keys(userId: string): Promise<KeysResponse> {
    const [applications, saves, phone] = await Promise.all([
      this.applications
        .find({ applicantId: userId, status: { $ne: "withdrawn" } })
        .select("listingId eventId roleId")
        .lean<Lean<ApplicationDoc>[]>(),
      this.saves.find({ userId }).select("targetType targetId").lean<Lean<SaveDoc>[]>(),
      this.profiles.exists({ userId, phone: { $nin: ["", null] } }),
    ])
    return {
      applied: applications.map((a) => (a.listingId ? String(a.listingId) : `${a.eventId}:${a.roleId}`)),
      saved: saves.map((s) => `${s.targetType}:${s.targetId}`),
      hasPhone: Boolean(phone),
    }
  }

  /** Only the applicant and the owner of an application may touch its messages. */
  private async party(userId: string, applicationId: string): Promise<Lean<ApplicationDoc>> {
    mustBeObjectId(applicationId, "Conversation not found")
    const application = await this.applications.findById(applicationId).lean<Lean<ApplicationDoc>>()
    mustExist(application, "Conversation not found")
    mustBeAllowed(
      [String(application.applicantId), String(application.ownerId)].includes(userId),
      "This conversation is not yours"
    )
    return application
  }

  /** Oldest first. Opening a chat returns its newest 200 messages; polling with `after` returns what came next. */
  async thread(userId: string, applicationId: string, after?: Date): Promise<MessageView[]> {
    await this.party(userId, applicationId)
    const rows = await this.messages
      .find({ applicationId, ...(after ? { createdAt: { $gt: after } } : {}) })
      .sort({ createdAt: after ? 1 : -1 })
      .limit(200)
      .lean<Lean<MessageDoc>[]>()
    if (!after) rows.reverse()
    return rows.map((m) => this.view(m, userId))
  }

  async send(userId: string, userName: string, applicationId: string, text: string): Promise<MessageView> {
    const application = await this.party(userId, applicationId)
    mustBeFree(!(application.status === "withdrawn"), "This application was withdrawn")
    const message = await this.messages.create({ applicationId, senderId: userId, senderName: userName, text })
    const senderIsApplicant = String(application.applicantId) === userId
    const peerId = senderIsApplicant ? application.ownerId : application.applicantId
    // The owner of a staff application is an organizer, the owner of any other application is a company.
    const ownerWorkspace = application.kind === "staff" ? "organizer" : "company"
    const peerWorkspace = senderIsApplicant
      ? ownerWorkspace
      : await this.notifications.applicantWorkspace(String(peerId), application.kind)
    const path = `/dashboard/${peerWorkspace}/messages`
    const subjectTitle = application.roleName ? `${application.roleName} · ${application.title}` : application.title
    const preview = this.previewText(text)
    await this.notifications.notify(
      String(peerId),
      `New message from ${userName}`,
      path,
      true,
      (peer) =>
        this.notifications.mail.sendNewMessageEmail(
          peer.email,
          peer.name,
          userName,
          subjectTitle,
          preview,
          path
        ),
      { topic: "messages", throttleKey: `msg:${applicationId}` }
    )
    return this.view(message.toObject() as Lean<MessageDoc>, userId)
  }

  /** One conversation per application; the last message of each comes from a single aggregate. */
  async threads(userId: string): Promise<ThreadView[]> {
    const apps = await this.applications
      .find({ $or: [{ applicantId: userId }, { ownerId: userId }], status: { $ne: "withdrawn" } })
      .sort({ updatedAt: -1 })
      .limit(50)
      .lean<Lean<ApplicationDoc>[]>()
    const last = await this.messages.aggregate<{ _id: Types.ObjectId; text: string; at: Date }>([
      { $match: { applicationId: { $in: apps.map((a) => a._id) } } },
      { $sort: { createdAt: -1 } },
      { $group: { _id: "$applicationId", text: { $first: "$text" }, at: { $first: "$createdAt" } } },
    ])
    const lastBy = new Map(last.map((m) => [String(m._id), m]))
    return apps.map((a) => {
      const message = lastBy.get(String(a._id))
      const mine = String(a.applicantId) === userId
      return {
        applicationId: String(a._id),
        peerName: mine ? a.orgName : a.applicantName,
        subject: a.roleName ? `${a.roleName} · ${a.title}` : a.title,
        lastMessage: message?.text ?? "",
        lastAt: (message?.at ?? a.updatedAt).toISOString(),
      }
    })
  }

  private previewText(value: string, max = 180): string {
    const normalized = value.trim().replace(/\s+/g, " ")
    if (normalized.length <= max) return normalized
    return `${normalized.slice(0, max - 3).trimEnd()}...`
  }

  private view(m: Lean<MessageDoc>, userId: string): MessageView {
    return {
      id: String(m._id),
      fromMe: String(m.senderId) === userId,
      senderName: m.senderName,
      text: m.text,
      createdAt: m.createdAt.toISOString(),
    }
  }

  /** Counters for the dashboard stat tiles, fetched in parallel. */
  async overview(userId: string, roles: UserRole[]): Promise<OverviewResponse> {
    const [unread, saved, sent, shortlisted, received, listings, events, crew] = await Promise.all([
      this.notifications.unreadCount(userId),
      this.saves.countDocuments({ userId }),
      this.applications.countDocuments({ applicantId: userId, kind: { $ne: "staff" } }),
      this.applications.countDocuments({ applicantId: userId, status: { $in: ["shortlisted", "in_conversation"] } }),
      roles.some((r) => r === "company" || r === "organizer")
        ? this.applications.countDocuments({ ownerId: userId })
        : 0,
      this.listings.countDocuments({ ownerId: userId, status: "open" }),
      this.events.countDocuments({ ownerId: userId, status: "published" }),
      this.applications.countDocuments({ applicantId: userId, kind: "staff", status: { $nin: ["rejected", "withdrawn"] } }),
    ])
    return { counts: { unread, saved, sent, shortlisted, received, listings, events, crew } }
  }
}
