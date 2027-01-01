import { validateEnv } from "./env.validation"

const secrets = {
  JWT_ACCESS_SECRET: "a".repeat(32),
  JWT_REFRESH_SECRET: "b".repeat(32),
  GOOGLE_CLIENT_ID: "test-google-client-id",
  GOOGLE_CLIENT_SECRET: "test-google-client-secret",
  GOOGLE_CALLBACK_URL: "http://localhost:4000/api/auth/google/callback",
}

describe("validateEnv", () => {
  it("applies defaults and coerces numbers", () => {
    const env = validateEnv({ ...secrets, PORT: "5000", SMTP_HOST: "" })
    expect(env.PORT).toBe(5000)
    expect(env.JWT_ACCESS_TTL_SECONDS).toBe(900)
    expect(env.SMTP_HOST).toBeUndefined()
  })

  it("trusts no proxy unless told which one", () => {
    expect(validateEnv(secrets).TRUST_PROXY).toBe(false)
    expect(validateEnv({ ...secrets, TRUST_PROXY: "loopback" }).TRUST_PROXY).toBe("loopback")
    expect(validateEnv({ ...secrets, TRUST_PROXY: "1" }).TRUST_PROXY).toBe(1)
    expect(() => validateEnv({ ...secrets, TRUST_PROXY: "true" })).toThrow(/TRUST_PROXY/)
  })

  it("allows only the frontend origin unless more are listed", () => {
    expect(validateEnv(secrets).ALLOWED_ORIGINS).toEqual(["http://localhost:3000"])
    const env = validateEnv({
      ...secrets,
      ALLOWED_ORIGINS: "http://localhost:3000, http://127.0.0.1:3000",
    })
    expect(env.ALLOWED_ORIGINS).toEqual(["http://localhost:3000", "http://127.0.0.1:3000"])
  })

  it("always allows the FRONTEND_URL origin, so changing it needs no other edit", () => {
    expect(validateEnv({ ...secrets, ALLOWED_ORIGINS: "http://127.0.0.1:3000" }).ALLOWED_ORIGINS).toEqual([
      "http://localhost:3000",
      "http://127.0.0.1:3000",
    ])
    expect(
      validateEnv({ ...secrets, FRONTEND_URL: "https://new.example.com/", ALLOWED_ORIGINS: "http://localhost:3000" })
        .ALLOWED_ORIGINS
    ).toEqual(["https://new.example.com", "http://localhost:3000"])
  })

  it("rejects origins that are malformed or not https in production", () => {
    expect(() => validateEnv({ ...secrets, ALLOWED_ORIGINS: "http://localhost:3000/" })).toThrow(
      /ALLOWED_ORIGINS/
    )
    expect(() => validateEnv({ ...secrets, ALLOWED_ORIGINS: "*" })).toThrow(/ALLOWED_ORIGINS/)
    expect(() =>
      validateEnv({ ...secrets, NODE_ENV: "production", FRONTEND_URL: "http://app.example.com" })
    ).toThrow(/https/)
    const production = validateEnv({
      ...secrets,
      NODE_ENV: "production",
      FRONTEND_URL: "https://app.example.com",
      SMTP_HOST: "smtp.example.com",
    })
    expect(production.ALLOWED_ORIGINS).toEqual(["https://app.example.com"])
  })

  it("fails fast when secrets are missing or short", () => {
    expect(() => validateEnv({})).toThrow(/JWT_ACCESS_SECRET/)
    expect(() => validateEnv({ ...secrets, JWT_REFRESH_SECRET: "short" })).toThrow(
      /JWT_REFRESH_SECRET/
    )
  })
})
