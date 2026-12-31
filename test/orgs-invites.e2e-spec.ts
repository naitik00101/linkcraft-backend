process.env.NODE_ENV = "test"
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/linkcraft_orgs_invites_e2e"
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
import { Connection, Types } from "mongoose"
import request from "supertest"

import { markOnboarded } from "./onboard"
import { AppModule } from "../src/app.module"
import { setupApp } from "../src/app.setup"
import { MailService } from "../src/modules/mail/mail.service"

const tokens = new Map<string, string>()
const mailStub = {
  sendVerificationEmail: async (email: string, _name: string, token: string) => {
    tokens.set(email, token)
  },
  sendWelcomeEmail: async () => undefined,
  sendProjectInviteEmail: async () => undefined,
}

type Agent = ReturnType<typeof request.agent>

describe("Company events org and invites (e2e)", () => {
  let app: NestExpressApplication
  let server: ReturnType<NestExpressApplication["getHttpServer"]>
  let member: Agent
  let company: Agent
  let rival: Agent
  let companyOrg = { id: "", slug: "", name: "" }

  async function account(name: string, role: string): Promise<Agent> {
    const email = `${name.toLowerCase().replace(/\W/g, "")}@example.com`
    await request(server).post("/api/auth/sign-up").send({ name, email, password: "Str0ng!Pass", roles: [role] }).expect(201)
    await request(server).post("/api/auth/verify-email").send({ email, otp: tokens.get(email) }).expect(200)
    const agent = request.agent(server)
    await agent.post("/api/auth/sign-in").send({ email, password: "Str0ng!Pass" }).expect(200)
    await markOnboarded(app, email)
    return agent
  }

  const listing = (agent: Agent, title: string) =>
    agent
      .post("/api/listings")
      .send({ type: "project", title, description: "Build it", mode: "remote", category: "Design" })
      .expect(201)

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

  it("signed-out visitors cannot use company events or invites", async () => {
    await request(server).post("/api/orgs/me/company-events").send({ name: "Ghost Meetups" }).expect(401)
    await request(server).post("/api/invites").send({ listingId: new Types.ObjectId().toString(), freelancerSlug: "x" }).expect(401)
    for (const path of ["/api/me/invites", "/api/me/invites/sent"]) await request(server).get(path).expect(401)
    await request(server).post("/api/me/invites/seen").expect(401)
  })

  it("company-events: needs the company role and page, links an organizer org with a parent and adds the organizer role", async () => {
    member = await account("Nina Member", "member")
    await member.post("/api/orgs/me/company-events").send({ name: "Nina Meetups" }).expect(403)

    company = await account("Cara Company", "company")
    const noPage = await company.post("/api/orgs/me/company-events").send({ name: "Cara Meetups" }).expect(400)
    expect(noPage.body.message).toBe("Create your company page first.")

    const created = await company.post("/api/orgs/me").send({ kind: "company", name: "Cara Studio" }).expect(201)
    companyOrg = { id: created.body.data.id, slug: created.body.data.slug, name: "Cara Studio" }
    expect(created.body.data.parent).toBeNull()
    await company.post("/api/orgs/me/company-events").send({ name: " " }).expect(400)
    await company.post("/api/events").send({}).expect(403)

    const linked = await company
      .post("/api/orgs/me/company-events")
      .send({ name: "Cara Meetups", city: "Pune", about: "Meetups for makers" })
      .expect(200)
    expect(linked.body.data).toMatchObject({ kind: "organizer", name: "Cara Meetups", city: "Pune", parent: companyOrg })
    const me = await company.get("/api/auth/me").expect(200)
    expect(me.body.data.roles).toEqual(expect.arrayContaining(["company", "organizer"]))

    const again = await company
      .post("/api/orgs/me/company-events")
      .send({ name: "Cara Events", city: "Mumbai" })
      .expect(200)
    expect(again.body.data).toMatchObject({ id: linked.body.data.id, slug: linked.body.data.slug, name: "Cara Events", parent: companyOrg })
    const mine = await company.get("/api/orgs/me?kind=organizer").expect(200)
    expect(mine.body.data).toMatchObject({ id: linked.body.data.id, city: "Mumbai", parent: companyOrg })

    const event = await company
      .post("/api/events")
      .send({
        title: "Cara Demo Day",
        about: "Demos",
        startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        mode: "on-site",
        category: "Meetup",
        capacity: 10,
        staffRoles: [{ role: "Demo host", slots: 2, pay: "₹2,000" }],
      })
      .expect(201)
    const parent = { slug: companyOrg.slug, name: companyOrg.name }
    expect(event.body.data.org.parent).toEqual(parent)
    await company.post(`/api/events/${event.body.data.id}/publish`).expect(403)
    const pending = await company.get("/api/me/onboarding").expect(200)
    expect(pending.body.data.roles).toContainEqual(expect.objectContaining({ role: "organizer", done: false }))
    await company.post("/api/me/onboarding/complete").send({ role: "organizer" }).expect(400)
    await company
      .patch("/api/orgs/me")
      .send({ kind: "organizer", category: "Meetup", size: "1-10", about: "Monthly maker meetups in Mumbai that hire paid crew." })
      .expect(200)
    await company.post("/api/me/onboarding/complete").send({ role: "organizer" }).expect(200)
    await company.post(`/api/events/${event.body.data.id}/publish`).expect(200)

    const detail = await request(server).get(`/api/events/${event.body.data.slug}`).expect(200)
    expect(detail.body.data.org.parent).toEqual(parent)
    const list = await request(server).get("/api/events").expect(200)
    expect(list.body.data.items.find((e: { id: string }) => e.id === event.body.data.id).org.parent).toEqual(parent)
    const myEvents = await company.get("/api/me/events").expect(200)
    expect(myEvents.body.data[0].org.parent).toEqual(parent)
    const page = await request(server).get(`/api/organizers/${linked.body.data.slug}`).expect(200)
    expect(page.body.data.org.parent).toEqual(companyOrg)
    expect(page.body.data.events[0].org.parent).toEqual(parent)
    const companyPage = await request(server).get(`/api/companies/${companyOrg.slug}`).expect(200)
    expect(companyPage.body.data.org.parent).toBeNull()
  })

  it("company-events: a double submit is race-safe and an events page under another company is a 409", async () => {
    rival = await account("Dina Duo", "company")
    await rival.post("/api/orgs/me").send({ kind: "company", name: "Dina Labs" }).expect(201)
    const [first, second] = await Promise.all([
      rival.post("/api/orgs/me/company-events").send({ name: "Dina Meetups" }),
      rival.post("/api/orgs/me/company-events").send({ name: "Dina Meetups" }),
    ])
    expect([first.status, second.status]).toEqual([200, 200])
    expect(second.body.data.id).toBe(first.body.data.id)

    const orgs = app.get<Connection>(getConnectionToken()).collection("organizations")
    await orgs.updateOne({ _id: new Types.ObjectId(first.body.data.id) }, { $set: { parentOrgId: new Types.ObjectId() } })
    await rival.post("/api/orgs/me/company-events").send({ name: "Dina Meetups" }).expect(409)
  })

  it("invites: company only, own open listing, public freelancer, once per freelancer; the freelancer is notified and marks seen", async () => {
    const freelancer = await account("Fay Freelancer", "freelancer")
    const profile = await freelancer.get("/api/profiles/me").expect(200)
    const slug = profile.body.data.slug
    const open = await listing(company, "Brand refresh")
    const listingId = open.body.data.id

    await member.post("/api/invites").send({ listingId, freelancerSlug: slug }).expect(403)
    await freelancer.post("/api/invites").send({ listingId, freelancerSlug: slug }).expect(403)
    await rival.post("/api/invites").send({ listingId, freelancerSlug: slug }).expect(403)
    await company.post("/api/invites").send({ listingId: "abc", freelancerSlug: slug }).expect(400)
    await company.post("/api/invites").send({ listingId, freelancerSlug: "" }).expect(400)
    await company.post("/api/invites").send({ listingId: new Types.ObjectId().toString(), freelancerSlug: slug }).expect(404)
    await company.post("/api/invites").send({ listingId, freelancerSlug: "nobody-000000" }).expect(404)

    await company.post("/api/me/roles").send({ role: "freelancer" }).expect(200)
    const own = await company.get("/api/profiles/me").expect(200)
    await company.post("/api/invites").send({ listingId, freelancerSlug: own.body.data.slug }).expect(400)

    await freelancer.patch("/api/profiles/me").send({ isPublic: false }).expect(200)
    await company.post("/api/invites").send({ listingId, freelancerSlug: slug }).expect(404)
    await freelancer.patch("/api/profiles/me").send({ isPublic: true }).expect(200)

    const closed = await listing(company, "Old project")
    await company.post(`/api/listings/${closed.body.data.id}/close`).send({}).expect(200)
    const closedRes = await company
      .post("/api/invites")
      .send({ listingId: closed.body.data.id, freelancerSlug: slug })
      .expect(400)
    expect(closedRes.body.message).toBe("This listing is closed.")

    const sent = await company
      .post("/api/invites")
      .send({ listingId, freelancerSlug: slug, note: "Loved your work" })
      .expect(201)
    expect(sent.body.data).toMatchObject({
      note: "Loved your work",
      seen: false,
      listing: { id: listingId, title: "Brand refresh", type: "project", status: "open" },
      org: { id: companyOrg.id, slug: companyOrg.slug, name: companyOrg.name, trust: "unverified" },
      freelancer: { slug, name: "Fay Freelancer" },
    })
    const duplicate = await company.post("/api/invites").send({ listingId, freelancerSlug: slug }).expect(409)
    expect(duplicate.body.message).toBe("Already invited.")

    const alerts = await freelancer.get("/api/me/notifications").expect(200)
    expect(alerts.body.data.items[0]).toMatchObject({
      text: "Cara Studio invited you to apply: Brand refresh",
      link: `/opportunities/${listingId}`,
    })

    const inbox = await freelancer.get("/api/me/invites").expect(200)
    expect(inbox.body.data).toHaveLength(1)
    expect(inbox.body.data[0]).toMatchObject({ id: sent.body.data.id, seen: false })
    await freelancer.get("/api/me/invites/sent").expect(403)
    await member.get("/api/me/invites").expect(403)
    await member.post("/api/me/invites/seen").expect(403)
    await freelancer.post("/api/me/invites/seen").expect(200)
    const seen = await freelancer.get("/api/me/invites").expect(200)
    expect(seen.body.data[0].seen).toBe(true)
    await freelancer.post("/api/me/invites/seen").expect(200)

    const outbox = await company.get("/api/me/invites/sent").expect(200)
    expect(outbox.body.data.map((i: { id: string }) => i.id)).toEqual([sent.body.data.id])
    const rivalOutbox = await rival.get("/api/me/invites/sent").expect(200)
    expect(rivalOutbox.body.data).toEqual([])
  })
})
