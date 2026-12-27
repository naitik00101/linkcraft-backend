export interface RenderedEmail {
  subject: string
  html: string
  text: string
}

type BadgeTone = "info" | "success" | "warning" | "danger" | "neutral"

interface DetailRow {
  label: string
  value: string
}

interface ActionLink {
  label: string
  url: string
}

interface EmailLayoutInput {
  subject: string
  badge?: { label: string; tone?: BadgeTone }
  heading: string
  paragraphs: string[]
  otp?: string
  details?: DetailRow[]
  quote?: string
  cta: ActionLink
  secondaryCta?: ActionLink
  footerNote: string
}

const BADGE_STYLES: Record<BadgeTone, string> = {
  info: "background-color:#e0edff;color:#0b1d55;",
  success: "background-color:#dcfce7;color:#166534;",
  warning: "background-color:#fef3c7;color:#92400e;",
  danger: "background-color:#fee2e2;color:#991b1b;",
  neutral: "background-color:#e2e8f0;color:#334155;",
}

export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

const safeHref = (url: string): string => {
  const trimmed = url.trim()
  if (/^(https?:\/\/|mailto:|\/)/i.test(trimmed)) return trimmed
  return "#"
}

const sanitizeSubject = (value: string): string =>
  value.replace(/[\r\n]+/g, " ").trim()

function renderLayout(input: EmailLayoutInput): RenderedEmail {
  const subject = sanitizeSubject(input.subject)
  const ctaHref = safeHref(input.cta.url)
  const secondaryHref = input.secondaryCta ? safeHref(input.secondaryCta.url) : ""
  const details = (input.details ?? []).filter((row) => row.value.trim().length > 0)

  const badgeHtml = input.badge
    ? `<div style="margin-bottom:12px"><span style="display:inline-block;padding:4px 12px;border-radius:9999px;font-size:12px;font-weight:600;letter-spacing:0.2px;${BADGE_STYLES[input.badge.tone ?? "info"]}">${escapeHtml(input.badge.label)}</span></div>`
    : ""

  const paragraphsHtml = input.paragraphs
    .filter((p) => p.trim().length > 0)
    .map((p) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#334155">${escapeHtml(p)}</p>`)
    .join("\n")

  const otpHtml = input.otp
    ? `<div style="margin:20px 0;padding:16px 20px;background-color:#f5f8fc;border:1px solid #cbd5e1;border-radius:10px;text-align:center;font-family:'Source Code Pro',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:8px;color:#0b1d55">${escapeHtml(input.otp)}</div>`
    : ""

  const detailsHtml = details.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:18px 0;background-color:#f5f8fc;border:1px solid #e2e8f0;border-radius:8px">${details
        .map(
          (row, index) =>
            `<tr><td style="padding:10px 14px;font-size:13px;font-weight:600;color:#64748b;width:36%;${index > 0 ? "border-top:1px solid #e2e8f0;" : ""}">${escapeHtml(row.label)}</td><td style="padding:10px 14px;font-size:13px;color:#0f172a;${index > 0 ? "border-top:1px solid #e2e8f0;" : ""}">${escapeHtml(row.value)}</td></tr>`
        )
        .join("")}</table>`
    : ""

  const quoteHtml =
    input.quote && input.quote.trim().length > 0
      ? `<div style="margin:18px 0;padding:14px 16px;background-color:#f5f8fc;border-left:4px solid #0874f9;border-radius:6px;font-size:14px;line-height:1.5;color:#1e293b">${escapeHtml(input.quote)}</div>`
      : ""

  const secondaryCtaHtml = input.secondaryCta
    ? `<a href="${escapeHtml(secondaryHref)}" style="display:inline-block;margin:8px 0 0 16px;color:#0874f9;font-size:14px;font-weight:600;text-decoration:none">${escapeHtml(input.secondaryCta.label)}</a>`
    : ""

  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:0;background-color:#f5f8fc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f5f8fc;padding:32px 16px">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
          <tr>
            <td style="background-color:#0b1d55;padding:20px 28px;color:#ffffff">
              <span style="font-size:18px;font-weight:700;letter-spacing:0.3px;color:#ffffff">LinkCraft</span>
            </td>
          </tr>
          <tr>
            <td style="padding:28px">
              ${badgeHtml}
              <h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;font-weight:700;color:#0b1d55">${escapeHtml(input.heading)}</h1>
              ${paragraphsHtml}
              ${otpHtml}
              ${detailsHtml}
              ${quoteHtml}
              <div style="margin:24px 0 4px">
                <a href="${escapeHtml(ctaHref)}" style="display:inline-block;background-color:#0874f9;color:#ffffff;padding:12px 24px;border-radius:8px;font-size:14px;font-weight:600;text-decoration:none">${escapeHtml(input.cta.label)}</a>${secondaryCtaHtml}
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.5;color:#64748b">
              <p style="margin:0 0 6px">${escapeHtml(input.footerNote)}</p>
              <p style="margin:0;word-break:break-all">Button not working? Open: <a href="${escapeHtml(ctaHref)}" style="color:#0874f9;text-decoration:underline">${escapeHtml(ctaHref)}</a></p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`

  const textLines: string[] = ["LinkCraft"]
  if (input.badge) textLines.push(`[${input.badge.label}]`)
  textLines.push("", input.heading, "")
  for (const paragraph of input.paragraphs) {
    if (paragraph.trim().length > 0) textLines.push(paragraph)
  }
  if (input.otp) {
    textLines.push("", `Verification code: ${input.otp}`)
  }
  if (details.length > 0) {
    textLines.push("")
    for (const row of details) {
      textLines.push(`${row.label}: ${row.value}`)
    }
  }
  if (input.quote && input.quote.trim().length > 0) {
    textLines.push("", `> ${input.quote}`)
  }
  textLines.push("", `${input.cta.label}: ${ctaHref}`)
  if (input.secondaryCta) {
    textLines.push(`${input.secondaryCta.label}: ${secondaryHref}`)
  }
  textLines.push("", input.footerNote)

  return {
    subject,
    html,
    text: textLines.join("\n"),
  }
}

