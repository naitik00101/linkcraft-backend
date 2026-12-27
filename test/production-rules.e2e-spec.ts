process.env.NODE_ENV = "test"
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/linkcraft_production_rules_e2e"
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
import { AdminController } from "../src/modules/admin/admin.controller"
import { ApplicationsController } from "../src/modules/applications/applications.controller"
import { EngagementController } from "../src/modules/engagement/engagement.controller"
import { MailService } from "../src/modules/mail/mail.service"
import { UsersRepository } from "../src/modules/users/users.repository"

const otps = new Map<string, string>()
const cancelledEmails: string[] = []
const mailStub = new Proxy(
  {
    sendVerificationEmail: async (email: string, _name: string, otp: string) => {
      otps.set(email, otp)
    },
    sendEventCancelledEmail: async (email: string) => {
      cancelledEmails.push(email)
    },
  } as Record<string, unknown>,
  {
    get: (target, key) =>
      typeof key === "string" && key.startsWith("send") ? (target[key] ?? (async () => undefined)) : undefined,
  }
)

type Agent = ReturnType<typeof request.agent>

describe("Production rules (e2e)", () => {
  let app: NestExpressApplication
  let server: ReturnType<NestExpressApplication["getHttpServer"]>

  async function account(name: string, roles: string[]): Promise<Agent> {
    const email = `${name.toLowerCase().replace(/\W/g, "")}@example.com`
    await request(server).post("/api/auth/sign-up").send({ name, email, password: "Str0ng!Pass", roles }).expect(201)
    await request(server).post("/api/auth/verify-email").send({ email, otp: otps.get(email) }).expect(200)
    const agent = request.agent(server)
    await agent.post("/api/auth/sign-in").send({ email, password: "Str0ng!Pass" }).expect(200)
    return agent
  }

  const statuses = (responses: { status: number }[]) => responses.map((r) => r.status).sort()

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
  })

  afterAll(async () => {
    await app.get<Connection>(getConnectionToken()).dropDatabase()
    await app.close()
  })

  it("rate-limits apply, message and report routes", () => {
    const handlers = [
      ApplicationsController.prototype.applyToListing,
      ApplicationsController.prototype.applyToStaffRole,
      EngagementController.prototype.send,
      AdminController.prototype.report,
    ]
    for (const handler of handlers) {
      expect(Reflect.getMetadata("THROTTLER:LIMITdefault", handler)).toEqual(expect.any(Number))
    }
  })

  it("parallel duplicate applies and closes give exactly one success and one 409", async () => {
    const company = await account("Rita Company", ["company"])
    const member = await account("Mo Member", ["member"])
    await company.post("/api/orgs/me").send({ kind: "company", name: "Rules Co" }).expect(201)
    const listing = await company
      .post("/api/listings")
      .send({ type: "job", title: "Tester", description: "Test things", mode: "remote", category: "QA" })
      .expect(201)
    const id = listing.body.data.id

    const applies = await Promise.all([1, 2].map(() => member.post(`/api/listings/${id}/applications`).send({})))
    expect(statuses(applies)).toEqual([201, 409])

    const closes = await Promise.all([1, 2].map(() => company.post(`/api/listings/${id}/close`).send({})))
    expect(statuses(closes)).toEqual([200, 409])
  })

  it("parallel publish and cancel change the event status once and email attendees once", async () => {
    const organizer = await account("Ola Organizer", ["organizer"])
    await organizer.post("/api/orgs/me").send({ kind: "organizer", name: "Rules Events" }).expect(201)
    const event = await organizer
      .post("/api/events")
      .send({
        title: "Rules Meetup",
        about: "Talks",
        startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        mode: "remote",
        category: "Tech",
        capacity: 5,
      })
      .expect(201)
    const id = event.body.data.id

    const publishes = await Promise.all([1, 2].map(() => organizer.post(`/api/events/${id}/publish`)))
    expect(statuses(publishes)).toEqual([200, 409])

    await request(server).post(`/api/events/${id}/registrations`).send({ name: "Guest", email: "guest@x.com" }).expect(201)

    const cancels = await Promise.all([1, 2].map(() => organizer.post(`/api/events/${id}/cancel`)))
    expect(statuses(cancels)).toEqual([200, 409])
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(cancelledEmails.filter((e) => e === "guest@x.com")).toHaveLength(1)
  })

  it("rejects a malformed id on unsave with 404 instead of a 500", async () => {
    const member = await account("Una Unsave", ["member"])
    await member.delete("/api/saves").query({ targetType: "listing", targetId: "z".repeat(24) }).expect(404)
  })
  async function publishedEvent(name: string, capacity: number): Promise<{ organizer: Agent; id: string }> {
    const organizer = await account(name, ["organizer"])
    await organizer.post("/api/orgs/me").send({ kind: "organizer", name: `${name} Events` }).expect(201)
    const event = await organizer
      .post("/api/events")
      .send({
        title: `${name} Night`,
        about: "Talks",
        startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        mode: "remote",
        category: "Tech",
        capacity,
      })
      .expect(201)
    const id = event.body.data.id
    await organizer.post(`/api/events/${id}/publish`).expect(200)
    return { organizer, id }
  }

  it("applications carry the public freelancer slug, or null when the profile is not public", async () => {
    const company = await account("Sam Slugco", ["company"])
    const freelancer = await account("Fay Freelance", ["freelancer"])
    const member = await account("Max Private", ["member"])
    await company.post("/api/orgs/me").send({ kind: "company", name: "Slug Co" }).expect(201)
    const listing = await company
      .post("/api/listings")
      .send({ type: "job", title: "Designer", description: "Design things", mode: "remote", category: "Design" })
      .expect(201)
    const profile = await freelancer.get("/api/profiles/me").expect(200)
    await freelancer.post(`/api/listings/${listing.body.data.id}/applications`).send({}).expect(201)
    await member.post(`/api/listings/${listing.body.data.id}/applications`).send({}).expect(201)

    const received = await company.get("/api/me/received-applications").expect(200)
    const slugs = new Map(
      received.body.data.items.map((a: { applicant: { name: string; slug: string | null } }) => [a.applicant.name, a.applicant.slug])
    )
    expect(slugs.get("Fay Freelance")).toBe(profile.body.data.slug)
    expect(slugs.get("Max Private")).toBeNull()
  })

  it("waitlisted registrations report their place in the queue", async () => {
    const { organizer, id } = await publishedEvent("Wanda Waitlist", 1)
    const first = await request(server).post(`/api/events/${id}/registrations`).send({ name: "A", email: "wa@x.com" }).expect(201)
    const second = await request(server).post(`/api/events/${id}/registrations`).send({ name: "B", email: "wb@x.com" }).expect(201)
    const third = await request(server).post(`/api/events/${id}/registrations`).send({ name: "C", email: "wc@x.com" }).expect(201)
    expect(first.body.data).toMatchObject({ status: "registered", waitlistPosition: null })
    expect(second.body.data).toMatchObject({ status: "waitlist", waitlistPosition: 1 })
    expect(third.body.data).toMatchObject({ status: "waitlist", waitlistPosition: 2 })

    await organizer.post(`/api/events/${id}/registrations/${first.body.data.id}/cancel`).expect(200)
    const roster = await organizer.get(`/api/events/${id}/registrations`).expect(200)
    const byEmail = new Map(roster.body.data.map((r: { email: string }) => [r.email, r]))
    expect(byEmail.get("wb@x.com")).toMatchObject({ status: "registered", waitlistPosition: null })
    expect(byEmail.get("wc@x.com")).toMatchObject({ status: "waitlist", waitlistPosition: 1 })

    await organizer.patch(`/api/events/${id}`).send({ capacity: 3 }).expect(200)
    const raised = await organizer.get(`/api/events/${id}/registrations`).expect(200)
    expect(raised.body.data.filter((r: { status: string }) => r.status === "registered")).toHaveLength(2)
  })

  it("a cancelled registration can register again, once", async () => {
    const { organizer, id } = await publishedEvent("Rene Rejoin", 5)
    const first = await request(server).post(`/api/events/${id}/registrations`).send({ name: "Back", email: "back@x.com" }).expect(201)
    await organizer.post(`/api/events/${id}/registrations/${first.body.data.id}/cancel`).expect(200)

    const again = await Promise.all(
      [1, 2].map(() => request(server).post(`/api/events/${id}/registrations`).send({ name: "Back Again", email: "back@x.com" }))
    )
    expect(statuses(again)).toEqual([201, 409])
    const roster = await organizer.get(`/api/events/${id}/registrations`).expect(200)
    expect(roster.body.data).toEqual([expect.objectContaining({ id: first.body.data.id, name: "Back Again", status: "registered" })])
    const detail = await organizer.get("/api/me/events").expect(200)
    expect(detail.body.data[0].registeredCount).toBe(1)
  })

  it("admin removal sticks, verified orgs lose the badge on identity edits, saves skip hidden targets, links must be http(s)", async () => {
    const owner = await account("Hal Hidden", ["freelancer"])
    const saver = await account("Sue Saver", ["member"])
    const adminAgent = await account("Ann Admin", ["member"])
    const users = app.get(UsersRepository)
    await users.addRole((await users.findByEmail("annadmin@example.com"))!.id, "admin")

    const profile = await owner.get("/api/profiles/me").expect(200)
    await saver.post("/api/saves").send({ targetType: "freelancer", targetId: profile.body.data.id }).expect(200)
    expect((await saver.get("/api/me/saves").expect(200)).body.data).toHaveLength(1)
    await saver.post("/api/reports").send({ targetType: "profile", targetId: profile.body.data.id, reason: "Spam" }).expect(200)
    const reports = await adminAgent.get("/api/admin/reports?status=open").expect(200)
    const report = reports.body.data.items.find((r: { targetId: string }) => r.targetId === profile.body.data.id)
    await adminAgent.post(`/api/admin/reports/${report.id}/resolve`).send({ action: "remove" }).expect(200)

    const patched = await owner.patch("/api/profiles/me").send({ isPublic: true, headline: "Back" }).expect(200)
    expect(patched.body.data).toMatchObject({ isPublic: false, headline: "Back" })
    expect((await saver.get("/api/me/saves").expect(200)).body.data).toHaveLength(0)

    await owner.patch("/api/profiles/me").send({ links: ["javascript:alert(1)"] }).expect(400)
    await owner.patch("/api/profiles/me").send({ links: ["ftp://files.example.com"] }).expect(400)
    await owner.patch("/api/profiles/me").send({ links: ["http://example.com"] }).expect(200)

    const company = await account("Vic Verified", ["company"])
    await company.post("/api/orgs/me").send({ kind: "company", name: "Vic Co", website: "https://vic.example.com" }).expect(201)
    await app.get<Connection>(getConnectionToken()).collection("organizations").updateOne({ name: "Vic Co" }, { $set: { trust: "verified" } })
    const sameName = await company.patch("/api/orgs/me").send({ kind: "company", name: "Vic Co", city: "Pune" }).expect(200)
    expect(sameName.body.data.trust).toBe("verified")
    const renamed = await company.patch("/api/orgs/me").send({ kind: "company", name: "Vic Holdings" }).expect(200)
    expect(renamed.body.data.trust).toBe("unverified")
  })
})
