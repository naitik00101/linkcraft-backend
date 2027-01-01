process.env.NODE_ENV = "test"
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/linkcraft_roles_e2e"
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
import { Connection, Model, Types } from "mongoose"
import request from "supertest"
import type { ApplicationKind, ApplicationStatus, RoleSummaryView } from "@linkcraft/contracts"

import { AppModule } from "../src/app.module"
import { setupApp } from "../src/app.setup"
import { AuthService } from "../src/modules/auth/auth.service"
import { ApplicationDoc, InviteDoc, MODELS, OrgDoc, ProfileVisitDoc, ReportDoc } from "../src/modules/domain/models"
import { MailService } from "../src/modules/mail/mail.service"
import { UsersRepository } from "../src/modules/users/users.repository"

const tokens = new Map<string, string>()
const mailStub = {
  sendVerificationEmail: async (email: string, _name: string, token: string) => {
    tokens.set(email, token)
  },
  sendWelcomeEmail: async () => undefined,
}

type Agent = ReturnType<typeof request.agent>
type Account = { agent: Agent; id: string; email: string }

describe("Roles and profile views (e2e)", () => {
  let app: NestExpressApplication
  let server: ReturnType<NestExpressApplication["getHttpServer"]>
  let users: UsersRepository
  let orgs: Model<OrgDoc>
  let applications: Model<ApplicationDoc>
  let invites: Model<InviteDoc>
  let reports: Model<ReportDoc>
  let visits: Model<ProfileVisitDoc>

  async function account(name: string, roles: string[]): Promise<Account> {
    const email = `${name.toLowerCase().replace(/\W/g, "")}@example.com`
    await request(server).post("/api/auth/sign-up").send({ name, email, password: "Str0ng!Pass", roles }).expect(201)
    await request(server).post("/api/auth/verify-email").send({ email, otp: tokens.get(email) }).expect(200)
    const agent = request.agent(server)
    await agent.post("/api/auth/sign-in").send({ email, password: "Str0ng!Pass" }).expect(200)
    const me = await agent.get("/api/auth/me").expect(200)
    return { agent, id: me.body.data.id, email }
  }

  const apply = (applicantId: string, ownerId: string, kind: ApplicationKind, status: ApplicationStatus) =>
    applications.create({ kind, applicantId, ownerId, status })

  const byRole = (roles: RoleSummaryView[]) => Object.fromEntries(roles.map((r) => [r.role, r]))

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
    orgs = app.get(getModelToken(MODELS.org))
    applications = app.get(getModelToken(MODELS.application))
    invites = app.get(getModelToken(MODELS.invite))
    reports = app.get(getModelToken(MODELS.report))
    visits = app.get(getModelToken(MODELS.profileVisit))
  })

  afterAll(async () => {
    await app.get<Connection>(getConnectionToken()).dropDatabase()
    await app.close()
  })

  let riya: Account
  let nisha: Account

  it("signs up with exactly one role", async () => {
    const base = { name: "Solo", password: "Str0ng!Pass" }
    await request(server).post("/api/auth/sign-up").send({ ...base, email: "none@example.com", roles: [] }).expect(400)
    await request(server)
      .post("/api/auth/sign-up")
      .send({ ...base, email: "two@example.com", roles: ["member", "freelancer"] })
      .expect(400)
    nisha = await account("Nisha Member", ["member"])
    const me = await nisha.agent.get("/api/auth/me").expect(200)
    expect(me.body.data).toMatchObject({ roles: ["member"], lastRole: null, loginRole: "last", hiddenRoles: [] })
  })

  it("Google sign-up still makes a valid single-role user", async () => {
    const code = await app.get(AuthService).loginWithGoogle({ googleId: "g-roles", email: "g-roles@example.com", name: "G Roles" })
    const res = await request(server).post("/api/auth/google/exchange").send({ code }).expect(200)
    expect(res.body.data.user).toMatchObject({ roles: ["member"], lastRole: null, loginRole: "last", hiddenRoles: [] })
  })

  it("GET /me/roles lists roles in order with labels, subtitles, counts and the events merge", async () => {
    riya = await account("Riya Mehta", ["freelancer"])
    await riya.agent.post("/api/me/roles").send({ role: "company" }).expect(200)
    await riya.agent.post("/api/me/roles").send({ role: "organizer" }).expect(200)
    const companyOrg = await orgs.create({ ownerId: riya.id, kind: "company", slug: "acme-studio", name: "Acme Studio" })
    await orgs.create({ ownerId: riya.id, kind: "organizer", slug: "acme-meetups", name: "Acme Meetups", parentOrgId: companyOrg._id })

    const other = new Types.ObjectId().toString()
    await Promise.all([
      apply(riya.id, other, "proposal", "shortlisted"),
      apply(riya.id, other, "proposal", "applied"),
      apply(other, riya.id, "application", "applied"),
      apply(other, riya.id, "proposal", "applied"),
      apply(other, riya.id, "application", "shortlisted"),
      apply(other, riya.id, "staff", "applied"),
      apply(nisha.id, other, "application", "in_conversation"),
      apply(nisha.id, other, "staff", "shortlisted"),
      apply(nisha.id, other, "application", "applied"),
      invites.create({ listingId: new Types.ObjectId(), orgId: companyOrg._id, senderId: other, freelancerId: riya.id, profileId: new Types.ObjectId() }),
      invites.create({ listingId: new Types.ObjectId(), orgId: companyOrg._id, senderId: other, freelancerId: riya.id, profileId: new Types.ObjectId(), seenAt: new Date() }),
    ])

    const res = await riya.agent.get("/api/me/roles").expect(200)
    expect(res.body.data.lastRole).toBeNull()
    expect(res.body.data.loginRole).toBe("last")
    expect(res.body.data.roles.map((r: RoleSummaryView) => r.role)).toEqual(["freelancer", "company", "organizer"])
    const roles = byRole(res.body.data.roles)
    expect(roles.freelancer).toEqual({ role: "freelancer", label: "Freelancer", subtitle: "Riya Mehta", count: 2, hidden: false, mergedInto: null })
    expect(roles.company).toEqual({ role: "company", label: "Company", subtitle: "Acme Studio · Acme Meetups", count: 2, hidden: false, mergedInto: null })
    expect(roles.organizer).toEqual({ role: "organizer", label: "Organizer", subtitle: "Acme Meetups", count: 1, hidden: false, mergedInto: "company" })

    const member = await nisha.agent.get("/api/me/roles").expect(200)
    expect(member.body.data.roles).toEqual([
      { role: "member", label: "Member", subtitle: "Nisha Member", count: 2, hidden: false, mergedInto: null },
    ])
  })

  it("GET /me/roles counts open reports for admins", async () => {
    const admin = await account("Ada Admin", ["member"])
    await users.addRole(admin.id, "admin")
    await reports.create([
      { reporterId: nisha.id, targetType: "listing", targetId: new Types.ObjectId(), reason: "Spam" },
      { reporterId: nisha.id, targetType: "event", targetId: new Types.ObjectId(), reason: "Old", status: "resolved" },
    ])
    const res = await admin.agent.get("/api/me/roles").expect(200)
    expect(byRole(res.body.data.roles).admin).toMatchObject({ label: "Admin", subtitle: "Ada Admin", count: 1 })
  })

  it("PATCH /me/roles keeps one role visible and a valid login role", async () => {
    const hideAll = await riya.agent
      .patch("/api/me/roles")
      .send({ hiddenRoles: ["freelancer", "company", "organizer"] })
      .expect(400)
    expect(hideAll.body.message).toBe("Keep at least one role visible.")
    await riya.agent.patch("/api/me/roles").send({ hiddenRoles: ["member"] }).expect(400)
    await riya.agent.patch("/api/me/roles").send({ loginRole: "member" }).expect(400)
    await riya.agent.patch("/api/me/roles").send({ hiddenRoles: ["admin"] }).expect(400)

    const fixed = await riya.agent.patch("/api/me/roles").send({ loginRole: "company" }).expect(200)
    expect(fixed.body.data.loginRole).toBe("company")

    const hidden = await riya.agent.patch("/api/me/roles").send({ hiddenRoles: ["company"] }).expect(200)
    expect(hidden.body.data.loginRole).toBe("last")
    expect(byRole(hidden.body.data.roles).company.hidden).toBe(true)
    await riya.agent.patch("/api/me/roles").send({ loginRole: "company" }).expect(400)

    const ok = await riya.agent.patch("/api/me/roles").send({ loginRole: "freelancer", hiddenRoles: ["organizer"] }).expect(200)
    expect(ok.body.data.loginRole).toBe("freelancer")
    expect(byRole(ok.body.data.roles).company.hidden).toBe(false)
    expect(byRole(ok.body.data.roles).organizer.hidden).toBe(true)
  })

  it("POST /me/roles/active sets lastRole, and the auth user carries the role prefs", async () => {
    await riya.agent.post("/api/me/roles/active").send({ role: "admin" }).expect(400)
    await riya.agent.post("/api/me/roles/active").send({ role: "nope" }).expect(400)
    const res = await riya.agent.post("/api/me/roles/active").send({ role: "company" }).expect(200)
    expect(res.body.data.message).toEqual(expect.any(String))

    const me = await riya.agent.get("/api/auth/me").expect(200)
    expect(me.body.data).toMatchObject({ lastRole: "company", loginRole: "freelancer", hiddenRoles: ["organizer"] })
    const login = await request(server).post("/api/auth/sign-in").send({ email: riya.email, password: "Str0ng!Pass" }).expect(200)
    expect(login.body.data.user).toMatchObject({ lastRole: "company", loginRole: "freelancer", hiddenRoles: ["organizer"] })
    expect((await riya.agent.get("/api/me/roles").expect(200)).body.data.lastRole).toBe("company")

    await riya.agent.post("/api/me/roles").send({ role: "organizer" }).expect(200)
    const unhidden = await riya.agent.get("/api/auth/me").expect(200)
    expect(unhidden.body.data.hiddenRoles).toEqual([])
    expect(unhidden.body.data.roles).toEqual(["freelancer", "company", "organizer"])
  })

  it("profile projects carry an image, empty when not set", async () => {
    const saved = await riya.agent
      .patch("/api/profiles/me")
      .send({ projects: [{ title: "Brand", desc: "Logo", image: "https://img.example/a.png" }, { title: "Site" }] })
      .expect(200)
    expect(saved.body.data.projects).toEqual([
      { title: "Brand", desc: "Logo", image: "https://img.example/a.png" },
      { title: "Site", desc: "", image: "" },
    ])
  })

  it("records company profile views once a day and shows them to the freelancer", async () => {
    const ananya = await account("Ananya Free", ["freelancer"])
    const profile = await ananya.agent.patch("/api/profiles/me").send({ headline: "Designer" }).expect(200)
    const slug: string = profile.body.data.slug
    const profileId = new Types.ObjectId(profile.body.data.id)

    await nisha.agent.post(`/api/freelancers/${slug}/views`).expect(403)
    await riya.agent.post("/api/freelancers/no-such-person/views").expect(404)
    await riya.agent.post(`/api/freelancers/${slug}/views`).expect(200)
    await riya.agent.post(`/api/freelancers/${slug}/views`).expect(200)
    expect(await visits.countDocuments({ profileId })).toBe(1)

    const noOrg = await account("Cora Company", ["company"])
    await noOrg.agent.post(`/api/freelancers/${slug}/views`).expect(200)
    expect(await visits.countDocuments({ profileId })).toBe(1)

    const own = await riya.agent.get("/api/profiles/me").expect(200)
    await riya.agent.post(`/api/freelancers/${own.body.data.slug}/views`).expect(200)
    expect(await visits.countDocuments({ profileId: new Types.ObjectId(own.body.data.id) })).toBe(0)

    const oldOrg = await orgs.create({ ownerId: new Types.ObjectId(), kind: "company", slug: "old-co", name: "Old Co" })
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
    await visits.collection.insertOne({ profileId, orgId: oldOrg._id, day: "2000-01-01", createdAt: old, updatedAt: old })

    const seen = await ananya.agent.get("/api/me/profile-views").expect(200)
    expect(seen.body.data.total).toBe(1)
    expect(seen.body.data.items).toEqual([
      { org: { slug: "acme-studio", name: "Acme Studio", trust: "unverified" }, lastViewedAt: expect.any(String) },
    ])
    const empty = await nisha.agent.get("/api/me/profile-views").expect(200)
    expect(empty.body.data).toEqual({ total: 0, items: [] })
  })
})