export function verificationOtpEmail(params: {
  name: string
  otp: string
  link: string
}): RenderedEmail {
  const displayName = params.name.trim()
  return renderLayout({
    subject: `Your LinkCraft verification code: ${params.otp}`,
    badge: { label: "Email Verification", tone: "info" },
    heading: displayName ? `Welcome to LinkCraft, ${displayName}` : "Welcome to LinkCraft",
    paragraphs: [
      "Enter this 6-digit verification code to verify your email address and finish creating your account:",
    ],
    otp: params.otp,
    details: [{ label: "Expires in", value: "10 minutes" }],
    cta: { label: "Enter code on LinkCraft", url: params.link },
    footerNote: "This code expires in 10 minutes. Never share it with anyone.",
  })
}

export function welcomeEmail(params: {
  name: string
  rolesText: string
  dashboardUrl: string
  exploreUrl: string
}): RenderedEmail {
  const displayName = params.name.trim() || "there"
  return renderLayout({
    subject: `Welcome to LinkCraft, ${displayName}`,
    badge: { label: "Account Verified", tone: "success" },
    heading: `You're ready to build, ${displayName}`,
    paragraphs: [
      "Your email has been verified and your LinkCraft workspace is ready.",
      "Complete your profile or explore open roles, projects, and creative events across LinkCraft.",
    ],
    details: [{ label: "Active role(s)", value: params.rolesText.trim() || "Member" }],
    cta: { label: "Open dashboard", url: params.dashboardUrl },
    secondaryCta: { label: "Explore LinkCraft", url: params.exploreUrl },
    footerNote: "You received this email because you verified your LinkCraft account.",
  })
}

export function passwordResetEmail(params: { link: string }): RenderedEmail {
  return renderLayout({
    subject: "Reset your LinkCraft password",
    badge: { label: "Password Reset", tone: "info" },
    heading: "Reset your password",
    paragraphs: [
      "We received a request to reset your LinkCraft account password. Use the button below to choose a new password.",
    ],
    details: [{ label: "Link expires", value: "1 hour" }],
    cta: { label: "Reset password", url: params.link },
    footerNote: "This link expires in 1 hour. If you did not ask for it, you can safely ignore this email.",
  })
}

export function passwordChangedEmail(params: {
  name: string
  resetUrl: string
}): RenderedEmail {
  const displayName = params.name.trim() || "there"
  return renderLayout({
    subject: "Your LinkCraft password was changed",
    badge: { label: "Security Notice", tone: "warning" },
    heading: "Password updated",
    paragraphs: [
      `Hi ${displayName}, the password for your LinkCraft account was recently changed.`,
      "If this was you, no further action is needed. If you did not make this change, reset your password immediately.",
    ],
    cta: { label: "Reset password", url: params.resetUrl },
    footerNote: "You received this security notice because your LinkCraft password changed.",
  })
}

