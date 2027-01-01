/**
 * Sends email through SMTP. Without SMTP_HOST it only logs the message, which is enough for local work.
 */

import { Injectable, Logger } from "@nestjs/common"

import { ConfigService } from "@nestjs/config"

import { createTransport, Transporter } from "nodemailer"


import type { ContactBodyDto } from "@linkcraft/contracts"

import type { Env } from "../../config/env.validation"

import {
  applicationReceivedEmail,
  applicationStatusEmail,
  eventCancelledEmail,
  eventRegistrationEmail,
  newMessageEmail,
  noticeEmail,
  orgVerificationEmail,
  passwordChangedEmail,
  passwordResetEmail,
  type RenderedEmail,
  verificationOtpEmail,
  welcomeEmail,
} from "./mail.templates"

const ROLE_LABELS: Record<string, string> = {
  member: "Member",
  freelancer: "Freelancer",
  company: "Company",
  organizer: "Organizer",
  admin: "Admin",
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name)
  private readonly transporter: Transporter | null
  private readonly from: string
  private readonly frontendUrl: string

  constructor(config: ConfigService<Env, true>) {
    const host = config.get("SMTP_HOST", { infer: true })
    const user = config.get("SMTP_USER", { infer: true })
    this.from = config.get("MAIL_FROM", { infer: true })
    this.frontendUrl = config.get("FRONTEND_URL", { infer: true }).replace(/\/+$/, "")
    this.transporter = host
      ? createTransport({
          host,
          port: config.get("SMTP_PORT", { infer: true }),
          // Relays that trust the network have no login; an empty auth block would make every send fail.
          ...(user ? { auth: { user, pass: config.get("SMTP_PASS", { infer: true }) } } : {}),
        })
      : null
  }

  sendVerificationEmail(email: string, name: string, otp: string): Promise<void> {
    const link = this.url(`/verify-email?email=${encodeURIComponent(email)}`)
    return this.send(
      email,
      verificationOtpEmail({ name, otp, link }),
      `OTP=${otp} (${link})`
    )
  }

  sendWelcomeEmail(email: string, name: string, roles: string[]): Promise<void> {
    const rolesText = roles.length
      ? roles.map((r) => ROLE_LABELS[r] ?? r).join(", ")
      : "Member"
    const dashboardPath = roles[0] && ROLE_LABELS[roles[0]] ? `/dashboard/${roles[0]}` : "/dashboard"
    const dashboardUrl = this.url(dashboardPath)
    const exploreUrl = this.url("/explore")
    return this.send(
      email,
      welcomeEmail({ name, rolesText, dashboardUrl, exploreUrl }),
      dashboardUrl
    )
  }

  sendPasswordResetEmail(email: string, token: string): Promise<void> {
    const link = this.url(`/reset-password?token=${encodeURIComponent(token)}`)
    return this.send(email, passwordResetEmail({ link }), link)
  }

  sendPasswordChangedEmail(email: string, name: string): Promise<void> {
    const resetUrl = this.url("/reset")
    return this.send(email, passwordChangedEmail({ name, resetUrl }), resetUrl)
  }

  sendApplicationReceivedEmail(
    email: string,
    ownerName: string,
    applicantName: string,
    title: string,
    path: string,
    roleName?: string,
    note?: string
  ): Promise<void> {
    const link = this.url(path)
    return this.send(
      email,
      applicationReceivedEmail({ ownerName, applicantName, title, roleName, note, link }),
      link
    )
  }

  sendApplicationStatusEmail(
    email: string,
    applicantName: string,
    title: string,
    orgName: string,
    statusLabel: string,
    path: string
  ): Promise<void> {
    const link = this.url(path)
    return this.send(
      email,
      applicationStatusEmail({ applicantName, title, orgName, statusLabel, link }),
      link
    )
  }

  sendEventRegistrationEmail(
    email: string,
    attendeeName: string,
    eventTitle: string,
    status: "registered" | "waitlist" | "promoted" | "cancelled",
    slug: string,
    startsAt?: Date,
    location?: string
  ): Promise<void> {
    const link = this.url(`/events/${encodeURIComponent(slug)}`)
    const startsAtText = startsAt ? this.formatDate(startsAt) : undefined
    return this.send(
      email,
      eventRegistrationEmail({
        attendeeName,
        eventTitle,
        status,
        startsAtText,
        locationText: location?.trim() || undefined,
        link,
      }),
      link
    )
  }

  sendEventCancelledEmail(
    email: string,
    attendeeName: string,
    eventTitle: string,
    slug: string
  ): Promise<void> {
    const link = this.url(`/events/${encodeURIComponent(slug)}`)
    return this.send(email, eventCancelledEmail({ attendeeName, eventTitle, link }), link)
  }

  sendOrgVerificationEmail(
    email: string,
    orgName: string,
    kind: "company" | "organizer",
    approved: boolean
  ): Promise<void> {
    const link = this.url(`/dashboard/${kind}/profile`)
    return this.send(email, orgVerificationEmail({ orgName, approved, link }), link)
  }

  sendNewMessageEmail(
    email: string,
    recipientName: string,
    senderName: string,
    subjectTitle: string,
    preview: string,
    path: string
  ): Promise<void> {
    const link = this.url(path)
    return this.send(
      email,
      newMessageEmail({ recipientName, senderName, subjectTitle, preview, link }),
      link
    )
  }

  /** Forwards a contact form message to support. Reply-To is the visitor, so support can just press Reply. */
  sendContactMessage(to: string, message: ContactBodyDto): Promise<void> {
    const link = this.url("/dashboard/admin/support")
    return this.send(
      to,
      noticeEmail({
        subject: `Contact form: ${message.topic}`,
        heading: message.topic,
        body: `${message.name} (${message.email}) wrote: ${message.message}`,
        actionLabel: "Open support inbox",
        link,
      }),
      link,
      message.email
    )
  }

  sendNotice(
    email: string,
    subject: string,
    body: string,
    path: string,
    action = "Open LinkCraft"
  ): Promise<void> {
    const link = this.url(path)
    return this.send(
      email,
      noticeEmail({ subject, heading: subject, body, actionLabel: action, link }),
      link
    )
  }

  private url(path: string): string {
    if (/^https?:\/\//i.test(path)) return path
    const normalized = path.startsWith("/") ? path : `/${path}`
    return `${this.frontendUrl}${normalized}`
  }

  private formatDate(date: Date): string {
    return `${new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }).format(date)} UTC`
  }

  private async send(
    to: string,
    rendered: RenderedEmail,
    debugHint?: string,
    replyTo?: string
  ): Promise<void> {
    if (!this.transporter) {
      this.logger.log(
        debugHint
          ? `[mail disabled] ${rendered.subject} for ${to}: ${debugHint}`
          : `[mail disabled] ${rendered.subject} for ${to}`
      )
      return
    }
    await this.transporter.sendMail({
      from: this.from,
      to,
      replyTo,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    })
  }
}
