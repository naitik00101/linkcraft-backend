import type { ConfigService } from "@nestjs/config"
import type { Profile } from "passport-google-oauth20"

import type { Env } from "../../../config/env.validation"
import { GoogleStrategy } from "./google.strategy"

const strategy = new GoogleStrategy({ get: (key: string) => `test-${key}` } as unknown as ConfigService<Env, true>)

function validate(emails?: { value: string; verified: boolean }[]) {
  const done = jest.fn()
  strategy.validate("", "", { id: "g1", displayName: "Meera", emails } as Profile, done)
  return done
}

describe("GoogleStrategy", () => {
  it("accepts a verified email", () => {
    expect(validate([{ value: "m@example.com", verified: true }])).toHaveBeenCalledWith(null, {
      googleId: "g1",
      email: "m@example.com",
      name: "Meera",
    })
  })

  it("refuses an unverified or missing email, which could belong to someone else", () => {
    expect(validate([{ value: "victim@example.com", verified: false }])).toHaveBeenCalledWith(expect.any(Error), false)
    expect(validate()).toHaveBeenCalledWith(expect.any(Error), false)
  })
})
