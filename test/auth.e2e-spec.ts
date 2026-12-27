process.env.NODE_ENV = "test"
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/linkcraft_e2e"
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
import { AUTH_COOKIES } from "@linkcraft/contracts"

import { AppModule } from "../src/app.module"
import { setupApp } from "../src/app.setup"
import { AuthService } from "../src/modules/auth/auth.service"
import { MailService } from "../src/modules/mail/mail.service"

const mailbox = { verification: "", reset: "" }
const mailStub = {
  sendVerificationEmail: async (_email: string, _name: string, token: string) => {
    mailbox.verification = token
  },
  sendWelcomeEmail: async () => undefined,
  sendPasswordResetEmail: async (_email: string, token: string) => {
    mailbox.reset = token
  },
  sendPasswordChangedEmail: async () => undefined,
}

const credentials = {
  name: "Aarav Sharma",
  email: "Aarav@Example.com",
  password: "Str0ng!Pass",
  roles: ["freelancer"],
}

function setCookie(res: request.Response, name: string): string | undefined {
  const raw = res.headers["set-cookie"] as unknown as string[] | undefined
  return raw?.find((cookie) => cookie.startsWith(`${name}=`))
}

function cookieValue(res: request.Response, name: string): string {
  return setCookie(res, name)?.split(";")[0].slice(name.length + 1) ?? ""
}

