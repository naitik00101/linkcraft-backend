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

  it("applications: a withdrawn applicant can apply again, a limited number of times", async () => {
    const company = await t.owner("Reapply Owner", "company")
    const member = await t.account("Reapply Member", ["member"])
    const listing = await company.agent.post("/api/listings").send(listingBody()).expect(201)
    const url = `/api/listings/${listing.body.data.id}/applications`

    const first = await member.agent.post(url).send({ note: "First" }).expect(201)
    await member.agent.post(url).send({ note: "Again" }).expect(409)
    await member.agent.post(`/api/applications/${first.body.data.id}/withdraw`).expect(200)

    const second = await member.agent.post(url).send({ note: "Second" }).expect(201)
    expect(second.body.data).toMatchObject({ id: first.body.data.id, status: "applied", note: "Second" })
    expect(second.body.data.history.map((h: { status: string }) => h.status)).toEqual([
      "applied",
      "withdrawn",
      "applied",
    ])

    // The third round is the last one, so nobody can flood the owner with alerts.
    await member.agent.post(`/api/applications/${first.body.data.id}/withdraw`).expect(200)
    await member.agent.post(url).send({}).expect(201)
    await member.agent.post(`/api/applications/${first.body.data.id}/withdraw`).expect(200)
    await member.agent.post(url).send({}).expect(409)
  })
})
