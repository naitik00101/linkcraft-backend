/**
 * In-app alerts (bell) with optional email. Failures are logged and swallowed on purpose:
 * a failed alert must never roll back the action that caused it.
 */

import { Injectable, Logger } from "@nestjs/common"
import { InjectModel } from "@nestjs/mongoose"
import { Model } from "mongoose"

import type {
  ApplicationKind,
  EmailPrefsDto,
  EmailPrefsView,
  EmailTopic,
  NotificationsResponse,
} from "@linkcraft/contracts"

import { isDuplicateKeyError, mustBeObjectId } from "../../common/utils/query.util"
import { mustExist } from "../../common/errors/rules"
import { MailService } from "../mail/mail.service"
import { UsersRepository } from "../users/users.repository"
import { EmailPrefsDoc, EmailThrottleDoc, Lean, MODELS, NotificationDoc } from "./models"

const MESSAGE_EMAIL_COOLDOWN_MS = 15 * 60_000
const PAGE_SIZE = 30

interface NotifyOptions {
  topic?: EmailTopic
  throttleKey?: string
  cooldownMs?: number
}

const DEFAULT_PREFS: EmailPrefsView = {
  applications: true,
  messages: true,
  events: true,
  invites: true,
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name)

  constructor(
    @InjectModel(MODELS.notification) private readonly model: Model<NotificationDoc>,
    @InjectModel(MODELS.emailPrefs) private readonly emailPrefs: Model<EmailPrefsDoc>,
    @InjectModel(MODELS.emailThrottle) private readonly throttles: Model<EmailThrottleDoc>,
    private readonly users: UsersRepository,
    readonly mail: MailService
  ) {}

  async getEmailPrefs(userId: string): Promise<EmailPrefsView> {
    const doc = await this.emailPrefs.findOne({ userId }).lean<Lean<EmailPrefsDoc>>()
    return this.toPrefsView(doc)
  }

  async updateEmailPrefs(userId: string, dto: EmailPrefsDto): Promise<EmailPrefsView> {
    const doc = await this.emailPrefs
      .findOneAndUpdate(
        { userId },
        { $set: dto, $setOnInsert: { userId } },
        { upsert: true, returnDocument: "after" }
      )
      .lean<Lean<EmailPrefsDoc>>()
    return this.toPrefsView(doc)
  }

  private toPrefsView(doc: Lean<EmailPrefsDoc> | null): EmailPrefsView {
    if (!doc) return { ...DEFAULT_PREFS }
    return {
      applications: doc.applications ?? true,
      messages: doc.messages ?? true,
      events: doc.events ?? true,
      invites: doc.invites ?? true,
    }
  }

  async canSendTopic(userId: string, topic: EmailTopic): Promise<boolean> {
    const doc = await this.emailPrefs.findOne({ userId }).lean<Lean<EmailPrefsDoc>>()
    return !doc || doc[topic] !== false
  }

  async canSendByEmail(email: string, topic: EmailTopic): Promise<boolean> {
    const user = await this.users.findByEmail(email.trim().toLowerCase())
    if (!user) return true
    return this.canSendTopic(user.id, topic)
  }

  /** Returns normalized emails of users who explicitly disabled `topic`. */
  async blockedEmails(emails: string[], topic: EmailTopic): Promise<Set<string>> {
    const unique = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))]
    if (!unique.length) return new Set()
    const users = await this.users.findManyByEmails(unique)
    if (!users.length) return new Set()
    const prefs = await this.emailPrefs
      .find({ userId: { $in: users.map((u) => u._id) }, [topic]: false })
      .select("userId")
      .lean<Pick<Lean<EmailPrefsDoc>, "userId">[]>()
    const blockedIds = new Set(prefs.map((p) => String(p.userId)))
    const blocked = new Set<string>()
    for (const user of users) {
      if (blockedIds.has(user.id)) blocked.add(user.email.toLowerCase())
    }
    return blocked
  }

  /** Claims the cooldown slot atomically in MongoDB so parallel requests share the 15-minute window. */
  private async claimEmailWindow(userId: string, key: string, cooldownMs: number): Promise<boolean> {
    const now = new Date()
    const cutoff = new Date(now.getTime() - cooldownMs)
    const refreshed = await this.throttles
      .findOneAndUpdate(
        { userId, key, emailedAt: { $lte: cutoff } },
        { $set: { emailedAt: now } }
      )
      .exec()
    if (refreshed) return true
    try {
      await this.throttles.create({ userId, key, emailedAt: now })
      return true
    } catch (error) {
      if (isDuplicateKeyError(error)) return false
      throw error
    }
  }

  /** Creates an alert; with email=true also emails the user when preferences and cooldown allow. */
  async notify(
    userId: string,
    text: string,
    link: string,
    email = false,
    sendCustomEmail?: (user: { email: string; name: string }) => Promise<void>,
    options: NotifyOptions = {}
  ): Promise<void> {
    try {
      await this.model.create({ userId, text, link })
      if (!email) return
      if (options.topic && !(await this.canSendTopic(userId, options.topic))) return
      if (
        options.throttleKey &&
        !(await this.claimEmailWindow(userId, options.throttleKey, options.cooldownMs ?? MESSAGE_EMAIL_COOLDOWN_MS))
      ) {
        return
      }
      const user = await this.users.findById(userId)
      if (!user) return
      if (sendCustomEmail) {
        await sendCustomEmail({ email: user.email, name: user.name ?? "" })
      } else {
        await this.mail.sendNotice(user.email, text, text, link)
      }
    // A failed alert must not break the main action; check the log if bells or emails go missing.
    } catch (error) {
      this.logger.error(`notify failed: ${(error as Error).message}`)
    }
  }

  /**
   * The dashboard an applicant should land on. The web app only opens workspaces the user has a role for,
   * so a freelancer without the member role must not be sent to /dashboard/member.
   */
  async applicantWorkspace(userId: string, kind: ApplicationKind): Promise<"member" | "freelancer"> {
    const roles = (await this.users.findById(userId))?.roles ?? []
    if (!roles.includes("freelancer")) return "member"
    return kind === "proposal" || !roles.includes("member") ? "freelancer" : "member"
  }

  async list(userId: string, before?: Date): Promise<NotificationsResponse> {
    const filter = before ? { userId, createdAt: { $lt: before } } : { userId }
    const [rows, unread] = await Promise.all([
      this.model.find(filter).sort({ createdAt: -1 }).limit(PAGE_SIZE + 1).lean<Lean<NotificationDoc>[]>(),
      this.model.countDocuments({ userId, readAt: { $exists: false } }),
    ])
    return {
      unread,
      hasMore: rows.length > PAGE_SIZE,
      items: rows.slice(0, PAGE_SIZE).map((n) => ({
        id: String(n._id),
        text: n.text,
        link: n.link,
        read: Boolean(n.readAt),
        createdAt: n.createdAt.toISOString(),
      })),
    }
  }

  /** Just the bell number; the dashboard does not need the 30 rows that list() loads. */
  unreadCount(userId: string): Promise<number> {
    return this.model.countDocuments({ userId, readAt: { $exists: false } })
  }

  async markRead(userId: string, id: string): Promise<void> {
    mustBeObjectId(id, "Notification not found")
    const result = await this.model.updateOne({ _id: id, userId }, { $set: { readAt: new Date() } })
    mustExist(result.matchedCount > 0, "Notification not found")
  }

  async markAllRead(userId: string): Promise<void> {
    await this.model.updateMany({ userId, readAt: { $exists: false } }, { $set: { readAt: new Date() } })
  }
}
