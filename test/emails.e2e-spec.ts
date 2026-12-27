process.env.NODE_ENV = "test"
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/linkcraft_emails_e2e"
process.env.JWT_ACCESS_SECRET = "e2e-access-secret-at-least-32-characters"
process.env.JWT_REFRESH_SECRET = "e2e-refresh-secret-at-least-32-characters"
process.env.GOOGLE_CLIENT_ID = "e2e-google-client-id"
process.env.GOOGLE_CLIENT_SECRET = "e2e-google-client-secret"
process.env.GOOGLE_CALLBACK_URL = "http://localhost:4000/api/auth/google/callback"
process.env.FRONTEND_URL = "http://localhost:3000"
process.env.ALLOWED_ORIGINS = "http://localhost:3000,http://127.0.0.1:3000"
process.env.BCRYPT_ROUNDS = "4"

import { getConnectionToken, getModelToken } from "@nestjs/mongoose"
import type { NestExpressApplication } from "@nestjs/platform-express"
import { Test } from "@nestjs/testing"
import { Connection, Model } from "mongoose"
import request from "supertest"

import { AppModule } from "../src/app.module"
import { setupApp } from "../src/app.setup"
import { EmailThrottleDoc, MODELS } from "../src/modules/domain/models"
import { MailService } from "../src/modules/mail/mail.service"

interface SentEmail {
  kind: string
  to: string
  detail: string
}

const otpByEmail = new Map<string, string>()
const sentEmails: SentEmail[] = []

const mailStub = {
  sendVerificationEmail: async (to: string, _name: string, otp: string) => {
    otpByEmail.set(to, otp)
    sentEmails.push({ kind: "verify", to, detail: otp })
  },
  sendWelcomeEmail: async (to: string) => {
    sentEmails.push({ kind: "welcome", to, detail: "welcome" })
  },
  sendPasswordChangedEmail: async (to: string) => {
    sentEmails.push({ kind: "password-changed", to, detail: "changed" })
  },
  sendApplicationReceivedEmail: async (to: string, _owner: string, _app: string, title: string) => {
    sentEmails.push({ kind: "application-received", to, detail: title })
  },
  sendApplicationStatusEmail: async (to: string, _app: string, title: string, _org: string, status: string) => {
    sentEmails.push({ kind: "application-status", to, detail: `${title}:${status}` })
  },
  sendNewMessageEmail: async (to: string, _recipient: string, _sender: string, title: string) => {
    sentEmails.push({ kind: "message", to, detail: title })
  },
  sendProjectInviteEmail: async (to: string, _recipient: string, org: string, title: string) => {
    sentEmails.push({ kind: "invite", to, detail: `${org}:${title}` })
  },
  sendEventRegistrationEmail: async (to: string, _name: string, title: string, status: string) => {
    sentEmails.push({ kind: "event-registration", to, detail: `${title}:${status}` })
  },
  sendEventCancelledEmail: async (to: string, _name: string, title: string) => {
    sentEmails.push({ kind: "event-cancelled", to, detail: title })
  },
  sendNotice: async (to: string, subject: string) => {
    sentEmails.push({ kind: "notice", to, detail: subject })
  },
}

type Agent = ReturnType<typeof request.agent>
type Account = { agent: Agent; id: string; email: string }

