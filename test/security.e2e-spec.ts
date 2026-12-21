process.env.NODE_ENV = "test"
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/linkcraft_sec_e2e"
process.env.JWT_ACCESS_SECRET = "e2e-access-secret-at-least-32-characters"
process.env.JWT_REFRESH_SECRET = "e2e-refresh-secret-at-least-32-characters"
process.env.GOOGLE_CLIENT_ID = "e2e-google-client-id"
process.env.GOOGLE_CLIENT_SECRET = "e2e-google-client-secret"
process.env.GOOGLE_CALLBACK_URL = "http://localhost:4000/api/auth/google/callback"
process.env.FRONTEND_URL = "http://localhost:3000"
process.env.ALLOWED_ORIGINS = "http://localhost:3000"
process.env.BCRYPT_ROUNDS = "4"

import { getConnectionToken } from "@nestjs/mongoose"
import type { NestExpressApplication } from "@nestjs/platform-express"
import { Test } from "@nestjs/testing"
import { Connection } from "mongoose"
import request from "supertest"
import { AUTH_COOKIES } from "@linkcraft/contracts"

import { AppModule } from "../src/app.module"
import { setupApp } from "../src/app.setup"
import { validateEnv } from "../src/config/env.validation"
import { AuthService } from "../src/modules/auth/auth.service"
import { MailService } from "../src/modules/mail/mail.service"

const mailbox = { verification: "", reset: "" }
const mailStub = {
  sendVerificationEmail: async (_e: string, _n: string, token: string) => {
    mailbox.verification = token
  },
  sendWelcomeEmail: async () => undefined,
  sendPasswordResetEmail: async (_e: string, token: string) => {
    mailbox.reset = token
  },
  sendPasswordChangedEmail: async () => undefined,
}

const user = { name: "Sec Tester", email: "sec@example.com", password: "Str0ng!Pass", roles: ["member"] }