export function applicationReceivedEmail(params: {
  ownerName: string
  applicantName: string
  title: string
  roleName?: string
  note?: string
  link: string
}): RenderedEmail {
  const owner = params.ownerName.trim() || "there"
  const subject = params.roleName
    ? `New application for ${params.roleName} · ${params.title}`
    : `New application for ${params.title}`
  const summary = params.roleName
    ? `${params.applicantName} applied for the ${params.roleName} role on ${params.title}.`
    : `${params.applicantName} applied to ${params.title}.`

  return renderLayout({
    subject,
    badge: { label: "New Application", tone: "info" },
    heading: `Hi ${owner}, you have a new applicant`,
    paragraphs: [summary],
    details: [
      { label: "Applicant", value: params.applicantName },
      { label: "Listing / Event", value: params.title },
      ...(params.roleName ? [{ label: "Role", value: params.roleName }] : []),
    ],
    quote: params.note,
    cta: { label: "Review application", url: params.link },
    footerNote: "You received this email because you manage this opportunity on LinkCraft.",
  })
}

export function applicationStatusEmail(params: {
  applicantName: string
  title: string
  orgName: string
  statusLabel: string
  link: string
}): RenderedEmail {
  const applicant = params.applicantName.trim() || "there"
  const normalized = params.statusLabel.trim().toLowerCase()
  const tone: BadgeTone =
    normalized === "hired" || normalized === "accepted" || normalized === "confirmed"
      ? "success"
      : normalized === "not selected" || normalized === "rejected"
        ? "neutral"
        : "info"
  const orgSuffix = params.orgName.trim() ? ` at ${params.orgName.trim()}` : ""

  return renderLayout({
    subject: `Application update: ${params.title}`,
    badge: { label: params.statusLabel, tone },
    heading: "Your application status changed",
    paragraphs: [
      `Hi ${applicant}, your application for ${params.title}${orgSuffix} was ${params.statusLabel}.`,
    ],
    details: [
      { label: "Opportunity", value: params.title },
      ...(params.orgName.trim() ? [{ label: "Organization", value: params.orgName }] : []),
      { label: "Status", value: params.statusLabel },
    ],
    cta: { label: "View application", url: params.link },
    footerNote: "You received this email because of activity on your LinkCraft application.",
  })
}

type EventRegStatus = "registered" | "waitlist" | "promoted" | "cancelled"

const EVENT_REG_COPY: Record<
  EventRegStatus,
  {
    badgeLabel: string
    tone: BadgeTone
    subjectPrefix: string
    heading: (eventTitle: string) => string
    body: (attendee: string, eventTitle: string) => string
  }
> = {
  registered: {
    badgeLabel: "Registered",
    tone: "success",
    subjectPrefix: "Registration confirmed",
    heading: (eventTitle) => `You're registered for ${eventTitle}`,
    body: (attendee, eventTitle) =>
      `Hi ${attendee}, your seat for ${eventTitle} is confirmed. We look forward to seeing you there.`,
  },
  waitlist: {
    badgeLabel: "Waitlisted",
    tone: "warning",
    subjectPrefix: "Added to waitlist",
    heading: (eventTitle) => `You're on the waitlist for ${eventTitle}`,
    body: (attendee, eventTitle) =>
      `Hi ${attendee}, ${eventTitle} is currently full. You are on the waitlist and we will email you if a seat opens.`,
  },
  promoted: {
    badgeLabel: "Spot Confirmed",
    tone: "success",
    subjectPrefix: "Seat opened",
    heading: (eventTitle) => `You're off the waitlist for ${eventTitle}`,
    body: (attendee, eventTitle) =>
      `Hi ${attendee}, a seat opened up and your waitlist registration for ${eventTitle} is now confirmed.`,
  },
  cancelled: {
    badgeLabel: "Registration Cancelled",
    tone: "danger",
    subjectPrefix: "Registration cancelled",
    heading: (eventTitle) => `Registration cancelled for ${eventTitle}`,
    body: (attendee, eventTitle) =>
      `Hi ${attendee}, your registration for ${eventTitle} has been cancelled and your spot has been released.`,
  },
}

export function eventRegistrationEmail(params: {
  attendeeName: string
  eventTitle: string
  status: EventRegStatus
  startsAtText?: string
  locationText?: string
  link: string
}): RenderedEmail {
  const attendee = params.attendeeName.trim() || "there"
  const copy = EVENT_REG_COPY[params.status]

  return renderLayout({
    subject: `${copy.subjectPrefix}: ${params.eventTitle}`,
    badge: { label: copy.badgeLabel, tone: copy.tone },
    heading: copy.heading(params.eventTitle),
    paragraphs: [copy.body(attendee, params.eventTitle)],
    details: [
      { label: "Event", value: params.eventTitle },
      { label: "Status", value: copy.badgeLabel },
      ...(params.startsAtText ? [{ label: "Date & Time", value: params.startsAtText }] : []),
      ...(params.locationText ? [{ label: "Location", value: params.locationText }] : []),
    ],
    cta: { label: "View event", url: params.link },
    footerNote: `You received this email because of your registration for ${params.eventTitle} on LinkCraft.`,
  })
}

