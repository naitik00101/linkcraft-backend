import { JOB_ROLE_CATEGORIES, JOB_ROLES, isJobRole, jobRoleCategories } from "@linkcraft/contracts"

describe("job role taxonomy", () => {
  it("gives every role exactly one family", () => {
    expect(new Set(JOB_ROLES).size).toBe(JOB_ROLES.length)
    expect(new Set(JOB_ROLE_CATEGORIES.map((c) => c.name)).size).toBe(JOB_ROLE_CATEGORIES.length)
    expect(JOB_ROLE_CATEGORIES.every((c) => c.roles.length > 0)).toBe(true)
  })

  it("keeps the listing categories as families so roles can match listings", () => {
    const names = JOB_ROLE_CATEGORIES.map((c) => c.name as string)
    for (const listingCategory of ["Design", "Engineering", "Marketing", "Product", "Writing", "Data", "Operations"]) {
      expect(names).toContain(listingCategory)
    }
  })

  it("maps roles to unique families and ignores unknown roles", () => {
    expect(isJobRole("Nurse")).toBe(true)
    expect(isJobRole("nurse")).toBe(false)
    expect(jobRoleCategories(["UI Designer", "UX Designer", "Nurse", "Wizard"])).toEqual(["Design", "Healthcare"])
  })
})
