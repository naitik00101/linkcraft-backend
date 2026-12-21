import { generateOpaqueToken, generateOtp, hashToken, safeEqual } from "./token.util"

describe("token utils", () => {
  it("generates unique 64 char tokens", () => {
    const a = generateOpaqueToken()
    expect(a).toHaveLength(64)
    expect(a).not.toBe(generateOpaqueToken())
  })

  it("generates 6-digit numeric OTP codes", () => {
    for (let i = 0; i < 20; i += 1) {
      expect(generateOtp()).toMatch(/^\d{6}$/)
    }
  })

  it("hashes deterministically without exposing the token", () => {
    expect(hashToken("abc")).toBe(hashToken("abc"))
    expect(hashToken("abc")).not.toContain("abc")
  })

  it("compares safely including different lengths", () => {
    expect(safeEqual("abc", "abc")).toBe(true)
    expect(safeEqual("abc", "abd")).toBe(false)
    expect(safeEqual("abc", "abcd")).toBe(false)
  })
})