// Auth flow end to end: signup, verification, cookies, refresh-token rotation, password change/reset and CSRF/error hygiene.
describe("Auth (e2e)", () => {
  let app: NestExpressApplication
  let server: ReturnType<NestExpressApplication["getHttpServer"]>
  let authService: AuthService
  let password = credentials.password

  const signIn = (agent: ReturnType<typeof request.agent>, remember = false) =>
    agent
      .post("/api/auth/sign-in")
      .send({ email: credentials.email, password, remember })
      .expect(200)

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
  })

  afterAll(async () => {
    await app.get<Connection>(getConnectionToken()).dropDatabase()
    await app.close()
  })

  it("GET /api/health reports the database", async () => {
    const res = await request(server).get("/api/health").expect(200)
    expect(res.body).toMatchObject({ success: true, data: { status: "ok", database: "up" } })
  })

  it("rejects an invalid sign-up with field errors", async () => {
    const res = await request(server)
      .post("/api/auth/sign-up")
      .send({ name: "", email: "nope", password: "weak", roles: [] })
      .expect(400)
    const paths = res.body.errors.map((e: { path: string }) => e.path)
    expect(paths).toEqual(expect.arrayContaining(["name", "email", "password", "roles"]))
  })

  it("rejects the admin role at sign-up", async () => {
    await request(server)
      .post("/api/auth/sign-up")
      .send({ ...credentials, roles: ["admin"] })
      .expect(400)
  })

  it("signs up, blocks login until verified, then verifies once with 6-digit OTP", async () => {
    await request(server).post("/api/auth/sign-up").send(credentials).expect(201)
    expect(mailbox.verification).toMatch(/^\d{6}$/)
    await request(server).post("/api/auth/sign-up").send(credentials).expect(201)
    await request(server)
      .post("/api/auth/sign-in")
      .send({ email: credentials.email, password })
      .expect(403)
    await request(server)
      .post("/api/auth/verify-email")
      .send({ email: credentials.email, otp: "000000" === mailbox.verification ? "111111" : "000000" })
      .expect(400)
    await request(server)
      .post("/api/auth/verify-email")
      .send({ email: credentials.email, otp: mailbox.verification })
      .expect(200)
    await request(server)
      .post("/api/auth/verify-email")
      .send({ email: credentials.email, otp: mailbox.verification })
      .expect(400)
    await request(server).post("/api/auth/sign-up").send(credentials).expect(409)
  })

  it("burns the OTP after 5 wrong guesses until a new code is requested", async () => {
    const temp = { ...credentials, email: "otp-lock@example.com" }
    await request(server).post("/api/auth/sign-up").send(temp).expect(201)
    const firstOtp = mailbox.verification
    const wrongOtp = firstOtp === "999999" ? "888888" : "999999"

    for (let i = 0; i < 5; i += 1) {
      await request(server)
        .post("/api/auth/verify-email")
        .send({ email: temp.email, otp: wrongOtp })
        .expect(400)
    }
    // Even the real first OTP is burned now until resend-verification issues a new one.
    await request(server)
      .post("/api/auth/verify-email")
      .send({ email: temp.email, otp: firstOtp })
      .expect(400)

    await request(server)
      .post("/api/auth/resend-verification")
      .send({ email: temp.email })
      .expect(200)
    await request(server)
      .post("/api/auth/verify-email")
      .send({ email: temp.email, otp: mailbox.verification })
      .expect(200)
  })

  it("rejects wrong credentials without revealing which part", async () => {
    const wrongPassword = await request(server)
      .post("/api/auth/sign-in")
      .send({ email: credentials.email, password: "Wrong!Pass1" })
      .expect(401)
    const unknownUser = await request(server)
      .post("/api/auth/sign-in")
      .send({ email: "ghost@example.com", password: "Wrong!Pass1" })
      .expect(401)
    expect(wrongPassword.body.message).toBe(unknownUser.body.message)
  })

  it("signs in with httpOnly cookies and never returns tokens in the body", async () => {
    const agent = request.agent(server)
    const res = await signIn(agent)

    expect(res.body.data.user).toMatchObject({
      email: "aarav@example.com",
      roles: ["freelancer"],
      hasPassword: true,
    })
    expect(res.body.data.tokens).toBeUndefined()
    expect(JSON.stringify(res.body)).not.toContain(cookieValue(res, AUTH_COOKIES.access))

    const access = setCookie(res, AUTH_COOKIES.access)
    const refresh = setCookie(res, AUTH_COOKIES.refresh)
    const session = setCookie(res, AUTH_COOKIES.session)
    expect(access).toMatch(/HttpOnly/)
    expect(access).toMatch(/SameSite=Lax/)
    expect(access).not.toMatch(/Expires=/)
    expect(refresh).toMatch(/Path=\/api\/auth/)
    expect(refresh).toMatch(/HttpOnly/)
    expect(refresh).not.toMatch(/Expires=/)
    expect(session).not.toMatch(/HttpOnly/)

    const me = await agent.get("/api/auth/me").expect(200)
    expect(me.body.data.hasPassword).toBe(true)
    await request(server).get("/api/auth/me").expect(401)
  })

  it("keeps the session for 30 days when asked to remember", async () => {
    const res = await signIn(request.agent(server), true)
    expect(setCookie(res, AUTH_COOKIES.access)).toMatch(/Max-Age=900/)
    const expires = setCookie(res, AUTH_COOKIES.refresh)?.match(/Expires=([^;]+)/)?.[1]
    const days = (Date.parse(expires ?? "") - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(29)
    expect(days).toBeLessThanOrEqual(30)
  })

  it("rotates refresh tokens and ends the session when an old one is replayed", async () => {
    const agent = request.agent(server)
    const first = cookieValue(await signIn(agent), AUTH_COOKIES.refresh)

    const second = await agent.post("/api/auth/refresh").expect(200)
    expect(cookieValue(second, AUTH_COOKIES.refresh)).not.toBe(first)
    await agent.post("/api/auth/refresh").expect(200)

    await request(server)
      .post("/api/auth/refresh")
      .set("Cookie", `${AUTH_COOKIES.refresh}=${first}`)
      .expect(401)
    await agent.get("/api/auth/me").expect(401)
    await agent.post("/api/auth/refresh").expect(401)
  })

  it("does not log out a second tab that refreshes with the token just replaced", async () => {
    const agent = request.agent(server)
    const first = cookieValue(await signIn(agent), AUTH_COOKIES.refresh)
    await agent.post("/api/auth/refresh").expect(200)

    const otherTab = await request(server)
      .post("/api/auth/refresh")
      .set("Cookie", `${AUTH_COOKIES.refresh}=${first}`)
      .expect(200)
    expect(setCookie(otherTab, AUTH_COOKIES.refresh)).toBeUndefined()
    await agent.get("/api/auth/me").expect(200)
  })

  it("keeps one session per device and signs out only the current one", async () => {
    const laptop = request.agent(server)
    const phone = request.agent(server)
    await signIn(laptop)
    await signIn(phone)

    const res = await laptop.post("/api/auth/sign-out").expect(200)
    const cleared = /Expires=Thu, 01 Jan 1970/
    expect(setCookie(res, AUTH_COOKIES.access)).toMatch(cleared)
    expect(setCookie(res, AUTH_COOKIES.refresh)).toMatch(cleared)
    expect(setCookie(res, AUTH_COOKIES.refresh)).toMatch(/Path=\/api\/auth/)
    expect(setCookie(res, AUTH_COOKIES.session)).toMatch(cleared)
    await laptop.get("/api/auth/me").expect(401)
    await laptop.post("/api/auth/refresh").expect(401)
    await phone.get("/api/auth/me").expect(200)
  })

  it("changes the password and signs out the other devices only", async () => {
    const laptop = request.agent(server)
    const phone = request.agent(server)
    await signIn(laptop)
    await signIn(phone)

    await laptop
      .post("/api/auth/change-password")
      .send({ currentPassword: "Wrong!Pass1", newPassword: "Ch4nged!Pass" })
      .expect(400)
    await laptop.get("/api/auth/me").expect(200)

    await laptop
      .post("/api/auth/change-password")
      .send({ currentPassword: password, newPassword: "Ch4nged!Pass" })
      .expect(200)
    password = "Ch4nged!Pass"

    await laptop.get("/api/auth/me").expect(200)
    await phone.get("/api/auth/me").expect(401)
    await signIn(request.agent(server))
  })

  it("resets the password once and signs out every device", async () => {
    const phone = request.agent(server)
    await signIn(phone)

    const known = await request(server)
      .post("/api/auth/forgot-password")
      .send({ email: credentials.email })
      .expect(200)
    const token = mailbox.reset
    const unknown = await request(server)
      .post("/api/auth/forgot-password")
      .send({ email: "ghost@example.com" })
      .expect(200)
    expect(known.body.data.message).toBe(unknown.body.data.message)

    await request(server)
      .post("/api/auth/reset-password")
      .send({ token, password: "N3w!Password" })
      .expect(200)
    await request(server)
      .post("/api/auth/reset-password")
      .send({ token, password: "An0ther!Pass" })
      .expect(400)
    password = "N3w!Password"

    await phone.get("/api/auth/me").expect(401)
    await signIn(request.agent(server))
  })

  it("blocks writes from another site and bodies that are not JSON", async () => {
    for (const origin of ["http://localhost:3000", "http://127.0.0.1:3000"]) {
      await request(server)
        .post("/api/auth/sign-in")
        .set("Origin", origin)
        .send({ email: credentials.email, password })
        .expect(200)
    }
    for (const origin of ["https://evil.example", "http://localhost:3001", "null"]) {
      await request(server)
        .post("/api/auth/sign-in")
        .set("Origin", origin)
        .send({ email: credentials.email, password })
        .expect(403)
    }
    await request(server)
      .post("/api/auth/sign-in")
      .set("Content-Type", "text/plain")
      .send("email=x")
      .expect(415)
  })

  it("exchanges a Google one-time code once and rejects replay", async () => {
    const code = await authService.loginWithGoogle({
      googleId: "google-uid-1",
      email: "google-only@example.com",
      name: "Google Only",
    })

    const agent = request.agent(server)
    const first = await agent
      .post("/api/auth/google/exchange")
      .send({ code })
      .expect(200)
    expect(first.body.data.user).toMatchObject({
      email: "google-only@example.com",
      hasPassword: false,
      isEmailVerified: true,
    })
    expect(setCookie(first, AUTH_COOKIES.access)).toMatch(/HttpOnly/)

    await request(server)
      .post("/api/auth/google/exchange")
      .send({ code })
      .expect(401)

    await agent
      .post("/api/auth/change-password")
      .send({ currentPassword: "AnyPassword!1", newPassword: "N3w!Password" })
      .expect(400)
  })

  it("lets the real owner replace a pending sign-up's password, and a reset verifies the email", async () => {
    const victim = { ...credentials, email: "victim@example.com" }
    const attackerPassword = "Att4cker!Pass"
    await request(server).post("/api/auth/sign-up").send({ ...victim, password: attackerPassword }).expect(201)
    await request(server).post("/api/auth/sign-up").send(victim).expect(201)
    await request(server)
      .post("/api/auth/verify-email")
      .send({ email: victim.email, otp: mailbox.verification })
      .expect(200)
    await request(server)
      .post("/api/auth/sign-in")
      .send({ email: victim.email, password: attackerPassword })
      .expect(401)
    await request(server)
      .post("/api/auth/sign-in")
      .send({ email: victim.email, password: victim.password })
      .expect(200)

    const pending = { ...credentials, email: "pending-reset@example.com" }
    await request(server).post("/api/auth/sign-up").send(pending).expect(201)
    await request(server).post("/api/auth/forgot-password").send({ email: pending.email }).expect(200)
    await request(server)
      .post("/api/auth/reset-password")
      .send({ token: mailbox.reset, password: "N3w!Password" })
      .expect(200)
    await request(server)
      .post("/api/auth/sign-in")
      .send({ email: pending.email, password: "N3w!Password" })
      .expect(200)
  })

  it("never lets parallel OTP guesses go over the 5-attempt cap", async () => {
    const temp = { ...credentials, email: "otp-race@example.com" }
    await request(server).post("/api/auth/sign-up").send(temp).expect(201)
    const otp = mailbox.verification
    const wrongOtp = otp === "999999" ? "888888" : "999999"

    const guesses = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(server).post("/api/auth/verify-email").send({ email: temp.email, otp: wrongOtp })
      )
    )
    expect(guesses.every((res) => res.status === 400)).toBe(true)
    const stored = await app
      .get<Connection>(getConnectionToken())
      .collection("users")
      .findOne({ email: temp.email })
    expect(stored?.emailVerificationAttempts).toBe(5)

    await request(server)
      .post("/api/auth/verify-email")
      .send({ email: temp.email, otp })
      .expect(400)
  })

  it("binds the Google OAuth state to a nonce cookie", async () => {
    const start = await request(server).get("/api/auth/google?next=/dashboard").expect(302)
    const nonce = cookieValue(start, "lc_oauth_state")
    expect(setCookie(start, "lc_oauth_state")).toMatch(/HttpOnly/)
    expect(new URL(start.headers.location).searchParams.get("state")).toBe(`${nonce}./dashboard`)

    const forged = await request(server)
      .get(`/api/auth/google/callback?code=forged&state=${nonce}./dashboard`)
      .expect(302)
    expect(forged.headers.location).toBe("http://localhost:3000/login?error=google")

    const cancelled = await request(server)
      .get(`/api/auth/google/callback?error=access_denied&state=${nonce}./dashboard`)
      .set("Cookie", `lc_oauth_state=${nonce}`)
      .expect(302)
    expect(cancelled.headers.location).toBe("http://localhost:3000/login?error=google")
  })

  it("never leaks internal details on unknown routes", async () => {
    const res = await request(server).get("/api/does-not-exist").expect(404)
    expect(res.body).toMatchObject({ success: false, statusCode: 404 })
  })
})