export function eventCancelledEmail(params: {
  attendeeName: string
  eventTitle: string
  link: string
}): RenderedEmail {
  const attendee = params.attendeeName.trim() || "there"
  return renderLayout({
    subject: `Event cancelled: ${params.eventTitle}`,
    badge: { label: "Event Cancelled", tone: "danger" },
    heading: `${params.eventTitle} was cancelled`,
    paragraphs: [
      `Hi ${attendee}, the organizer has cancelled ${params.eventTitle}. Your registration is no longer active.`,
    ],
    details: [
      { label: "Event", value: params.eventTitle },
      { label: "Status", value: "Cancelled" },
    ],
    cta: { label: "View event", url: params.link },
    footerNote: `You received this email because you were registered or waitlisted for ${params.eventTitle} on LinkCraft.`,
  })
}

export function orgVerificationEmail(params: {
  orgName: string
  approved: boolean
  link: string
}): RenderedEmail {
  return renderLayout({
    subject: params.approved
      ? `${params.orgName} is now verified on LinkCraft`
      : `Verification update for ${params.orgName}`,
    badge: {
      label: params.approved ? "Verified" : "Not Approved",
      tone: params.approved ? "success" : "warning",
    },
    heading: params.approved
      ? `${params.orgName} is now verified`
      : `Verification for ${params.orgName} was not approved`,
    paragraphs: [
      params.approved
        ? `Great news! ${params.orgName} has been verified by the LinkCraft moderation team. Your verified badge is now shown on your public page.`
        : `Your verification review for ${params.orgName} was not approved. Please review your organization details and resubmit when ready.`,
    ],
    details: [
      { label: "Organization", value: params.orgName },
      { label: "Verification", value: params.approved ? "Verified" : "Not approved" },
    ],
    cta: { label: "Open organization profile", url: params.link },
    footerNote: `You received this email because you manage ${params.orgName} on LinkCraft.`,
  })
}

export function newMessageEmail(params: {
  recipientName: string
  senderName: string
  subjectTitle: string
  preview: string
  link: string
}): RenderedEmail {
  const recipient = params.recipientName.trim() || "there"
  return renderLayout({
    subject: `New message from ${params.senderName}`,
    badge: { label: "New Message", tone: "info" },
    heading: `Message from ${params.senderName}`,
    paragraphs: [
      `Hi ${recipient}, ${params.senderName} sent you a message about ${params.subjectTitle}.`,
    ],
    details: [
      { label: "From", value: params.senderName },
      { label: "Conversation", value: params.subjectTitle },
    ],
    quote: params.preview,
    cta: { label: "Reply on LinkCraft", url: params.link },
    footerNote: "You received this email because of an active conversation on LinkCraft.",
  })
}

export function projectInviteEmail(params: {
  recipientName: string
  orgName: string
  listingTitle: string
  note?: string
  link: string
}): RenderedEmail {
  const recipient = params.recipientName.trim() || "there"
  const note = params.note?.trim()
  return renderLayout({
    subject: `${params.orgName} invited you to apply: ${params.listingTitle}`,
    badge: { label: "Project Invite", tone: "info" },
    heading: `Invitation from ${params.orgName}`,
    paragraphs: [
      `Hi ${recipient}, ${params.orgName} invited you to send a proposal for ${params.listingTitle}.`,
    ],
    details: [
      { label: "Company", value: params.orgName },
      { label: "Opportunity", value: params.listingTitle },
    ],
    quote: note,
    cta: { label: "View project & apply", url: params.link },
    footerNote: "You received this email because your LinkCraft profile is listed in the Freelancers directory.",
  })
}

export function noticeEmail(params: {
  subject: string
  heading: string
  body: string
  actionLabel?: string
  link: string
}): RenderedEmail {
  return renderLayout({
    subject: params.subject,
    badge: { label: "Notification", tone: "info" },
    heading: params.heading,
    paragraphs: [params.body],
    cta: { label: params.actionLabel?.trim() || "Open LinkCraft", url: params.link },
    footerNote: "You get this email because of activity on your LinkCraft account.",
  })
}
