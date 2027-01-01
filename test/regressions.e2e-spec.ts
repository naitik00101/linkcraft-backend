/**
 * One test per bug that was found and fixed, so none of them can quietly come back.
 * Every test creates its own accounts and can run alone: npm run test:e2e -- regressions -t "<name>"
 */

import { Types } from "mongoose"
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

  it("registrations: a cancelled attendee can return to the back of the queue, a removed one cannot", async () => {
    const organizer = await t.owner("Return Organizer", "organizer")
    const member = await t.account("Return Member", ["member"])
    const event = await organizer.agent.post("/api/events").send(eventBody({ capacity: 1 })).expect(201)
    const id = event.body.data.id
    await organizer.agent.post(`/api/events/${id}/publish`).expect(200)
    const register = (email: string) =>
      request(t.server).post(`/api/events/${id}/registrations`).send({ name: "Guest", email })

    await register(member.email).expect(201)
    await register("first-in-line@x.com").expect(201)
    await member.agent.post(`/api/events/${id}/registrations/cancel`).expect(200)
    const waiting = await register("second-in-line@x.com").expect(201)

    const back = await register(member.email).expect(201)
    expect(back.body.data.status).toBe("waitlist")
    expect(new Date(back.body.data.createdAt).getTime()).toBeGreaterThan(
      new Date(waiting.body.data.createdAt).getTime()
    )

    await organizer.agent.post(`/api/events/${id}/registrations/${waiting.body.data.id}/cancel`).expect(200)
    await register("second-in-line@x.com").expect(409)
    const detail = await request(t.server).get(`/api/events/${event.body.data.slug}`).expect(200)
    expect(detail.body.data.registeredCount).toBe(1)
  })

  it("messages: a long conversation opens on its newest messages", async () => {
    const company = await t.owner("Chat Owner", "company")
    const member = await t.account("Chat Member", ["member"])
    const listing = await company.agent.post("/api/listings").send(listingBody()).expect(201)
    const application = await member.agent
      .post(`/api/listings/${listing.body.data.id}/applications`)
      .send({})
      .expect(201)
    const applicationId = application.body.data.id
    const start = Date.now() - 60_000
    await t.db.collection("messages").insertMany(
      Array.from({ length: 205 }, (_, i) => ({
        applicationId: new Types.ObjectId(applicationId),
        senderId: new Types.ObjectId(member.id),
        senderName: "Chat Member",
        text: `Message ${i}`,
        createdAt: new Date(start + i),
        updatedAt: new Date(start + i),
      }))
    )
    const thread = await company.agent.get(`/api/applications/${applicationId}/messages`).expect(200)
    const texts = thread.body.data.map((m: { text: string }) => m.text)
    expect(texts).toHaveLength(200)
    expect(texts[0]).toBe("Message 5")
    expect(texts.at(-1)).toBe("Message 204")
  })

  it("saves: hides items that were removed or hidden, and rejects malformed ids", async () => {
    const company = await t.owner("Saves Owner", "company")
    const freelancer = await t.account("Saves Freelancer", ["freelancer"])
    const member = await t.account("Saves Member", ["member"])
    const admin = await t.admin("Saves Admin")
    const listing = await company.agent.post("/api/listings").send(listingBody()).expect(201)
    const profile = await freelancer.agent.patch("/api/profiles/me").send({ headline: "Writer" }).expect(200)
    const save = (targetType: string, targetId: string) =>
      member.agent.post("/api/saves").send({ targetType, targetId }).expect(200)
    await save("listing", listing.body.data.id)
    await save("freelancer", profile.body.data.id)
    expect((await member.agent.get("/api/me/saves")).body.data).toHaveLength(2)

    await admin.agent.post(`/api/admin/listings/${listing.body.data.id}/remove`).expect(200)
    await freelancer.agent.patch("/api/profiles/me").send({ isPublic: false }).expect(200)
    expect((await member.agent.get("/api/me/saves")).body.data).toEqual([])

    await member.agent.delete(`/api/saves?targetType=listing&targetId=${"z".repeat(24)}`).expect(404)
  })

  it("notifications: applicant links open a workspace the applicant really has", async () => {
    const company = await t.owner("Links Owner", "company")
    const freelancer = await t.account("Links Freelancer", ["freelancer"])
    const job = await company.agent.post("/api/listings").send(listingBody()).expect(201)
    const applied = await freelancer.agent
      .post(`/api/listings/${job.body.data.id}/applications`)
      .send({})
      .expect(201)
    const latestLink = async () =>
      (await freelancer.agent.get("/api/me/notifications").expect(200)).body.data.items[0].link

    await company.agent.post(`/api/applications/${applied.body.data.id}/messages`).send({ text: "Hi" }).expect(201)
    expect(await latestLink()).toBe("/dashboard/freelancer/messages")
    await company.agent
      .patch(`/api/applications/${applied.body.data.id}/status`)
      .send({ status: "shortlisted" })
      .expect(200)
    expect(await latestLink()).toBe("/dashboard/freelancer/applications")
  })

  it("listings: past the deadline they leave the public lists", async () => {
    const company = await t.owner("Deadline Owner", "company")
    const post = async (title: string, deadline?: string) =>
      (await company.agent.post("/api/listings").send(listingBody({ title, deadline })).expect(201)).body.data
    const expired = await post("Expired quokka", inDays(-1))
    const live = await post("Live quokka", inDays(1))
    const openEnded = await post("Open quokka")
    const titles = (rows: { title: string }[]) => rows.map((l) => l.title).sort()

    const found = await request(t.server).get("/api/listings?q=quokka").expect(200)
    expect(titles(found.body.data.items)).toEqual(["Live quokka", "Open quokka"])
    const page = await request(t.server).get(`/api/companies/${live.org.slug}`).expect(200)
    expect(titles(page.body.data.listings)).toEqual(["Live quokka", "Open quokka"])
    // The owner still sees it, and old links still open.
    expect((await company.agent.get("/api/me/listings").expect(200)).body.data).toHaveLength(3)
    await request(t.server).get(`/api/listings/${expired.id}`).expect(200)
    expect(openEnded.deadline).toBeNull()
  })

  it("listings: a deadline can be cleared, and a malformed company id is a 400", async () => {
    const company = await t.owner("Clear Owner", "company")
    const listing = await company.agent.post("/api/listings").send(listingBody({ deadline: inDays(3) })).expect(201)
    const cleared = await company.agent
      .patch(`/api/listings/${listing.body.data.id}`)
      .send({ deadline: null })
      .expect(200)
    expect(cleared.body.data.deadline).toBeNull()
    await request(t.server).get(`/api/listings?orgId=${"z".repeat(24)}`).expect(400)
  })

  it("events: staff roles of a published event are refused, not silently ignored", async () => {
    const organizer = await t.owner("Roles Organizer", "organizer")
    const event = await organizer.agent.post("/api/events").send(eventBody()).expect(201)
    const id = event.body.data.id
    const staffRoles = [{ role: "Host", slots: 2 }]
    const draft = await organizer.agent.patch(`/api/events/${id}`).send({ staffRoles }).expect(200)
    expect(draft.body.data.staffRoles).toHaveLength(1)
    await organizer.agent.post(`/api/events/${id}/publish`).expect(200)
    await organizer.agent.patch(`/api/events/${id}`).send({ staffRoles: [] }).expect(409)
  })

  it("overview: cancelled registrations are not counted", async () => {
    const organizer = await t.owner("Count Organizer", "organizer")
    const member = await t.account("Count Member", ["member"])
    const event = await organizer.agent.post("/api/events").send(eventBody()).expect(201)
    const id = event.body.data.id
    await organizer.agent.post(`/api/events/${id}/publish`).expect(200)
    await request(t.server)
      .post(`/api/events/${id}/registrations`)
      .send({ name: "Count", email: member.email })
      .expect(201)
    const registrations = async () =>
      (await member.agent.get("/api/me/overview").expect(200)).body.data.counts.registrations
    expect(await registrations()).toBe(1)
    await member.agent.post(`/api/events/${id}/registrations/cancel`).expect(200)
    expect(await registrations()).toBe(0)
  })

  it("sign-in: an expired lock gives back all five attempts", async () => {
    const member = await t.account("Lock Member", ["member"])
    const signIn = (password: string) =>
      request(t.server).post("/api/auth/sign-in").send({ email: member.email, password })
    for (let i = 0; i < 5; i += 1) await signIn("Wrong!Pass1").expect(401)
    await signIn("Str0ng!Pass").expect(429)

    await t.db
      .collection("users")
      .updateOne({ email: member.email }, { $set: { loginLockedUntil: new Date(Date.now() - 1000) } })
    await signIn("Wrong!Pass1").expect(401)
    await signIn("Str0ng!Pass").expect(200)
  })

  it("google: a cancelled or failed consent returns to the login page", async () => {
    const start = await request(t.server)
      .get("/api/auth/google?next=%2Fdashboard%2Fmember&nonce=abcdefghijklmnop1234")
      .expect(302)
    const state = new URL(start.headers.location).searchParams.get("state")!
    expect(Object.fromEntries(new URLSearchParams(state))).toEqual({
      next: "/dashboard/member",
      nonce: "abcdefghijklmnop1234",
    })

    const denied = await request(t.server)
      .get(`/api/auth/google/callback?error=access_denied&state=${encodeURIComponent(state)}`)
      .expect(302)
    expect(denied.headers.location).toBe(
      "http://localhost:3000/login?error=google&next=%2Fdashboard%2Fmember"
    )
  })

  it("contact: messages are stored for admins, emailed to support and can be marked handled", async () => {
    const admin = await t.admin("Contact Admin")
    const member = await t.account("Contact Member", ["member"])
    const body = {
      name: "Asha",
      email: "Asha@Example.com",
      topic: "Something else",
      message: "How do I verify my page?",
    }
    await request(t.server).post("/api/contact").send({ ...body, message: "Hi" }).expect(400)
    await request(t.server).post("/api/contact").send({ ...body, topic: "Spam" }).expect(400)
    await request(t.server).post("/api/contact").send(body).expect(200)
    expect(t.outbox.find((m) => m.method === "sendContactMessage")?.args).toEqual([
      "support@example.com",
      { ...body, email: "asha@example.com" },
    ])

    await member.agent.get("/api/admin/contact-messages").expect(403)
    const inbox = await admin.agent.get("/api/admin/contact-messages?status=open").expect(200)
    expect(inbox.body.data.items[0]).toMatchObject({ name: "Asha", status: "open" })
    const id = inbox.body.data.items[0].id
    await admin.agent.post(`/api/admin/contact-messages/${id}/handled`).expect(200)
    await admin.agent.post(`/api/admin/contact-messages/${id}/handled`).expect(404)
    const audit = await admin.agent.get("/api/admin/audit").expect(200)
    expect(audit.body.data.items.filter((a: { targetId: string }) => a.targetId === id)).toHaveLength(1)
    expect((await admin.agent.get("/api/admin/contact-messages?status=open")).body.data.total).toBe(0)
  })

  it("location: country, state and city are saved, filtered together and optional", async () => {
    const pune = { country: "India", state: "Maharashtra", city: "Pune" }
    const company = await t.owner("Place Owner", "company")
    const organizer = await t.owner("Place Organizer", "organizer")
    const freelancer = await t.account("Place Freelancer", ["freelancer"])

    const org = await company.agent.patch("/api/orgs/me").send({ kind: "company", ...pune }).expect(200)
    expect(org.body.data).toMatchObject(pune)
    const profile = await freelancer.agent.patch("/api/profiles/me").send({ headline: "Editor", ...pune }).expect(200)
    expect(profile.body.data).toMatchObject(pune)
    const inPune = await company.agent.post("/api/listings").send(listingBody({ title: "Axolotl", ...pune })).expect(201)
    expect(inPune.body.data).toMatchObject(pune)
    const noPlace = await company.agent.post("/api/listings").send(listingBody({ title: "Axolotl two" })).expect(201)
    expect(noPlace.body.data).toMatchObject({ country: "", state: "", city: "" })
    const event = await organizer.agent.post("/api/events").send(eventBody({ title: "Axolotl", ...pune })).expect(201)
    await organizer.agent.post(`/api/events/${event.body.data.id}/publish`).expect(200)

    const total = async (path: string) => (await request(t.server).get(`/api/${path}`).expect(200)).body.data.total
    expect(await total("listings?q=axolotl")).toBe(2)
    for (const list of ["listings", "events", "freelancers"]) {
      expect(await total(`${list}?country=India`)).toBe(1)
      expect(await total(`${list}?country=India&state=Maharashtra&city=Pune`)).toBe(1)
      expect(await total(`${list}?country=India&state=Karnataka`)).toBe(0)
    }

    // Changing one field leaves the place alone, and an old row without the new fields still loads.
    const renamed = await company.agent.patch(`/api/listings/${inPune.body.data.id}`).send({ title: "Renamed" }).expect(200)
    expect(renamed.body.data).toMatchObject(pune)
    await t.db
      .collection("listings")
      .updateOne({ _id: new Types.ObjectId(inPune.body.data.id as string) }, { $unset: { country: "", state: "" } })
    const old = await request(t.server).get(`/api/listings/${inPune.body.data.id}`).expect(200)
    expect(old.body.data).toMatchObject({ country: "", state: "", city: "Pune" })
    expect(await total("listings?country=India&state=Maharashtra&city=Pune")).toBe(1)
    expect(await total("listings?country=India&state=Maharashtra")).toBe(0)
  })
})
