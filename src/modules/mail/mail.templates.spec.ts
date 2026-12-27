import {
  applicationReceivedEmail,
  applicationStatusEmail,
  escapeHtml,
  eventCancelledEmail,
  eventRegistrationEmail,
  newMessageEmail,
  noticeEmail,
  orgVerificationEmail,
  passwordChangedEmail,
  passwordResetEmail,
  projectInviteEmail,
  verificationOtpEmail,
  welcomeEmail,
} from "./mail.templates"

const XSS_PAYLOAD = '<script>window.__xss=1</script>&"quoted"'

describe("mail templates", () => {
  it("escapes HTML special characters", () => {
    expect(escapeHtml(`<div class="a">'&</div>`)).toBe(
      "&#60;div class=&#34;a&#34;&#62;&#39;&#38;&#60;/div&#62;"
    )
  })

  it("renders verificationOtpEmail with branding, OTP, link, plain text, and escaping", () => {
    const email = verificationOtpEmail({
      name: `Meera ${XSS_PAYLOAD}`,
      otp: "482910",
      link: "https://app.linkcraft.dev/verify-email?email=meera%40example.com",
    })

    expect(email.subject).toContain("482910")
    expect(email.html).toContain("#0b1d55")
    expect(email.html).toContain("#0874f9")
    expect(email.html).toContain("#f5f8fc")
    expect(email.html).toContain("#ffffff")
    expect(email.html).toContain("482910")
    expect(email.html).toContain("https://app.linkcraft.dev/verify-email?email=meera%40example.com")
    expect(email.html).not.toContain("<script>")
    expect(email.html).toContain("&#60;script&#62;")
    expect(email.text).toContain("482910")
    expect(email.text).toContain("https://app.linkcraft.dev/verify-email?email=meera%40example.com")
    expect(email.text).toContain("Meera")
  })

  it("renders welcomeEmail with roles and both URLs while escaping HTML", () => {
    const email = welcomeEmail({
      name: XSS_PAYLOAD,
      rolesText: `Freelancer, ${XSS_PAYLOAD}`,
      dashboardUrl: "https://app.linkcraft.dev/dashboard/freelancer",
      exploreUrl: "https://app.linkcraft.dev/explore",
    })

    expect(email.subject).toContain("Welcome to LinkCraft")
    expect(email.html).toContain("https://app.linkcraft.dev/dashboard/freelancer")
    expect(email.html).toContain("https://app.linkcraft.dev/explore")
    expect(email.html).toContain("Freelancer")
    expect(email.html).not.toContain("<script>")
    expect(email.text).toContain("https://app.linkcraft.dev/dashboard/freelancer")
    expect(email.text).toContain("https://app.linkcraft.dev/explore")
    expect(email.text).toContain("Freelancer")
  })

  it("renders passwordResetEmail and sanitizes unsafe href schemes", () => {
    const safe = passwordResetEmail({ link: "https://app.linkcraft.dev/reset-password?token=tok123" })
    expect(safe.subject).toBe("Reset your LinkCraft password")
    expect(safe.html).toContain("https://app.linkcraft.dev/reset-password?token=tok123")
    expect(safe.text).toContain("https://app.linkcraft.dev/reset-password?token=tok123")

    const unsafe = passwordResetEmail({ link: "javascript:void(0)" })
    expect(unsafe.html).not.toContain("javascript:")
  })

  it("renders passwordChangedEmail with name, resetUrl, and escaping", () => {
    const email = passwordChangedEmail({
      name: XSS_PAYLOAD,
      resetUrl: "https://app.linkcraft.dev/reset",
    })

    expect(email.subject).toBe("Your LinkCraft password was changed")
    expect(email.html).toContain("https://app.linkcraft.dev/reset")
    expect(email.html).not.toContain("<script>")
    expect(email.text).toContain("https://app.linkcraft.dev/reset")
  })

  it("renders applicationReceivedEmail with optional roleName and note, escaping XSS", () => {
    const withDetails = applicationReceivedEmail({
      ownerName: `Owner ${XSS_PAYLOAD}`,
      applicantName: `Applicant ${XSS_PAYLOAD}`,
      title: `Summit ${XSS_PAYLOAD}`,
      roleName: `Stage Lead ${XSS_PAYLOAD}`,
      note: `Available all weekend ${XSS_PAYLOAD}`,
      link: "https://app.linkcraft.dev/dashboard/organizer/applications",
    })

    expect(withDetails.subject).toContain("Stage Lead")
    expect(withDetails.html).toContain("https://app.linkcraft.dev/dashboard/organizer/applications")
    expect(withDetails.html).not.toContain("<script>")
    expect(withDetails.text).toContain("Stage Lead")
    expect(withDetails.text).toContain("Available all weekend")
    expect(withDetails.text).toContain("https://app.linkcraft.dev/dashboard/organizer/applications")

    const withoutOptionals = applicationReceivedEmail({
      ownerName: "Acme",
      applicantName: "Meera",
      title: "Senior Designer",
      link: "https://app.linkcraft.dev/dashboard/company/applications",
    })
    expect(withoutOptionals.subject).toBe("New application for Senior Designer")
    expect(withoutOptionals.text).not.toContain("Role:")
  })

  it("renders applicationStatusEmail with status details and escaping", () => {
    const email = applicationStatusEmail({
      applicantName: XSS_PAYLOAD,
      title: `Product Designer ${XSS_PAYLOAD}`,
      orgName: `Acme Studio ${XSS_PAYLOAD}`,
      statusLabel: `shortlisted ${XSS_PAYLOAD}`,
      link: "https://app.linkcraft.dev/dashboard/member/applications",
    })

    expect(email.subject).toContain("Application update:")
    expect(email.html).toContain("https://app.linkcraft.dev/dashboard/member/applications")
    expect(email.html).not.toContain("<script>")
    expect(email.text).toContain("Acme Studio")
    expect(email.text).toContain("shortlisted")
    expect(email.text).toContain("https://app.linkcraft.dev/dashboard/member/applications")
  })

  it("renders distinct copy and badges for all 4 eventRegistrationEmail statuses", () => {
    const statuses = ["registered", "waitlist", "promoted", "cancelled"] as const
    const rendered = statuses.map((status) =>
      eventRegistrationEmail({
        attendeeName: `Guest ${XSS_PAYLOAD}`,
        eventTitle: `Design Meetup ${XSS_PAYLOAD}`,
        status,
        startsAtText: `May 10, 2026, 10:00 AM UTC ${XSS_PAYLOAD}`,
        locationText: `Studio Hall, Pune ${XSS_PAYLOAD}`,
        link: "https://app.linkcraft.dev/events/design-meetup",
      })
    )

    const subjects = new Set(rendered.map((item) => item.subject))
    expect(subjects.size).toBe(4)

    expect(rendered[0].html).toContain("Registered")
    expect(rendered[1].html).toContain("Waitlisted")
    expect(rendered[2].html).toContain("Spot Confirmed")
    expect(rendered[3].html).toContain("Registration Cancelled")

    for (const item of rendered) {
      expect(item.html).not.toContain("<script>")
      expect(item.html).toContain("https://app.linkcraft.dev/events/design-meetup")
      expect(item.text).toContain("Design Meetup")
      expect(item.text).toContain("May 10, 2026, 10:00 AM UTC")
      expect(item.text).toContain("Studio Hall, Pune")
      expect(item.text).toContain("https://app.linkcraft.dev/events/design-meetup")
    }
  })

  it("renders eventCancelledEmail with link, plain text, and escaping", () => {
    const email = eventCancelledEmail({
      attendeeName: XSS_PAYLOAD,
      eventTitle: `Cancelled Conf ${XSS_PAYLOAD}`,
      link: "https://app.linkcraft.dev/events/cancelled-conf",
    })

    expect(email.subject).toContain("Event cancelled:")
    expect(email.html).toContain("Event Cancelled")
    expect(email.html).toContain("https://app.linkcraft.dev/events/cancelled-conf")
    expect(email.html).not.toContain("<script>")
    expect(email.text).toContain("Cancelled Conf")
    expect(email.text).toContain("https://app.linkcraft.dev/events/cancelled-conf")
  })

  it("renders orgVerificationEmail for both approved and rejected decisions", () => {
    const approved = orgVerificationEmail({
      orgName: `Acme Studio ${XSS_PAYLOAD}`,
      approved: true,
      link: "https://app.linkcraft.dev/dashboard/company/profile",
    })
    const rejected = orgVerificationEmail({
      orgName: `Acme Studio ${XSS_PAYLOAD}`,
      approved: false,
      link: "https://app.linkcraft.dev/dashboard/company/profile",
    })

    expect(approved.subject).not.toBe(rejected.subject)
    expect(approved.html).toContain("Verified")
    expect(rejected.html).toContain("Not Approved")
    expect(approved.html).not.toContain("<script>")
    expect(rejected.html).not.toContain("<script>")
    expect(approved.text).toContain("https://app.linkcraft.dev/dashboard/company/profile")
    expect(rejected.text).toContain("https://app.linkcraft.dev/dashboard/company/profile")
  })

  it("renders newMessageEmail with preview, subjectTitle, link, and escaping", () => {
    const email = newMessageEmail({
      recipientName: XSS_PAYLOAD,
      senderName: `Acme Owner ${XSS_PAYLOAD}`,
      subjectTitle: `Brand Designer ${XSS_PAYLOAD}`,
      preview: `Hello there ${XSS_PAYLOAD}`,
      link: "https://app.linkcraft.dev/dashboard/member/messages",
    })

    expect(email.subject).toContain("New message from Acme Owner")
    expect(email.html).toContain("https://app.linkcraft.dev/dashboard/member/messages")
    expect(email.html).not.toContain("<script>")
    expect(email.text).toContain("Hello there")
    expect(email.text).toContain("Brand Designer")
    expect(email.text).toContain("https://app.linkcraft.dev/dashboard/member/messages")
  })

  it("renders noticeEmail with custom action label, default action label, and subject header sanitization", () => {
    const custom = noticeEmail({
      subject: `Heads up\r\nBcc: evil@example.com ${XSS_PAYLOAD}`,
      heading: `Notice Heading ${XSS_PAYLOAD}`,
      body: `Notice Body ${XSS_PAYLOAD}`,
      actionLabel: `Inspect Now ${XSS_PAYLOAD}`,
      link: "https://app.linkcraft.dev/dashboard",
    })

    expect(custom.subject).not.toContain("\r")
    expect(custom.subject).not.toContain("\n")
    expect(custom.html).toContain("Inspect Now")
    expect(custom.html).not.toContain("<script>")
    expect(custom.text).toContain(`Inspect Now ${XSS_PAYLOAD}: https://app.linkcraft.dev/dashboard`)

    const fallback = noticeEmail({
      subject: "Simple alert",
      heading: "Simple alert",
      body: "Something happened.",
      link: "https://app.linkcraft.dev/dashboard",
    })
    expect(fallback.html).toContain("Open LinkCraft")
    expect(fallback.text).toContain("Open LinkCraft: https://app.linkcraft.dev/dashboard")
  })

  it("renders projectInviteEmail with org, listing, note, link, and escaping", () => {
    const email = projectInviteEmail({
      recipientName: `Fay ${XSS_PAYLOAD}`,
      orgName: `Acme Studio ${XSS_PAYLOAD}`,
      listingTitle: `Brand refresh ${XSS_PAYLOAD}`,
      note: `Loved your typography work ${XSS_PAYLOAD}`,
      link: "https://app.linkcraft.dev/opportunities/123",
    })

    expect(email.subject).toContain("invited you to apply: Brand refresh")
    expect(email.html).toContain("https://app.linkcraft.dev/opportunities/123")
    expect(email.html).not.toContain("<script>")
    expect(email.text).toContain("Loved your typography work")
    expect(email.text).toContain("https://app.linkcraft.dev/opportunities/123")
  })
})
