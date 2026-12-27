process.env.NODE_ENV = "test"
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/linkcraft_domain_e2e"
process.env.JWT_ACCESS_SECRET = "e2e-access-secret-at-least-32-characters"
process.env.JWT_REFRESH_SECRET = "e2e-refresh-secret-at-least-32-characters"
process.env.GOOGLE_CLIENT_ID = "e2e-google-client-id"
process.env.GOOGLE_CLIENT_SECRET = "e2e-google-client-secret"
process.env.GOOGLE_CALLBACK_URL = "http://localhost:4000/api/auth/google/callback"
process.env.FRONTEND_URL = "http://localhost:3000"
process.env.ALLOWED_ORIGINS = "http://localhost:3000,http://127.0.0.1:3000"
process.env.BCRYPT_ROUNDS = "4"

import { getConnectionToken } from "@nestjs/mongoose"
import type { NestExpressApplication } from "@nestjs/platform-express"
import { Test } from "@nestjs/testing"
import { Connection } from "mongoose"
import request from "supertest"

import { AppModule } from "../src/app.module"
import { setupApp } from "../src/app.setup"
import { MailService } from "../src/modules/mail/mail.service"
import { UsersRepository } from "../src/modules/users/users.repository"

const tokens = new Map<string, string>()
const notices: { to: string; subject: string; kind?: string }[] = []
const mailStub = {
  sendVerificationEmail: async (email: string, _name: string, token: string) => {
    tokens.set(email, token)
  },
  sendWelcomeEmail: async (to: string, name: string) => {
    notices.push({ to, subject: `Welcome to LinkCraft, ${name}`, kind: "welcome" })
  },
  sendPasswordResetEmail: async (to: string) => {
    notices.push({ to, subject: "Reset your LinkCraft password", kind: "password-reset" })
  },
  sendPasswordChangedEmail: async (to: string) => {
    notices.push({ to, subject: "Your LinkCraft password was changed", kind: "password-changed" })
  },
  sendApplicationReceivedEmail: async (
    to: string,
    _ownerName: string,
    _applicantName: string,
    title: string,
    _path: string,
    roleName?: string
  ) => {
    notices.push({
      to,
      subject: roleName ? `New application for ${roleName} · ${title}` : `New application for ${title}`,
      kind: "application-received",
    })
  },
  sendApplicationStatusEmail: async (
    to: string,
    _applicantName: string,
    title: string,
    _orgName: string,
    statusLabel: string
  ) => {
    notices.push({
      to,
      subject: `Application update: ${title} (${statusLabel})`,
      kind: "application-status",
    })
  },
  sendEventRegistrationEmail: async (
    to: string,
    _attendeeName: string,
    eventTitle: string,
    status: string
  ) => {
    notices.push({ to, subject: `${status}: ${eventTitle}`, kind: `event-${status}` })
  },
  sendEventCancelledEmail: async (to: string, _attendeeName: string, eventTitle: string) => {
    notices.push({ to, subject: `Event cancelled: ${eventTitle}`, kind: "event-cancelled" })
  },
  sendOrgVerificationEmail: async (
    to: string,
    orgName: string,
    _kind: string,
    approved: boolean
  ) => {
    notices.push({
      to,
      subject: approved ? `${orgName} is now verified` : `Verification update for ${orgName}`,
      kind: "org-verification",
    })
  },
  sendNewMessageEmail: async (to: string, _recipientName: string, senderName: string) => {
    notices.push({ to, subject: `New message from ${senderName}`, kind: "new-message" })
  },
  sendProjectInviteEmail: async (to: string, _recipientName: string, orgName: string, listingTitle: string) => {
    notices.push({ to, subject: `${orgName} invited you to apply: ${listingTitle}`, kind: "project-invite" })
  },
  sendNotice: async (to: string, subject: string) => {
    notices.push({ to, subject, kind: "notice" })
  },
}

type Agent = ReturnType<typeof request.agent>