// Security regressions: NoSQL injection, privilege escalation at signup, CSRF, oversized/broken bodies, secret leakage and env checks.
describe("Security (e2e)", () => {
  let app: NestExpressApplication
  let server: ReturnType<NestExpressApplication["getHttpServer"]>
  let authService: AuthService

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
    authService = app.get(AuthService)
    await request(server).post("/api/auth/sign-up").send(user).expect(201)
    await request(server)
      .post("/api/auth/verify-email")
      .send({ email: user.email, otp: mailbox.verification })
      .expect(200)
  })

  afterAll(async () => {
    await app.get<Connection>(getConnectionToken()).dropDatabase()
    await app.close()
  })

  it("blocks NoSQL operator objects in login, verify and reset", async () => {
    await request(server)
      .post("/api/auth/sign-in")
      .send({ email: { $ne: "" }, password: { $ne: "" } })
      .expect(400)
    await request(server)
      .post("/api/auth/verify-email")
      .send({ email: { $ne: "" }, otp: { $ne: "" } })
      .expect(400)
    await request(server)
      .post("/api/auth/reset-password")
      .send({ token: { $ne: "" }, password: "Str0ng!Pass" })
      .expect(400)
  })

  it("cannot sign up as admin through extra fields or roles", async () => {
    await request(server)
      .post("/api/auth/sign-up")
      .send({ ...user, email: "x@example.com", roles: ["member", "admin"] })
      .expect(400)
  })

  it("refuses cross-site writes, with or without an Origin header", async () => {
    await request(server).post("/api/auth/sign-out").set("Origin", "https://evil.example").expect(403)
    await request(server).post("/api/auth/sign-out").set("Sec-Fetch-Site", "cross-site").expect(403)
    await request(server)
      .post("/api/auth/sign-out")
      .set("Content-Type", "text/plain")
      .send("x")
      .expect(415)
  })

  it("rejects oversized bodies with 413, not 500", async () => {
    const res = await request(server)
      .post("/api/auth/sign-in")
      .send({ email: "a@b.com", password: "x".repeat(300_000) })
      .expect(413)
    expect(res.body.message).not.toMatch(/at |stack/i)
  })

  it("returns clean errors for broken JSON without internals", async () => {
    const res = await request(server)
      .post("/api/auth/sign-in")
      .set("Content-Type", "application/json")
      .send('{"email":')
      .expect(400)
    expect(JSON.stringify(res.body)).not.toMatch(/node_modules|SyntaxError|stack/)
  })

  it("sets httpOnly cookies and never returns secrets", async () => {
    const res = await request(server)
      .post("/api/auth/sign-in")
      .send({ email: user.email, password: user.password })
      .expect(200)
    const cookies = res.headers["set-cookie"] as unknown as string[]
    for (const name of [AUTH_COOKIES.access, AUTH_COOKIES.refresh]) {
      expect(cookies.find((c) => c.startsWith(`${name}=`))).toMatch(/HttpOnly/)
    }
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|TokenHash|\$2[aby]\$/)
    expect(res.headers["x-powered-by"]).toBeUndefined()
    expect(res.headers["x-content-type-options"]).toBe("nosniff")
  })

  it("reset token works once, kills old sessions, and an old refresh token dies", async () => {
    const agent = request.agent(server)
    await agent.post("/api/auth/sign-in").send({ email: user.email, password: user.password }).expect(200)
    await request(server).post("/api/auth/forgot-password").send({ email: user.email }).expect(200)
    const token = mailbox.reset
    await request(server).post("/api/auth/reset-password").send({ token, password: "N3w!Passw0rd" }).expect(200)
    await request(server).post("/api/auth/reset-password").send({ token, password: "Other!Pass1" }).expect(400)
    await agent.get("/api/auth/me").expect(401)
    await agent.post("/api/auth/refresh").expect(401)
  })

  it("forgot-password answers the same for unknown emails", async () => {
    const known = await request(server).post("/api/auth/forgot-password").send({ email: user.email }).expect(200)
    const unknown = await request(server).post("/api/auth/forgot-password").send({ email: "nobody@example.com" }).expect(200)
    expect(unknown.body.data ?? unknown.body).toEqual(known.body.data ?? known.body)
  })

  it("locks an account after 5 failed logins with 429 and clears lockout on password reset", async () => {
    const target = {
      name: "Lock Tester",
      email: "lockout@example.com",
      password: "Str0ng!Pass",
      roles: ["member"],
    }
    await request(server).post("/api/auth/sign-up").send(target).expect(201)
    await request(server)
      .post("/api/auth/verify-email")
      .send({ email: target.email, otp: mailbox.verification })
      .expect(200)

    for (let i = 0; i < 5; i += 1) {
      await request(server)
        .post("/api/auth/sign-in")
        .send({ email: target.email, password: "Wrong!Pass1" })
        .expect(401)
    }

    const locked = await request(server)
      .post("/api/auth/sign-in")
      .send({ email: target.email, password: target.password })
      .expect(429)
    expect(locked.body.statusCode).toBe(429)

    await request(server).post("/api/auth/forgot-password").send({ email: target.email }).expect(200)
    await request(server)
      .post("/api/auth/reset-password")
      .send({ token: mailbox.reset, password: "R3set!Pass1" })
      .expect(200)

    await request(server)
      .post("/api/auth/sign-in")
      .send({ email: target.email, password: "R3set!Pass1" })
      .expect(200)
  })

  it("wipes an unverified pre-registration password when verified through Google", async () => {
    const squat = {
      name: "Squatter",
      email: "prereg@example.com",
      password: "Squat!Pass1",
      roles: ["member"],
    }
    await request(server).post("/api/auth/sign-up").send(squat).expect(201)

    const code = await authService.loginWithGoogle({
      googleId: "google-prereg-1",
      email: squat.email,
      name: "Real Owner",
    })
    const exchanged = await request(server)
      .post("/api/auth/google/exchange")
      .send({ code })
      .expect(200)
    expect(exchanged.body.data.user).toMatchObject({
      email: squat.email,
      isEmailVerified: true,
      hasPassword: false,
    })

    await request(server)
      .post("/api/auth/sign-in")
      .send({ email: squat.email, password: squat.password })
      .expect(401)
  })

  it("env: production needs different secrets and SMTP", () => {
    const base = {
      NODE_ENV: "production",
      FRONTEND_URL: "https://app.example.com",
      JWT_ACCESS_SECRET: "a".repeat(32),
      JWT_REFRESH_SECRET: "a".repeat(32),
      SMTP_HOST: "smtp.example.com",
      GOOGLE_CLIENT_ID: "e2e-google-client-id",
      GOOGLE_CLIENT_SECRET: "e2e-google-client-secret",
      GOOGLE_CALLBACK_URL: "https://app.example.com/api/auth/google/callback",
    }
    expect(() => validateEnv(base)).toThrow(/JWT_REFRESH_SECRET/)
    expect(() => validateEnv({ ...base, JWT_REFRESH_SECRET: "b".repeat(32), SMTP_HOST: "" })).toThrow(/SMTP_HOST/)
    expect(() => validateEnv({ ...base, JWT_REFRESH_SECRET: "b".repeat(32) })).not.toThrow()
  })
})
