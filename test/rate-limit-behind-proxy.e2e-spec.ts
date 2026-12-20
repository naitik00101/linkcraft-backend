process.env.NODE_ENV = "development"
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/linkcraft_e2e"
process.env.JWT_ACCESS_SECRET = "e2e-access-secret-at-least-32-characters"
process.env.JWT_REFRESH_SECRET = "e2e-refresh-secret-at-least-32-characters"
process.env.GOOGLE_CLIENT_ID = "e2e-google-client-id"
process.env.GOOGLE_CLIENT_SECRET = "e2e-google-client-secret"
process.env.GOOGLE_CALLBACK_URL = "http://localhost:4000/api/auth/google/callback"
process.env.FRONTEND_URL = "http://localhost:3000"
process.env.ALLOWED_ORIGINS = "http://localhost:3000"
process.env.TRUST_PROXY = "loopback"
process.env.BCRYPT_ROUNDS = "4"
process.env.SMTP_HOST = ""

import type { NestExpressApplication } from "@nestjs/platform-express"
import { Test } from "@nestjs/testing"
import request from "supertest"

import { AppModule } from "../src/app.module"
import { setupApp } from "../src/app.setup"

// With a trusted proxy configured, the limiter keys on the address the proxy appended, so each real client gets its own bucket.
describe("Rate limiting behind a trusted proxy (e2e)", () => {
  let app: NestExpressApplication

  const attempt = (forwardedFor: string) =>
    request(app.getHttpServer())
      .post("/api/auth/sign-in")
      .set("X-Forwarded-For", forwardedFor)
      .send({ email: "nobody@example.com", password: "Wrong!Pass1" })

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication<NestExpressApplication>()
    setupApp(app)
    await app.init()
  })

  afterAll(() => app.close())

  it("limits each client by the address the edge proxy appended", async () => {
    for (let i = 1; i <= 10; i += 1) await attempt(`198.51.100.${i}, 192.0.2.10`).expect(401)
    await attempt("198.51.100.99, 192.0.2.10").expect(429)
    await attempt("192.0.2.20").expect(401)
  })
})
