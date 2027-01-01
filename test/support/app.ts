/**
 * Shared start-up for e2e specs: test env values, a fake mailbox and a helper that signs up a verified user.
 * Each spec passes its own database name, because the database is dropped before and after the run.
 */

process.env.NODE_ENV = "test"
process.env.JWT_ACCESS_SECRET = "e2e-access-secret-at-least-32-characters"
process.env.JWT_REFRESH_SECRET = "e2e-refresh-secret-at-least-32-characters"
process.env.GOOGLE_CLIENT_ID = "e2e-google-client-id"
process.env.GOOGLE_CLIENT_SECRET = "e2e-google-client-secret"
process.env.GOOGLE_CALLBACK_URL = "http://localhost:4000/api/auth/google/callback"
process.env.FRONTEND_URL = "http://localhost:3000"
process.env.ALLOWED_ORIGINS = "http://localhost:3000"
process.env.BCRYPT_ROUNDS = "4"
process.env.SUPPORT_EMAIL = "support@example.com"

import { getConnectionToken } from "@nestjs/mongoose"
import type { NestExpressApplication } from "@nestjs/platform-express"
import { Test } from "@nestjs/testing"
import { Connection } from "mongoose"
import request from "supertest"

export type Agent = ReturnType<typeof request.agent>
export interface Account {
  agent: Agent
  id: string
  email: string
}
export interface SentMail {
  method: string
  args: unknown[]
}

export async function startApp(database: string) {
  process.env.MONGODB_URI = `mongodb://127.0.0.1:27017/${database}`
  // Loaded only now: ConfigModule reads the environment at import time.
  const { AppModule } = await import("../../src/app.module")
  const { setupApp } = await import("../../src/app.setup")
  const { MailService } = await import("../../src/modules/mail/mail.service")
  const { UsersRepository } = await import("../../src/modules/users/users.repository")
  const { markOnboarded } = await import("../onboard")

  // Records every sendXxx(...) call instead of sending mail.
  const outbox: SentMail[] = []
  const mailbox = new Proxy({} as Record<string, unknown>, {
    get: (_target, method) =>
      typeof method === "string" && method.startsWith("send")
        ? async (...args: unknown[]) => void outbox.push({ method, args })
        : undefined,
  })

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailService)
    .useValue(mailbox)
    .compile()
  const app = moduleRef.createNestApplication<NestExpressApplication>()
  setupApp(app)
  await app.init()
  const db = app.get<Connection>(getConnectionToken())
  await db.dropDatabase()
  await db.syncIndexes()
  const server = app.getHttpServer()
  const users = app.get(UsersRepository)

  /** Signs up, verifies and signs in one user. */
  async function account(name: string, roles: string[]): Promise<Account> {
    const email = `${name.toLowerCase().replace(/\W/g, "")}@example.com`
    const password = "Str0ng!Pass"
    await request(server).post("/api/auth/sign-up").send({ name, email, password, roles }).expect(201)
    const otp = outbox.filter((m) => m.method === "sendVerificationEmail" && m.args[0] === email).at(-1)!.args[2]
    await request(server).post("/api/auth/verify-email").send({ email, otp }).expect(200)
    const agent = request.agent(server)
    await agent.post("/api/auth/sign-in").send({ email, password }).expect(200)
    await markOnboarded(app, email)
    const me = await agent.get("/api/auth/me").expect(200)
    return { agent, id: me.body.data.id, email }
  }

  /** A company or organizer account that already has its page. */
  async function owner(name: string, kind: "company" | "organizer"): Promise<Account> {
    const created = await account(name, [kind])
    await created.agent.post("/api/orgs/me").send({ kind, name: `${name} Org` }).expect(201)
    return created
  }

  async function admin(name: string): Promise<Account> {
    const created = await account(name, ["member"])
    await users.addRole(created.id, "admin")
    return created
  }

  async function stop() {
    await db.dropDatabase()
    await app.close()
  }

  return { app, server, db, outbox, account, owner, admin, stop }
}

export type TestApp = Awaited<ReturnType<typeof startApp>>

export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

/** Smallest valid bodies, so each test only states the fields it is about. */
export const listingBody = (extra: Record<string, unknown> = {}) => ({
  type: "job",
  title: "Designer",
  description: "Design things",
  mode: "remote",
  category: "Design",
  ...extra,
})
export const eventBody = (extra: Record<string, unknown> = {}) => ({
  title: "Meetup",
  about: "Talks",
  startsAt: inDays(7),
  mode: "on-site",
  category: "Design",
  capacity: 5,
  staffRoles: [{ role: "Host", slots: 1 }],
  ...extra,
})
