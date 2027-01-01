/**
 * Demo data for local development: one account per role, a verified company and organizer,
 * freelancers, listings and events. Refuses to run when users already exist so real data is never touched.
 */

import { NestFactory } from "@nestjs/core"
import { getModelToken } from "@nestjs/mongoose"
import * as bcrypt from "bcryptjs"
import { Model } from "mongoose"
import type { UserRole } from "@linkcraft/contracts"

import { AppModule } from "./app.module"
import { makeSlug } from "./common/utils/query.util"
import {
  EventDoc,
  ListingDoc,
  MODELS,
  OrgDoc,
  ProfileDoc,
} from "./modules/domain/models"
import { User } from "./modules/users/schemas/user.schema"

const PASSWORD = "Demo@12345"
const DAY = 86_400_000

// State of each demo city, so the location filters have data to work with.
const STATE_OF: Record<string, string> = {
  Bengaluru: "Karnataka",
  Pune: "Maharashtra",
  Mumbai: "Maharashtra",
  Delhi: "Delhi",
}
const place = (city: string) => (city ? { country: "India", state: STATE_OF[city], city } : {})

const freelancers = [
  { name: "Ananya Desai", headline: "Brand and product designer", category: "Design", city: "Bengaluru", skills: ["Figma", "Branding", "Design systems"], rate: "From ₹1,500/hr", years: 6 },
  { name: "Rohan Mehta", headline: "Full-stack engineer (React, Node)", category: "Engineering", city: "Pune", skills: ["React", "Node.js", "MongoDB"], rate: "From ₹2,000/hr", years: 8 },
  { name: "Meera Nair", headline: "Content strategist and writer", category: "Writing", city: "Mumbai", skills: ["Copywriting", "SEO", "Editing"], rate: "From ₹900/hr", years: 4 },
  { name: "Kabir Singh", headline: "Growth marketer for early-stage startups", category: "Marketing", city: "Delhi", skills: ["Paid ads", "Analytics", "Email"], rate: "From ₹1,200/hr", years: 5 },
]

const listings = [
  { type: "job", title: "Senior Product Designer", category: "Design", mode: "hybrid", level: "senior", city: "Bengaluru", pay: "₹28–38 LPA", description: "Own the end-to-end design of our checkout experience.\nYou will work with product and engineering every day." },
  { type: "job", title: "Frontend Engineer", category: "Engineering", mode: "remote", level: "mid", city: "", pay: "₹18–26 LPA", description: "Build fast, accessible interfaces in React and Next.js." },
  { type: "job", title: "Marketing Associate", category: "Marketing", mode: "on-site", level: "entry", city: "Pune", pay: "₹6–9 LPA", description: "Run campaigns, write copy and report on growth experiments." },
  { type: "project", title: "Brand identity for a D2C launch", category: "Design", mode: "remote", level: "any", city: "", pay: "₹60,000 fixed", description: "Logo, colour system and a small brand guide for a new snack brand." },
  { type: "project", title: "Landing page and CMS setup", category: "Engineering", mode: "remote", level: "any", city: "", pay: "₹45,000 fixed", description: "Design-to-code build of a marketing site with a headless CMS." },
  { type: "project", title: "Product explainer video script", category: "Writing", mode: "remote", level: "any", city: "", pay: "₹15,000 fixed", description: "A 90-second script and storyboard for our product explainer." },
  { type: "collaboration", title: "Co-build a community newsletter", category: "Writing", mode: "remote", level: "any", city: "", pay: "Revenue share", description: "Looking for an editor and a designer to launch a weekly newsletter." },
  { type: "collaboration", title: "Open-source design tokens toolkit", category: "Engineering", mode: "hybrid", level: "senior", city: "Bengaluru", pay: "Unpaid", description: "A small team shipping design tokens tooling for startups." },
] as const

