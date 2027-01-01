import { landingRole, visibleRoles } from "@linkcraft/contracts"

describe("role rules", () => {
  it("visibleRoles keeps the user's order and drops hidden roles", () => {
    expect(visibleRoles({ roles: ["freelancer", "company", "organizer"], hiddenRoles: ["company"] })).toEqual([
      "freelancer",
      "organizer",
    ])
  })

  it("visibleRoles falls back to every role when all are hidden, and to member when there are none", () => {
    expect(visibleRoles({ roles: ["member", "company"], hiddenRoles: ["member", "company"] })).toEqual([
      "member",
      "company",
    ])
    expect(visibleRoles({ roles: [] })).toEqual(["member"])
  })

  it("landingRole opens the last role by default", () => {
    expect(landingRole({ roles: ["freelancer", "company"], lastRole: "company", loginRole: "last" })).toBe("company")
    expect(landingRole({ roles: ["freelancer", "company"], lastRole: null })).toBe("freelancer")
  })

  it("landingRole prefers a fixed login role over the last role", () => {
    expect(landingRole({ roles: ["freelancer", "company"], lastRole: "freelancer", loginRole: "company" })).toBe(
      "company"
    )
  })

  it("landingRole falls back to the first visible role when the pick is hidden or missing", () => {
    expect(
      landingRole({ roles: ["freelancer", "company"], hiddenRoles: ["company"], lastRole: "company", loginRole: "last" })
    ).toBe("freelancer")
    expect(landingRole({ roles: ["member", "freelancer"], hiddenRoles: ["member"], loginRole: "member" })).toBe(
      "freelancer"
    )
    expect(landingRole({ roles: ["member"], lastRole: "company" })).toBe("member")
  })
})
