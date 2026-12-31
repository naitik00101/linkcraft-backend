/**
 * Contact form messages: saved for the admin support inbox and forwarded to SUPPORT_EMAIL when it is set.
 */

import { Injectable, Logger } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { InjectModel } from "@nestjs/mongoose"
import { Model } from "mongoose"

import type {
  AdminPageQuery,
  ContactBodyDto,
  ContactMessageView,
  MessageResponse,
  Paged,
} from "@linkcraft/contracts"

import { mustExist } from "../../common/errors/rules"
import { mustBeObjectId, paged, pageWindow } from "../../common/utils/query.util"
import type { Env } from "../../config/env.validation"
import { AuditDoc, ContactDoc, Lean, MODELS } from "../domain/models"
import { MailService } from "../mail/mail.service"

@Injectable()
export class ContactService {
  private readonly logger = new Logger(ContactService.name)
  private readonly supportEmail?: string

  constructor(
    @InjectModel(MODELS.contact) private readonly model: Model<ContactDoc>,
    @InjectModel(MODELS.audit) private readonly audit: Model<AuditDoc>,
    private readonly mail: MailService,
    config: ConfigService<Env, true>
  ) {
    this.supportEmail = config.get("SUPPORT_EMAIL", { infer: true })
  }

  async send(dto: ContactBodyDto): Promise<MessageResponse> {
    await this.model.create(dto)
    if (this.supportEmail) {
      // Not awaited: the message is already saved, and the visitor should not wait for SMTP.
      this.mail
        .sendContactMessage(this.supportEmail, dto)
        .catch((error: Error) => this.logger.error(`contact email failed: ${error.message}`))
    }
    return { message: "Thanks, we got your message" }
  }

  async list(query: AdminPageQuery): Promise<Paged<ContactMessageView>> {
    const filter: Record<string, unknown> = query.status ? { status: query.status } : {}
    const { skip, limit } = pageWindow(query.page)
    const [rows, total] = await Promise.all([
      this.model.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean<Lean<ContactDoc>[]>(),
      this.model.countDocuments(filter),
    ])
    return paged(
      rows.map((m) => ({
        id: String(m._id),
        name: m.name,
        email: m.email,
        topic: m.topic,
        message: m.message,
        status: m.status,
        createdAt: m.createdAt.toISOString(),
      })),
      query.page,
      total
    )
  }

  async markHandled(adminId: string, id: string): Promise<MessageResponse> {
    mustBeObjectId(id, "Message not found")
    const updated = await this.model.findOneAndUpdate({ _id: id, status: "open" }, { $set: { status: "handled" } })
    mustExist(updated, "Open message not found")
    await this.audit.create({
      adminId,
      action: "contact.handled",
      targetType: "contact",
      targetId: id,
      note: updated.topic,
    })
    return { message: "Marked as handled" }
  }
}
