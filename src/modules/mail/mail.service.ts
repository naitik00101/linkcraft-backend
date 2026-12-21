/**
 * Sends email through SMTP. Without SMTP_HOST it only logs the message, which is enough for local work.
 */

import { Injectable, Logger } from "@nestjs/common"

import { ConfigService } from "@nestjs/config"

import { createTransport, Transporter } from "nodemailer"


import type { Env } from "../../config/env.validation"

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name)
  private readonly transporter: Transporter | null
  private readonly from: string
  private readonly frontendUrl: string

  constructor(config: ConfigService<Env, true>) {
    const host = config.get("SMTP_HOST", { infer: true })
    this.from = config.get("MAIL_FROM", { infer: true })
    this.frontendUrl = config.get("FRONTEND_URL", { infer: true })
    this.transporter = host
      ? createTransport({
          host,
          port: config.get("SMTP_PORT", { infer: true }),
          auth: {
            user: config.get("SMTP_USER", { infer: true }),
            pass: config.get("SMTP_PASS", { infer: true }),
          },
        })
      : null
  }

  sendVerificationEmail(email: string, name: string, otp: string): Promise<void> {
    const link = `${this.frontendUrl}/verify-email?email=${encodeURIComponent(email)}`
    return this.send(email, `Your LinkCraft verification code: ${otp}`, link, {
      heading: `Welcome to LinkCraft, ${escapeHtml(name)}`,
      body: "Enter this 6-digit verification code to finish creating your account:",
      otp,
      action: "Enter code on LinkCraft",
      note: "This code expires in 10 minutes. Never share it with anyone.",
    })
  }

  sendPasswordResetEmail(email: string, token: string): Promise<void> {
    const link = `${this.frontendUrl}/reset-password?token=${token}`
    return this.send(email, "Reset your LinkCraft password", link, {
      heading: "Reset your password",
      body: "Use the button below to choose a new password.",
      action: "Reset password",
      note: "This link expires in 1 hour. If you did not ask for it, ignore this email.",
    })
  }

  /** Generic one-button email used for status changes and event confirmations. */
  sendNotice(
    email: string,
    subject: string,
    body: string,
    path: string,
    action = "Open LinkCraft"
  ): Promise<void> {
    return this.send(email, subject, `${this.frontendUrl}${path}`, {
      heading: escapeHtml(subject),
      body: escapeHtml(body),
      action,
      note: "You get this email because of activity on your LinkCraft account.",
    })
  }

  private async send(
    to: string,
    subject: string,
    link: string,
    content: { heading: string; body: string; otp?: string; action: string; note: string }
  ): Promise<void> {
    if (!this.transporter) {
      this.logger.log(
        content.otp
          ? `[mail disabled] ${subject} for ${to}: OTP=${content.otp} (${link})`
          : `[mail disabled] ${subject} for ${to}: ${link}`
      )
      return
    }
    const otpBlock = content.otp
      ? `<div style="margin:20px 0;padding:16px 20px;background:#f5f8fc;border:1px solid #cbd5e1;border-radius:10px;text-align:center;font-family:'Source Code Pro',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:8px;color:#0b1d55">${escapeHtml(content.otp)}</div>`
      : ""
    await this.transporter.sendMail({
      from: this.from,
      to,
      subject,
      html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px 16px">
<h2>${content.heading}</h2>
<p>${content.body}</p>
${otpBlock}
<p><a href="${link}" style="display:inline-block;background:#0874f9;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none">${content.action}</a></p>
<p style="color:#64748b;font-size:13px">${content.note}</p>
</div>`,
    })
  }
}