describe("Email prefs, invites, events, and message throttle (e2e)", () => {
  let app: NestExpressApplication
  let server: ReturnType<NestExpressApplication["getHttpServer"]>
  let throttles: Model<EmailThrottleDoc>

  async function account(name: string, role: string): Promise<Account> {
    const email = `${name.toLowerCase().replace(/\W/g, "")}@example.com`
    await request(server).post("/api/auth/sign-up").send({ name, email, password: "Str0ng!Pass", roles: [role] }).expect(201)
    await request(server).post("/api/auth/verify-email").send({ email, otp: otpByEmail.get(email) }).expect(200)
    const agent = request.agent(server)
    await agent.post("/api/auth/sign-in").send({ email, password: "Str0ng!Pass" }).expect(200)
    const me = await agent.get("/api/auth/me").expect(200)
    return { agent, id: me.body.data.id, email }
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue(mailStub)
      .compile()
    app = moduleRef.createNestApplication<NestExpressApplication>()
    setupApp(app)
    await app.init()
    await app.get<Connection>(getConnectionToken()).dropDatabase()
    await app.get<Connection>(getConnectionToken()).syncIndexes()
    server = app.getHttpServer()
    throttles = app.get(getModelToken(MODELS.emailThrottle))
  })

  afterAll(async () => {
    await app.get<Connection>(getConnectionToken()).dropDatabase()
    await app.close()
  })

  it("email prefs default to enabled, persist changes, and reject invalid fields", async () => {
    await request(server).get("/api/me/email-prefs").expect(401)
    await request(server).patch("/api/me/email-prefs").send({ messages: false }).expect(401)

    const user = await account("Nina Prefs", "member")
    const initial = await user.agent.get("/api/me/email-prefs").expect(200)
    expect(initial.body.data).toEqual({ applications: true, messages: true, events: true, invites: true })

    await user.agent.patch("/api/me/email-prefs").send({ messages: "nope" }).expect(400)
    const updated = await user.agent.patch("/api/me/email-prefs").send({ messages: false, invites: false }).expect(200)
    expect(updated.body.data).toEqual({ applications: true, messages: false, events: true, invites: false })

    const reloaded = await user.agent.get("/api/me/email-prefs").expect(200)
    expect(reloaded.body.data).toEqual({ applications: true, messages: false, events: true, invites: false })
  })

  it("respects email prefs on applications and keeps security emails + bell notifications active", async () => {
    const company = await account("Cora Owner", "company")
    const member = await account("Mira Applicant", "member")

    await company.agent.post("/api/orgs/me").send({ kind: "company", name: "Cora Co" }).expect(201)
    const listing = await company.agent
      .post("/api/listings")
      .send({ type: "job", title: "Staff Engineer", description: "Build APIs", mode: "remote", category: "Engineering" })
      .expect(201)

    // Disable application emails for company only; security password-changed email must still fire.
    await company.agent.patch("/api/me/email-prefs").send({ applications: false }).expect(200)
    sentEmails.length = 0

    const appRes = await member.agent
      .post(`/api/listings/${listing.body.data.id}/applications`)
      .send({ note: "Interested" })
      .expect(201)

    expect(sentEmails.filter((e) => e.to === company.email && e.kind === "application-received")).toHaveLength(0)
    const companyBell = await company.agent.get("/api/me/notifications").expect(200)
    expect(companyBell.body.data.unread).toBe(1)

    await company.agent
      .post("/api/auth/change-password")
      .send({ currentPassword: "Str0ng!Pass", newPassword: "Str0ng!Pass2" })
      .expect(200)
    expect(sentEmails.some((e) => e.to === company.email && e.kind === "password-changed")).toBe(true)

    // Member disables applications -> status email skipped, bell still created.
    await member.agent.patch("/api/me/email-prefs").send({ applications: false }).expect(200)
    sentEmails.length = 0
    await company.agent
      .patch(`/api/applications/${appRes.body.data.id}/status`)
      .send({ status: "shortlisted" })
      .expect(200)
    expect(sentEmails.filter((e) => e.to === member.email && e.kind === "application-status")).toHaveLength(0)
    const memberBell = await member.agent.get("/api/me/notifications").expect(200)
    expect(memberBell.body.data.unread).toBe(1)
  })

  it("throttles message emails per thread for 15 minutes and keeps bell alerts", async () => {
    const company = await account("Tara Hiring", "company")
    const freelancer = await account("Ravi Free", "freelancer")

    await company.agent.post("/api/orgs/me").send({ kind: "company", name: "Tara Labs" }).expect(201)
    const p1 = await company.agent
      .post("/api/listings")
      .send({ type: "project", title: "Project One", description: "One", mode: "remote", category: "Design" })
      .expect(201)
    const p2 = await company.agent
      .post("/api/listings")
      .send({ type: "project", title: "Project Two", description: "Two", mode: "remote", category: "Design" })
      .expect(201)

    const a1 = await freelancer.agent.post(`/api/listings/${p1.body.data.id}/applications`).send({}).expect(201)
    const a2 = await freelancer.agent.post(`/api/listings/${p2.body.data.id}/applications`).send({}).expect(201)

    sentEmails.length = 0
    await company.agent.post(`/api/applications/${a1.body.data.id}/messages`).send({ text: "Hi 1" }).expect(201)
    await company.agent.post(`/api/applications/${a1.body.data.id}/messages`).send({ text: "Hi 2" }).expect(201)
    await company.agent.post(`/api/applications/${a2.body.data.id}/messages`).send({ text: "Other thread" }).expect(201)

    const messageEmails = sentEmails.filter((e) => e.to === freelancer.email && e.kind === "message")
    expect(messageEmails).toHaveLength(2)
    expect(messageEmails.map((m) => m.detail)).toEqual(["Project One", "Project Two"])

    // Both messages on a1 still produce bell notifications routed to the freelancer workspace.
    const bell = await freelancer.agent.get("/api/me/notifications").expect(200)
    const msgAlerts = bell.body.data.items.filter((n: { text: string }) => n.text.startsWith("New message from"))
    expect(msgAlerts).toHaveLength(3)
    expect(msgAlerts[0].link).toBe("/dashboard/freelancer/messages")

    // Once the DB cooldown passes, the next message sends another email.
    await throttles.updateMany({ userId: freelancer.id }, { $set: { emailedAt: new Date(Date.now() - 16 * 60_000) } })
    await company.agent.post(`/api/applications/${a1.body.data.id}/messages`).send({ text: "After 15m" }).expect(201)
    expect(sentEmails.filter((e) => e.to === freelancer.email && e.kind === "message")).toHaveLength(3)

    // Turning off messages suppresses even expired cooldown threads.
    await freelancer.agent.patch("/api/me/email-prefs").send({ messages: false }).expect(200)
    await company.agent.post(`/api/applications/${a2.body.data.id}/messages`).send({ text: "Muted" }).expect(201)
    expect(sentEmails.filter((e) => e.to === freelancer.email && e.kind === "message")).toHaveLength(3)
  })

  it("respects invites and events preferences", async () => {
    const company = await account("Leo Studio", "company")
    const freelancer = await account("Zara Creative", "freelancer")
    await company.agent.post("/api/orgs/me").send({ kind: "company", name: "Leo Studio" }).expect(201)
    await freelancer.agent.patch("/api/profiles/me").send({ headline: "UI Designer" }).expect(200)
    const profile = await freelancer.agent.get("/api/profiles/me").expect(200)

    const p1 = await company.agent
      .post("/api/listings")
      .send({ type: "project", title: "App UI", description: "Screens", mode: "remote", category: "Design" })
      .expect(201)
    const p2 = await company.agent
      .post("/api/listings")
      .send({ type: "project", title: "Design System", description: "Tokens", mode: "remote", category: "Design" })
      .expect(201)

    sentEmails.length = 0
    await company.agent
      .post("/api/invites")
      .send({ listingId: p1.body.data.id, freelancerSlug: profile.body.data.slug, note: "Join us" })
      .expect(201)
    expect(sentEmails.filter((e) => e.to === freelancer.email && e.kind === "invite")).toHaveLength(1)

    await freelancer.agent.patch("/api/me/email-prefs").send({ invites: false }).expect(200)
    await company.agent
      .post("/api/invites")
      .send({ listingId: p2.body.data.id, freelancerSlug: profile.body.data.slug })
      .expect(201)
    expect(sentEmails.filter((e) => e.to === freelancer.email && e.kind === "invite")).toHaveLength(1)

    // Event preferences: organizer cancels event while one attendee opted out and one opted in.
    const organizer = await account("Omar Events", "organizer")
    await organizer.agent.post("/api/orgs/me").send({ kind: "organizer", name: "Omar Events" }).expect(201)
    const event = await organizer.agent
      .post("/api/events")
      .send({
        title: "Design Meetup",
        about: "Talks",
        startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        mode: "on-site",
        category: "Meetup",
        capacity: 5,
      })
      .expect(201)
    await organizer.agent.post(`/api/events/${event.body.data.id}/publish`).expect(200)

    await freelancer.agent.patch("/api/me/email-prefs").send({ events: false }).expect(200)
    sentEmails.length = 0

    await request(server)
      .post(`/api/events/${event.body.data.id}/registrations`)
      .send({ name: "Zara", email: freelancer.email })
      .expect(201)
    await request(server)
      .post(`/api/events/${event.body.data.id}/registrations`)
      .send({ name: "Guest", email: "guest-event@example.com" })
      .expect(201)

    // Wait a tick for void promise chains in EventsService.
    await new Promise((r) => setTimeout(r, 80))
    expect(sentEmails.filter((e) => e.to === freelancer.email && e.kind === "event-registration")).toHaveLength(0)
    expect(sentEmails.filter((e) => e.to === "guest-event@example.com" && e.kind === "event-registration")).toHaveLength(1)

    sentEmails.length = 0
    await organizer.agent.post(`/api/events/${event.body.data.id}/cancel`).expect(200)
    await new Promise((r) => setTimeout(r, 80))
    expect(sentEmails.filter((e) => e.to === freelancer.email && e.kind === "event-cancelled")).toHaveLength(0)
    expect(sentEmails.filter((e) => e.to === "guest-event@example.com" && e.kind === "event-cancelled")).toHaveLength(1)
  })
})
