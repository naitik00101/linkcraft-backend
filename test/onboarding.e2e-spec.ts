process.env.NODE_ENV = "test"
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/linkcraft_onboarding_e2e"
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
  sendApplicationReceivedEmail: async () => undefined,
  sendNotice: async () => undefined,
}

type Agent = ReturnType<typeof request.agent>

describe("Onboarding gate (e2e)", () => {
  let app: NestExpressApplication
  let server: ReturnType<NestExpressApplication["getHttpServer"]>

  async function account(name: string, roles: string[]): Promise<Agent> {
    const email = `${name.toLowerCase().replace(/\W/g, "")}@example.com`
    await request(server).post("/api/auth/sign-up").send({ name, email, password: "Str0ng!Pass", roles }).expect(201)
    await request(server).post("/api/auth/verify-email").send({ email, otp: tokens.get(email) }).expect(200)
    const agent = request.agent(server)
    await agent.post("/api/auth/sign-in").send({ email, password: "Str0ng!Pass" }).expect(200)
    return agent
  }

  const pending = async (agent: Agent) =>
    (await agent.get("/api/me/onboarding").expect(200)).body.data.roles as { role: string; done: boolean; missing: string[] }[]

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

  it("blocks applying until the member finishes onboarding with the required details", async () => {
    const owner = await account("Gate Owner", ["company"])
    await markOnboarded(app, "gateowner@example.com")
    await owner.post("/api/orgs/me").send({ kind: "company", name: "Gate Co" }).expect(201)
    const listing = await owner
      .post("/api/listings")
      .send({ type: "job", title: "UI Designer", description: "Design", mode: "remote", category: "Design" })
      .expect(201)

    const member = await account("New Member", ["member"])
    const me = await member.get("/api/auth/me").expect(200)
    expect(me.body.data.onboardedRoles).toEqual([])
    await member.post(`/api/listings/${listing.body.data.id}/applications`).send({}).expect(403)

    const before = await pending(member)
    expect(before).toEqual([expect.objectContaining({ role: "member", done: false })])
    expect(before[0].missing).toContain("At least one job role")
    await member.post("/api/me/onboarding/complete").send({ role: "member" }).expect(400)
    await member.post("/api/me/onboarding/complete").send({ role: "company" }).expect(403)

    await member
      .patch("/api/profiles/me")
      .send({
        city: "Pune",
        jobRoles: ["UI Designer"],
        employmentTypes: ["full-time"],
        workModes: ["remote"],
        noticePeriod: "immediate",
        skills: ["Figma", "Prototyping", "UX research"],
      })
      .expect(200)
    expect((await pending(member))[0].missing).toEqual([])
    const done = await member.post("/api/me/onboarding/complete").send({ role: "member" }).expect(200)
    expect(done.body.data.roles[0].done).toBe(true)
    expect((await member.get("/api/auth/me").expect(200)).body.data.onboardedRoles).toEqual(["member"])
    await member.post(`/api/listings/${listing.body.data.id}/applications`).send({ phone: "+91 98765 11111" }).expect(201)
  })

  it("blocks a company from posting until its company page passes onboarding", async () => {
    const company = await account("Fresh Company", ["company"])
    await company
      .post("/api/orgs/me")
      .send({ kind: "company", name: "Fresh Co", city: "Delhi", category: "Design", about: "short" })
      .expect(201)
    await company
      .post("/api/listings")
      .send({ type: "job", title: "Designer", description: "Design", mode: "remote", category: "Design" })
      .expect(403)
    const missing = (await pending(company))[0].missing
    expect(missing).toEqual(expect.arrayContaining(["Your team size", "An about of at least 40 characters"]))

    await company
      .patch("/api/orgs/me")
      .send({ kind: "company", size: "11-50", foundedYear: 2019, about: "We design calm, useful products for Indian small businesses." })
      .expect(200)
    await company.patch("/api/orgs/me").send({ kind: "company", foundedYear: 3000 }).expect(400)
    await company.post("/api/me/onboarding/complete").send({ role: "company" }).expect(200)
    await company
      .post("/api/listings")
      .send({ type: "job", title: "Designer", description: "Design", mode: "remote", category: "Design" })
      .expect(201)
  })
})
