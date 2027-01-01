/**
 * In-app alerts (bell) with optional email. Failures are logged and swallowed on purpose:
 * a failed alert must never roll back the action that caused it.
 */

import { Injectable, Logger } from "@nestjs/common"

import { InjectModel } from "@nestjs/mongoose"

import { Model } from "mongoose"

import type { ApplicationKind, NotificationsResponse } from "@linkcraft/contracts"

import { MailService } from "../mail/mail.service"

import { UsersRepository } from "../users/users.repository"

import { Lean, MODELS, NotificationDoc } from "./models"


@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name)

  constructor(
    @InjectModel(MODELS.notification) private readonly model: Model<NotificationDoc>,
    private readonly users: UsersRepository,
    readonly mail: MailService
  ) {}

  /** Creates an alert; with email=true also emails the user. */
  async notify(
    userId: string,
    text: string,
    link: string,
    email = false,
    sendCustomEmail?: (user: { email: string; name: string }) => Promise<void>
  ): Promise<void> {
    try {
      await this.model.create({ userId, text, link })
      if (!email) return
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

  async list(userId: string): Promise<NotificationsResponse> {
    const [rows, unread] = await Promise.all([
      this.model.find({ userId }).sort({ createdAt: -1 }).limit(30).lean<Lean<NotificationDoc>[]>(),
      this.model.countDocuments({ userId, readAt: { $exists: false } }),
    ])
    return {
      unread,
      items: rows.map((n) => ({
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

  async markAllRead(userId: string): Promise<void> {
    await this.model.updateMany({ userId, readAt: { $exists: false } }, { $set: { readAt: new Date() } })
  }
}