/** Creates the demo data. Every account shares one demo password. */
async function seed(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error", "warn"] })
  const users = app.get<Model<User>>(getModelToken(User.name))
  const orgs = app.get<Model<OrgDoc>>(getModelToken(MODELS.org))
  const profiles = app.get<Model<ProfileDoc>>(getModelToken(MODELS.profile))
  const listingModel = app.get<Model<ListingDoc>>(getModelToken(MODELS.listing))
  const events = app.get<Model<EventDoc>>(getModelToken(MODELS.event))

  if (await users.exists({})) {
    console.log("Database already has users. Drop it first to re-seed.")
    await app.close()
    return
  }

  // One shared dev password for every demo account; never used outside local seeding.
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const user = (name: string, email: string, roles: UserRole[]) =>
    users.create({ name, email, passwordHash, roles, isEmailVerified: true })

  await user("Ada Admin", "admin@linkcraft.dev", ["member", "admin"])
  await user("Aarav Sharma", "member@linkcraft.dev", ["member"])
  const owner = await user("Acme Owner", "company@linkcraft.dev", ["member", "company"])
  const organizer = await user("Pixel Organizer", "organizer@linkcraft.dev", ["member", "organizer"])

  const company = await orgs.create({
    ownerId: owner._id,
    kind: "company",
    name: "Acme Studio",
    slug: makeSlug("Acme Studio"),
    about: "A product studio building tools for creative teams.",
    website: "https://acme.example",
    ...place("Bengaluru"),
    category: "Design",
    trust: "verified",
  })
  const events_org = await orgs.create({
    ownerId: organizer._id,
    kind: "organizer",
    name: "Pixel Events",
    slug: makeSlug("Pixel Events"),
    about: "Community meetups and workshops for builders.",
    website: "https://pixel.example",
    ...place("Pune"),
    category: "Meetup",
    trust: "verified",
  })

  // Freelancer users each get a public profile so the directory is not empty.
  for (const f of freelancers) {
    const person = await user(f.name, `${f.name.split(" ")[0].toLowerCase()}@linkcraft.dev`, ["member", "freelancer"])
    await profiles.create({
      userId: person._id,
      slug: makeSlug(f.name),
      name: f.name,
      headline: f.headline,
      about: `${f.name} has ${f.years} years of experience and works with startups and small teams.`,
      category: f.category,
      ...place(f.city),
      availability: "Available now",
      rate: f.rate,
      yearsExperience: f.years,
      skills: f.skills,
      isFreelancer: true,
      services: [{ title: `${f.category} sprint`, price: "₹40,000", time: "1 week" }],
      projects: [{ title: "Selected work", desc: "Case studies available on request." }],
      experience: [{ role: f.headline, org: "Independent", when: `${f.years} years` }],
    })
  }

  // Spread listings across the demo company so search filters have varied data.
  for (const [i, l] of listings.entries()) {
    await listingModel.create({
      ...l,
      ...place(l.city),
      orgId: company._id,
      ownerId: owner._id,
      deadline: new Date(Date.now() + (7 + i) * DAY),
    })
  }

  // Helper: builds a published event N days from now; registeredCount is preset so waitlist/near-full states are visible.
  const event = (title: string, days: number, category: string, capacity: number, registeredCount: number, staffRoles: { role: string; slots: number; pay: string }[]) =>
    events.create({
      orgId: events_org._id,
      ownerId: organizer._id,
      slug: makeSlug(title),
      title,
      about: `${title}: an evening of talks, demos and networking for builders in Pune.`,
      ...place("Pune"),
      venue: "Pixel Hub, Koregaon Park",
      startsAt: new Date(Date.now() + days * DAY),
      mode: "on-site",
      category,
      capacity,
      registeredCount,
      status: "published",
      staffRoles: staffRoles.map((r) => ({ ...r, filled: 0 })),
      schedule: [
        { time: "18:00", what: "Doors open" },
        { time: "18:30", what: "Talks" },
        { time: "20:00", what: "Networking" },
      ],
    })

  await event("Founders Demo Night", 9, "Pitch night", 60, 58, [
    { role: "Registration desk", slots: 2, pay: "Free entry + meal" },
    { role: "Photographer", slots: 1, pay: "₹3,000" },
  ])
  await event("Design Systems Workshop", 16, "Workshop", 40, 12, [])
  await event("Pune Builders Meetup", 23, "Meetup", 120, 30, [{ role: "Volunteer", slots: 5, pay: "Free entry" }])

  console.log(`Seeded. Every account uses the password ${PASSWORD}`)
  console.log("admin@linkcraft.dev, member@linkcraft.dev, company@linkcraft.dev, organizer@linkcraft.dev, ananya@linkcraft.dev")
  await app.close()
}

void seed()
