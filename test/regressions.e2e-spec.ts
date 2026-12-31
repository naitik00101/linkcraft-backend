/**
 * One test per bug that was found and fixed, so none of them can quietly come back.
 * Every test creates its own accounts and can run alone: npm run test:e2e -- regressions -t "<name>"
 */

import request from "supertest"

import { eventBody, inDays, listingBody, startApp, type TestApp } from "./support/app"

describe("Regressions (e2e)", () => {
  let t: TestApp

  beforeAll(async () => {
    t = await startApp("linkcraft_regressions_e2e")
  })
  afterAll(() => t.stop())

  it("admin: removing an unknown listing is a 404 and leaves no audit row", async () => {
    const admin = await t.admin("Adm Remove")
    await admin.agent.post(`/api/admin/listings/${"0".repeat(24)}/remove`).expect(404)
    const audit = await admin.agent.get("/api/admin/audit").expect(200)
    expect(audit.body.data.items).toEqual([])
  })
})