// Business flows end to end: profiles, orgs, listings, applications and status rules, messages, saves, events/registrations and admin moderation.
describe("Domain flows (e2e)", () => {
  let app: NestExpressApplication
  let server: ReturnType<NestExpressApplication["getHttpServer"]>
  let users: UsersRepository

  async function account(name: string, roles: string[]): Promise<{ agent: Agent; id: string; email: string }> {
    const email = `${name.toLowerCase().replace(/\W/g, "")}@example.com`
    await request(server).post("/api/auth/sign-up").send({ name, email, password: "Str0ng!Pass", roles }).expect(201)
    await request(server)
      .post("/api/auth/verify-email")
      .send({ email, otp: tokens.get(email) })
      .expect(200)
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
    users = app.get(UsersRepository)
  })

  afterAll(async () => {
    await app.get<Connection>(getConnectionToken()).dropDatabase()
    await app.close()
  })

  let company: Awaited<ReturnType<typeof account>>
  let member: Awaited<ReturnType<typeof account>>
  let stranger: Awaited<ReturnType<typeof account>>
  let listingId = ""
  let applicationId = ""

  it("profiles: created on first read, completeness rises, freelancer list is public", async () => {
    member = await account("Meera Member", ["member"])
    await member.agent.post("/api/me/roles").send({ role: "freelancer" }).expect(200)
    const first = await member.agent.get("/api/profiles/me").expect(200)
    expect(first.body.data.completeness).toBe(0)

    await member.agent
      .patch("/api/profiles/me")
      .send({ headline: "Brand designer", about: "I design", category: "Design", skills: ["Figma"], city: "Pune" })
      .expect(200)
    const mine = await member.agent.get("/api/profiles/me").expect(200)
    expect(mine.body.data.completeness).toBeGreaterThan(0)

    const list = await request(server).get("/api/freelancers?q=figma").expect(200)
    expect(list.body.data.total).toBe(1)
    expect(JSON.stringify(list.body)).not.toContain("meeramember@example.com")
    await request(server).get(`/api/freelancers/${mine.body.data.slug}`).expect(200)
  })

  it("requires the role to create a company page and rejects unknown fields", async () => {
    stranger = await account("Sam Stranger", ["member"])
    await stranger.agent
      .post("/api/orgs/me")
      .send({ kind: "company", name: "Nope Inc" })
      .expect(403)
    await stranger.agent.post("/api/me/roles").send({ role: "admin" }).expect(400)
  })

  it("company posts a listing that is searchable and shows on its public page", async () => {
    company = await account("Acme Owner", ["company"])
    await company.agent
      .post("/api/listings")
      .send({ type: "job", title: "X", description: "d", mode: "remote", category: "Design" })
      .expect(403)

    const org = await company.agent
      .post("/api/orgs/me")
      .send({ kind: "company", name: "Acme Studio", about: "We make things", website: "https://acme.example" })
      .expect(201)
    await company.agent.post("/api/orgs/me").send({ kind: "company", name: "Acme Two" }).expect(409)

    const created = await company.agent
      .post("/api/listings")
      .send({ type: "job", title: "Senior Designer", description: "Design things", mode: "remote", level: "senior", category: "Design", city: "Pune" })
      .expect(201)
    listingId = created.body.data.id

    const hit = await request(server).get("/api/listings?q=design&mode=remote").expect(200)
    expect(hit.body.data.items.map((l: { id: string }) => l.id)).toContain(listingId)
    const miss = await request(server).get("/api/listings?mode=on-site").expect(200)
    expect(miss.body.data.total).toBe(0)

    const page = await request(server).get(`/api/companies/${org.body.data.slug}`).expect(200)
    expect(page.body.data.listings).toHaveLength(1)
  })

  it("applicant applies once, owner cannot apply, only owner moves status", async () => {
    await company.agent.post(`/api/listings/${listingId}/applications`).send({}).expect(403)

    const applied = await member.agent
      .post(`/api/listings/${listingId}/applications`)
      .send({ note: "Hire me", links: ["https://me.example"] })
      .expect(201)
    applicationId = applied.body.data.id
    expect(applied.body.data.status).toBe("applied")
    expect(notices.some((n) => n.to === company.email && n.kind === "application-received")).toBe(true)
    await member.agent.post(`/api/listings/${listingId}/applications`).send({}).expect(409)

    await member.agent.patch(`/api/applications/${applicationId}/status`).send({ status: "shortlisted" }).expect(403)
    await stranger.agent.patch(`/api/applications/${applicationId}/status`).send({ status: "shortlisted" }).expect(403)

    const moved = await company.agent
      .patch(`/api/applications/${applicationId}/status`)
      .send({ status: "shortlisted" })
      .expect(200)
    expect(moved.body.data.history.map((h: { status: string }) => h.status)).toEqual(["applied", "shortlisted"])
    expect(notices.some((n) => n.to === member.email && n.kind === "application-status")).toBe(true)

    const alerts = await member.agent.get("/api/me/notifications").expect(200)
    expect(alerts.body.data.unread).toBeGreaterThan(0)

    const received = await company.agent.get("/api/me/received-applications").expect(200)
    expect(received.body.data.total).toBe(1)
    const mine = await member.agent.get("/api/me/applications?status=shortlisted").expect(200)
    expect(mine.body.data.total).toBe(1)
  })

  it("PATCH only changes the fields that were sent", async () => {
    await company.agent.patch(`/api/listings/${listingId}`).send({ title: "Lead Designer" }).expect(200)
    const after = await request(server).get(`/api/listings/${listingId}`).expect(200)
    expect(after.body.data).toMatchObject({ title: "Lead Designer", level: "senior", city: "Pune" })
    await stranger.agent.patch(`/api/listings/${listingId}`).send({ title: "Hijack" }).expect(403)
  })

  it("final states never change and withdraw only works for the applicant", async () => {
    await company.agent.patch(`/api/applications/${applicationId}/status`).send({ status: "hired" }).expect(200)
    await company.agent.patch(`/api/applications/${applicationId}/status`).send({ status: "rejected" }).expect(409)
    await member.agent.post(`/api/applications/${applicationId}/withdraw`).expect(409)
    await company.agent.post(`/api/applications/${applicationId}/withdraw`).expect(403)
  })

  it("messages stay between the two sides of an application", async () => {
    await stranger.agent.get(`/api/applications/${applicationId}/messages`).expect(403)
    await stranger.agent.post(`/api/applications/${applicationId}/messages`).send({ text: "spam" }).expect(403)
    await company.agent.post(`/api/applications/${applicationId}/messages`).send({ text: "Welcome aboard" }).expect(201)
    expect(notices.some((n) => n.to === member.email && n.kind === "new-message")).toBe(true)
    const thread = await member.agent.get(`/api/applications/${applicationId}/messages`).expect(200)
    expect(thread.body.data).toHaveLength(1)
    expect(thread.body.data[0]).toMatchObject({ fromMe: false, text: "Welcome aboard" })
    const threads = await member.agent.get("/api/me/threads").expect(200)
    expect(threads.body.data[0].lastMessage).toBe("Welcome aboard")
  })

  it("saves toggle and list with titles", async () => {
    await member.agent.post("/api/saves").send({ targetType: "listing", targetId: listingId }).expect(200)
    await member.agent.post("/api/saves").send({ targetType: "listing", targetId: listingId }).expect(200)
    const saved = await member.agent.get("/api/me/saves").expect(200)
    expect(saved.body.data).toHaveLength(1)
    expect(saved.body.data[0].title).toBe("Lead Designer")
    await member.agent.delete(`/api/saves?targetType=listing&targetId=${listingId}`).expect(200)
    expect((await member.agent.get("/api/me/saves")).body.data).toHaveLength(0)
  })

  it("events: publish, seat-safe registration with waitlist, staff roles fill up", async () => {
    const organizer = await account("Olive Organizer", ["organizer"])
    await organizer.agent.post("/api/orgs/me").send({ kind: "organizer", name: "Olive Events" }).expect(201)
    const event = await organizer.agent
      .post("/api/events")
      .send({
        title: "Design Meetup",
        about: "Talks",
        startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        mode: "on-site",
        category: "Design",
        capacity: 2,
        city: "Pune",
        staffRoles: [{ role: "Volunteer", slots: 1 }],
      })
      .expect(201)
    const { id, slug } = event.body.data
    await organizer.agent.patch(`/api/events/${id}`).send({ title: "Design Meetup 2" }).expect(200)
    const mine = await organizer.agent.get("/api/me/events").expect(200)
    expect(mine.body.data[0]).toMatchObject({ title: "Design Meetup 2" })
    expect(mine.body.data[0].staffRoles).toHaveLength(1)
    expect((await request(server).get(`/api/events/${slug}`)).status).toBe(404)
    await stranger.agent.post(`/api/events/${id}/publish`).expect(403)
    await organizer.agent.post(`/api/events/${id}/publish`).expect(200)

    const register = (email: string) =>
      request(server).post(`/api/events/${id}/registrations`).send({ name: "Guest", email })
    const results = await Promise.all(["a@x.com", "b@x.com", "c@x.com"].map((e) => register(e)))
    const statuses = results.map((r) => r.body.data?.status).sort()
    expect(statuses).toEqual(["registered", "registered", "waitlist"])
    await register("a@x.com").expect(409)

    const detail = await request(server).get(`/api/events/${slug}`).expect(200)
    expect(detail.body.data.registeredCount).toBe(2)
    const roster = await organizer.agent.get(`/api/events/${id}/registrations`).expect(200)
    expect(roster.body.data).toHaveLength(3)
    await member.agent.get(`/api/events/${id}/registrations`).expect(403)

    const roleId = detail.body.data.staffRoles[0].id
    const first = await member.agent.post(`/api/events/${id}/roles/${roleId}/applications`).send({}).expect(201)
    const second = await stranger.agent.post(`/api/events/${id}/roles/${roleId}/applications`).send({}).expect(201)
    await organizer.agent.patch(`/api/applications/${first.body.data.id}/status`).send({ status: "hired" }).expect(200)
    await organizer.agent.patch(`/api/applications/${second.body.data.id}/status`).send({ status: "hired" }).expect(409)
    const after = await request(server).get(`/api/events/${slug}`).expect(200)
    expect(after.body.data.staffRoles[0].filled).toBe(1)
  })

  it("events: capacity bounds, registration cancel, and waitlist promotion", async () => {
    const organizer = await account("Walt Waitlist", ["organizer"])
    await organizer.agent.post("/api/orgs/me").send({ kind: "organizer", name: "Walt Events" }).expect(201)
    const created = await organizer.agent
      .post("/api/events")
      .send({
        title: "Waitlist Workshop",
        about: "Hands-on",
        startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        mode: "on-site",
        category: "Design",
        capacity: 2,
      })
      .expect(201)
    const { id, slug } = created.body.data
    await organizer.agent.post(`/api/events/${id}/publish`).expect(200)

    const register = (name: string, email: string) =>
      request(server).post(`/api/events/${id}/registrations`).send({ name, email }).expect(201)

    const rMember = await register("Meera", member.email)
    const rSecond = await register("Second", "second@x.com")
    const rWait1 = await register("Wait1", "w1@x.com")
    const rWait2 = await register("Wait2", "w2@x.com")
    const rWait3 = await register("Wait3", "w3@x.com")

    expect(rMember.body.data.status).toBe("registered")
    expect(rSecond.body.data.status).toBe("registered")
    expect(rWait1.body.data.status).toBe("waitlist")
    expect(rWait2.body.data.status).toBe("waitlist")
    expect(rWait3.body.data.status).toBe("waitlist")

    // Lowering capacity below registeredCount must be rejected with 400.
    await organizer.agent.patch(`/api/events/${id}`).send({ capacity: 1 }).expect(400)

    // Attendee cancels their own registration -> oldest waitlisted (w1) is promoted.
    await member.agent.post(`/api/events/${id}/registrations/cancel`).expect(200)
    // Organizer cancels second@x.com by registrationId -> next oldest waitlisted (w2) is promoted.
    await organizer.agent.post(`/api/events/${id}/registrations/${rSecond.body.data.id}/cancel`).expect(200)

    const midRoster = await organizer.agent.get(`/api/events/${id}/registrations`).expect(200)
    const byEmail = new Map(midRoster.body.data.map((r: { email: string; status: string }) => [r.email, r.status]))
    expect(byEmail.get(member.email)).toBe("cancelled")
    expect(byEmail.get("second@x.com")).toBe("cancelled")
    expect(byEmail.get("w1@x.com")).toBe("registered")
    expect(byEmail.get("w2@x.com")).toBe("registered")
    expect(byEmail.get("w3@x.com")).toBe("waitlist")

    // Raising capacity opens a new seat and promotes w3 from the waitlist.
    const raised = await organizer.agent.patch(`/api/events/${id}`).send({ capacity: 3 }).expect(200)
    expect(raised.body.data.registeredCount).toBe(3)

    const finalRoster = await organizer.agent.get(`/api/events/${id}/registrations`).expect(200)
    const w3 = finalRoster.body.data.find((r: { email: string }) => r.email === "w3@x.com")
    expect(w3.status).toBe("registered")

    const detail = await request(server).get(`/api/events/${slug}`).expect(200)
    expect(detail.body.data.registeredCount).toBe(3)
    expect(notices.some((n) => n.to === member.email && n.kind === "event-cancelled")).toBe(true)
    expect(notices.some((n) => n.to === "w1@x.com" && n.kind === "event-promoted")).toBe(true)
    expect(notices.some((n) => n.to === "w3@x.com" && n.kind === "event-promoted")).toBe(true)
  })

  it("admin: verification queue, report removal and audit trail", async () => {
    const admin = await account("Ada Admin", ["member"])
    await users.addRole(admin.id, "admin")

    await company.agent.post("/api/orgs/me/verification?kind=company").expect(200)
    await company.agent.get("/api/admin/verifications").expect(403)
    const queue = await admin.agent.get("/api/admin/verifications").expect(200)
    expect(queue.body.data).toHaveLength(1)
    await admin.agent.post(`/api/admin/orgs/${queue.body.data[0].id}/verify`).expect(200)
    const org = await company.agent.get("/api/orgs/me?kind=company").expect(200)
    expect(org.body.data.trust).toBe("verified")
    const orgAlerts = await company.agent.get("/api/me/notifications").expect(200)
    expect(orgAlerts.body.data.items[0]).toMatchObject({ link: "/dashboard/company/profile" })
    expect(notices.some((n) => n.to === company.email && n.kind === "org-verification")).toBe(true)

    await stranger.agent
      .post("/api/reports")
      .send({ targetType: "listing", targetId: "0".repeat(24), reason: "Ghost" })
      .expect(404)
    await stranger.agent.post("/api/reports").send({ targetType: "listing", targetId: listingId, reason: "Scam" }).expect(200)
    await stranger.agent.post("/api/reports").send({ targetType: "listing", targetId: listingId, reason: "Scam" }).expect(409)
    const reports = await admin.agent.get("/api/admin/reports?status=open").expect(200)
    await admin.agent
      .post(`/api/admin/reports/${reports.body.data.items[0].id}/resolve`)
      .send({ action: "remove", note: "Scam listing" })
      .expect(200)
    await request(server).get(`/api/listings/${listingId}`).expect(404)

    const audit = await admin.agent.get("/api/admin/audit").expect(200)
    expect(audit.body.data.items.map((a: { action: string }) => a.action)).toEqual(
      expect.arrayContaining(["org.verify", "report.remove"])
    )
    await member.agent.get("/api/admin/audit").expect(403)
  })

  it("cancelled events cannot be published, edited or registered for; past events take no sign-ups", async () => {
    const organizer = await account("Cora Canceller", ["organizer"])
    await organizer.agent.post("/api/orgs/me").send({ kind: "organizer", name: "Cora Events" }).expect(201)
    const body = {
      title: "Short Lived",
      about: "Talks",
      mode: "on-site",
      category: "Design",
      capacity: 5,
    }
    const make = (startsAt: Date) =>
      organizer.agent.post("/api/events").send({ ...body, startsAt: startsAt.toISOString() }).expect(201)
    const future = await make(new Date(Date.now() + 5 * 86_400_000))
    const id = future.body.data.id
    await organizer.agent.post(`/api/events/${id}/publish`).expect(200)
    await organizer.agent.post(`/api/events/${id}/cancel`).expect(200)
    await organizer.agent.post(`/api/events/${id}/cancel`).expect(409)
    await organizer.agent.post(`/api/events/${id}/publish`).expect(409)
    await organizer.agent.patch(`/api/events/${id}`).send({ title: "Zombie" }).expect(409)
    await request(server).post(`/api/events/${id}/registrations`).send({ name: "G", email: "late@x.com" }).expect(404)

    const past = await make(new Date(Date.now() - 86_400_000))
    await organizer.agent.post(`/api/events/${past.body.data.id}/publish`).expect(200)
    await request(server)
      .post(`/api/events/${past.body.data.id}/registrations`)
      .send({ name: "G", email: "late@x.com" })
      .expect(400)
  })

  it("saves and reports reject removed or unknown items", async () => {
    const owner = await account("Rita Remover", ["company"])
    await owner.agent.post("/api/orgs/me").send({ kind: "company", name: "Rita Co" }).expect(201)
    const listing = await owner.agent
      .post("/api/listings")
      .send({ type: "job", title: "Temp", description: "Short job", mode: "remote", category: "Design" })
      .expect(201)
    const target = listing.body.data.id
    await stranger.agent.post("/api/saves").send({ targetType: "listing", targetId: "1".repeat(24) }).expect(404)
    await stranger.agent.post("/api/saves").send({ targetType: "listing", targetId: target }).expect(200)

    const admin = await account("Rex Admin", ["member"])
    await users.addRole(admin.id, "admin")
    await admin.agent.post(`/api/admin/listings/${target}/remove`).expect(200)
    await stranger.agent.post("/api/saves").send({ targetType: "listing", targetId: target }).expect(404)
    await stranger.agent.post("/api/reports").send({ targetType: "listing", targetId: target, reason: "Late" }).expect(404)
    await stranger.agent.post("/api/reports").send({ targetType: "listing", targetId: "zzzzzzzzzzzzzzzzzzzzzzzz", reason: "Bad" }).expect(404)
  })

  it("notifications use matching workspace links and partial user records normalize safely", async () => {
    const freelancer = await account("Fay Freelancer", ["freelancer"])
    const project = await company.agent
      .post("/api/listings")
      .send({ type: "project", title: "Brand Refresh", description: "Update brand kit", mode: "remote", category: "Design" })
      .expect(201)
    const proposal = await freelancer.agent
      .post(`/api/listings/${project.body.data.id}/applications`)
      .send({ note: "Ready to help" })
      .expect(201)
    await company.agent.patch(`/api/applications/${proposal.body.data.id}/status`).send({ status: "shortlisted" }).expect(200)
    const freelancerAlerts = await freelancer.agent.get("/api/me/notifications").expect(200)
    expect(freelancerAlerts.body.data.items[0]).toMatchObject({ link: "/dashboard/freelancer/proposals" })

    await freelancer.agent.post(`/api/applications/${proposal.body.data.id}/withdraw`).expect(200)
    const companyAlerts = await company.agent.get("/api/me/notifications").expect(200)
    expect(companyAlerts.body.data.items[0].text).toContain("withdrew")
    expect(companyAlerts.body.data.items[0].link).toBe("/dashboard/company/applications")

    const organizer = await account("Nora Notifier", ["organizer"])
    await organizer.agent.post("/api/orgs/me").send({ kind: "organizer", name: "Nora Events" }).expect(201)
    const event = await organizer.agent
      .post("/api/events")
      .send({
        title: "Staffed Summit",
        about: "Annual summit",
        startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        mode: "on-site",
        category: "Design",
        capacity: 5,
        staffRoles: [{ role: "Host", slots: 1 }],
      })
      .expect(201)
    await organizer.agent.post(`/api/events/${event.body.data.id}/publish`).expect(200)
    const staffApp = await stranger.agent
      .post(`/api/events/${event.body.data.id}/roles/${event.body.data.staffRoles[0].id}/applications`)
      .send({})
      .expect(201)
    await stranger.agent.post(`/api/applications/${staffApp.body.data.id}/withdraw`).expect(200)
    const organizerAlerts = await organizer.agent.get("/api/me/notifications").expect(200)
    expect(organizerAlerts.body.data.items[0].text).toContain("withdrew")
    expect(organizerAlerts.body.data.items[0].link).toBe("/dashboard/organizer/applications")

    const partial = await account("Pat Partial", ["member"])
    await app
      .get<Connection>(getConnectionToken())
      .collection("users")
      .updateOne({ email: partial.email }, { $unset: { name: "" }, $set: { roles: [] } })
    const me = await partial.agent.get("/api/auth/me").expect(200)
    expect(me.body.data.name).toBe("patpartial")
    expect(me.body.data.roles).toEqual(["member"])
    const profile = await partial.agent.get("/api/profiles/me").expect(200)
    expect(profile.body.data.name).toBe("patpartial")
  })

  it("admin: lists events in every status, cancels with attendee notice, and serves stats", async () => {
    const admin = await account("Cara Canceller", ["member"])
    await users.addRole(admin.id, "admin")
    const organizer = await account("Ezra Events", ["organizer"])
    await organizer.agent.post("/api/orgs/me").send({ kind: "organizer", name: "Ezra Events" }).expect(201)
    const created = await organizer.agent
      .post("/api/events")
      .send({
        title: "Admin Cancel Day",
        about: "To be cancelled",
        startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
        mode: "remote",
        category: "Design",
        capacity: 5,
        staffRoles: [],
      })
      .expect(201)
    const id = created.body.data.id
    await organizer.agent.post(`/api/events/${id}/publish`).expect(200)
    await request(server).post(`/api/events/${id}/registrations`).send({ name: "Gia Guest", email: "gia@example.com" }).expect(201)

    const published = await admin.agent.get("/api/admin/events?status=published").expect(200)
    expect(published.body.data.items.map((e: { id: string }) => e.id)).toContain(id)

    await member.agent.post(`/api/admin/events/${id}/cancel`).expect(403)
    await admin.agent.post(`/api/admin/events/${id}/cancel`).expect(200)
    await admin.agent.post(`/api/admin/events/${id}/cancel`).expect(409)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(notices.some((n) => n.to === "gia@example.com" && n.kind === "event-cancelled")).toBe(true)
    const cancelled = await admin.agent.get("/api/admin/events?status=cancelled").expect(200)
    expect(cancelled.body.data.items.map((e: { id: string }) => e.id)).toContain(id)
    const audit = await admin.agent.get("/api/admin/audit").expect(200)
    expect(audit.body.data.items[0]).toMatchObject({ action: "event.cancel", targetId: id })

    await member.agent.get("/api/admin/stats").expect(403)
    const stats = await admin.agent.get("/api/admin/stats").expect(200)
    expect(stats.body.data.users).toBeGreaterThan(0)
    expect(stats.body.data.events.cancelled).toBeGreaterThanOrEqual(1)
    expect(Object.keys(stats.body.data.listings).sort()).toEqual(["closed", "open", "removed"])
    expect(Object.keys(stats.body.data.orgs).sort()).toEqual(["pending", "unverified", "verified"])
    expect(Object.keys(stats.body.data.reports).sort()).toEqual(["dismissed", "open", "resolved"])
  })

  it("signed-out visitors cannot use private endpoints", async () => {
    for (const path of ["/api/me/applications", "/api/me/saves", "/api/profiles/me", "/api/me/overview"]) {
      await request(server).get(path).expect(401)
    }
  })
})
