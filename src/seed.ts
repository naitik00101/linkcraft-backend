/**
 * Demo data for local development: one account per role, companies, a company-hosted events org,
 * independent organizers, freelancers, listings, events, applications, messages, invites,
 * profile views, saves and notifications; events hire paid crew through staff applications. Every count shown in the UI is backed by real rows.
 * Refuses to run when users already exist.
 */

import { NestFactory } from "@nestjs/core"
import { getModelToken } from "@nestjs/mongoose"
import * as bcrypt from "bcryptjs"
import { Model, Types } from "mongoose"
import { isJobRole, isSignupRole, onboardingGaps } from "@linkcraft/contracts"
import type {
  OrgSize,
  ApplicationStatus,
  EmploymentType,
  EventMode,
  EventStatus,
  ExperienceLevel,
  ListingType,
  UserRole,
  WorkMode,
} from "@linkcraft/contracts"

import { AppModule } from "./app.module"
import { makeSlug } from "./common/utils/query.util"
import {
  ApplicationDoc,
  EventDoc,
  InviteDoc,
  Lean,
  ListingDoc,
  MessageDoc,
  MODELS,
  NotificationDoc,
  OrgDoc,
  ProfileDoc,
  ProfileVisitDoc,
  SaveDoc,
} from "./modules/domain/models"
import { User } from "./modules/users/schemas/user.schema"

const PASSWORD = "Demo@12345"
const DAY = 86_400_000
const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms)
const ahead = (ms: number) => new Date(Date.now() + ms)

// State of each demo city, so the location filters have data to work with.
const STATE_OF: Record<string, string> = {
  Bengaluru: "Karnataka",
  Pune: "Maharashtra",
  Mumbai: "Maharashtra",
  Delhi: "Delhi",
}
const place = (city: string) => (city ? { country: "India", state: STATE_OF[city], city } : {})
const accounts: { name: string; email: string; roles: UserRole[]; lastRole: UserRole }[] = [
  { name: "Ada Admin", email: "admin@linkcraft.dev", roles: ["member", "admin"], lastRole: "admin" },
  { name: "Nisha Rao", email: "member@linkcraft.dev", roles: ["member"], lastRole: "member" },
  { name: "Riya Mehta", email: "company@linkcraft.dev", roles: ["freelancer", "company", "organizer"], lastRole: "company" },
  { name: "Kunal Shah", email: "organizer@linkcraft.dev", roles: ["organizer"], lastRole: "organizer" },
  { name: "Neha Joshi", email: "orbit@linkcraft.dev", roles: ["organizer"], lastRole: "organizer" },
  { name: "Vikram Nair", email: "northwind@linkcraft.dev", roles: ["company"], lastRole: "company" },
  { name: "Sana Ali", email: "kitelabs@linkcraft.dev", roles: ["company"], lastRole: "company" },
  { name: "Rohan Verma", email: "bloom@linkcraft.dev", roles: ["company"], lastRole: "company" },
  { name: "Ira Kulkarni", email: "devcircle@linkcraft.dev", roles: ["company"], lastRole: "company" },
  { name: "Meera Iyer", email: "meera@linkcraft.dev", roles: ["freelancer"], lastRole: "freelancer" },
  { name: "Zoya Khan", email: "zoya@linkcraft.dev", roles: ["freelancer"], lastRole: "freelancer" },
  { name: "Dev Patel", email: "dev@linkcraft.dev", roles: ["freelancer"], lastRole: "freelancer" },
  { name: "Kabir Rao", email: "kabir@linkcraft.dev", roles: ["freelancer"], lastRole: "freelancer" },
  { name: "Ananya Desai", email: "ananya@linkcraft.dev", roles: ["freelancer"], lastRole: "freelancer" },
  ...[
    "Aarav Sharma",
    "Ishaan Gupta",
    "Tara Menon",
    "Rahul Bose",
    "Kavya Reddy",
    "Farhan Ali",
    "Pooja Nair",
    "Siddharth Jain",
    "Leela Das",
    "Omar Sheikh",
  ].map((name) => ({
    name,
    email: `${name.split(" ")[0].toLowerCase()}@linkcraft.dev`,
    roles: ["member"] as UserRole[],
    lastRole: "member" as UserRole,
  })),
]

const freelancers = [
  {
    name: "Meera Iyer",
    headline: "Illustrator and brand designer",
    category: "Design",
    city: "Bengaluru",
    availability: "Available now",
    skills: ["Illustration", "Branding", "Packaging", "Brand identity"],
    rate: "₹45,000 per project",
    years: 6,
    projects: [
      { title: "Nova Identity", desc: "Complete brand system and packaging artwork.", image: "" },
      { title: "Studio Launch", desc: "Custom editorial illustrations and launch kit.", image: "" },
      { title: "Bloom Brand Guide", desc: "Color tokens, icons, and web art direction.", image: "" },
    ],
  },
  {
    name: "Zoya Khan",
    headline: "Brand identity designer",
    category: "Design",
    city: "Remote",
    availability: "Available now",
    skills: ["Typography", "Logo design", "Brand identity", "Editorial"],
    rate: "₹40,000 per project",
    years: 5,
    projects: [
      { title: "Aa Type Specimen", desc: "Display serif pairing and brand typography system.", image: "" },
      { title: "Monochrome Fintech", desc: "Minimal logo mark and brand guidelines.", image: "" },
    ],
  },
  {
    name: "Dev Patel",
    headline: "Motion and 3D designer",
    category: "Design",
    city: "Pune",
    availability: "From 11 Jan",
    skills: ["Motion", "3D", "Product animation", "After Effects"],
    rate: "₹55,000 per project",
    years: 7,
    projects: [
      { title: "Product Keynote Reel", desc: "3D product reveal and UI choreography.", image: "" },
      { title: "Interactive Hero Motion", desc: "Lightweight Lottie and WebGL motion assets.", image: "" },
    ],
  },
  {
    name: "Kabir Rao",
    headline: "Illustrator for apps and games",
    category: "Design",
    city: "Remote",
    availability: "Available now",
    skills: ["Icons", "UI", "Illustration", "Design systems"],
    rate: "₹35,000 per project",
    years: 5,
    projects: [
      { title: "Game Hub Icon Pack", desc: "Custom dual-tone vector icon library.", image: "" },
      { title: "Onboarding Story Scenes", desc: "Illustrated product walkthrough scenes.", image: "" },
    ],
  },
  {
    name: "Ananya Desai",
    headline: "Full-stack product engineer (React, Node)",
    category: "Engineering",
    city: "Bengaluru",
    availability: "Limited",
    skills: ["React", "TypeScript", "Node.js", "Next.js"],
    rate: "From ₹2,000/hr",
    years: 8,
    projects: [{ title: "SaaS Analytics Portal", desc: "Next.js dashboard and API pipeline.", image: "" }],
  },
]

const orgSpecs: (Pick<OrgDoc, "kind" | "name" | "about" | "city" | "category" | "trust" | "size"> & { owner: string; parent?: string })[] = [
  { owner: "Riya Mehta", kind: "company", name: "Acme Studio", about: "Hiring, talent and events for your design and product studio in Bengaluru.", city: "Bengaluru", category: "Design", trust: "pending" , size: "11-50" as OrgSize},
  { owner: "Riya Mehta", kind: "organizer", name: "Acme Meetups", parent: "Acme Studio", about: "Events organization inside Acme Studio hosting design systems talks and hands-on sessions.", city: "Bengaluru", category: "Meetup", trust: "verified" , size: "1-10" as OrgSize},
  { owner: "Kunal Shah", kind: "organizer", name: "Pixel Events", about: "Design community meetups in Bengaluru, run by a small crew of volunteers and paid staff.", city: "Bengaluru", category: "Meetup", trust: "verified" , size: "1-10" as OrgSize},
  { owner: "Neha Joshi", kind: "organizer", name: "Orbit Events", about: "Founder nights and developer meetups across India.", city: "Bengaluru", category: "Meetup", trust: "verified" , size: "11-50" as OrgSize},
  { owner: "Vikram Nair", kind: "company", name: "Northwind Labs", about: "Fintech software team building developer and customer tools in Bengaluru.", city: "Bengaluru", category: "Engineering", trust: "verified" , size: "51-200" as OrgSize},
  { owner: "Sana Ali", kind: "company", name: "Kite Labs", about: "Design tooling studio focused on multi-brand design systems.", city: "Bengaluru", category: "Design", trust: "verified" , size: "11-50" as OrgSize},
  { owner: "Rohan Verma", kind: "company", name: "Bloom Health", about: "Digital health platform making preventive care approachable.", city: "Remote", category: "Design", trust: "verified" , size: "201-1000" as OrgSize},
  { owner: "Ira Kulkarni", kind: "company", name: "DevCircle", about: "Developer community publishing open-source tooling and docs.", city: "Remote", category: "Engineering", trust: "verified" , size: "1-10" as OrgSize},
]

const listingSpecs: {
  org: string
  type: ListingType
  title: string
  category: string
  mode: WorkMode
  level: ExperienceLevel
  city?: string
  pay: string
  description: string
  postedAgo: number
  closeReason?: string
}[] = [
  { org: "Acme Studio", type: "job", title: "Senior Product Designer", category: "Design", mode: "hybrid", level: "senior", city: "Bengaluru", pay: "₹28–38 LPA", description: "Own core product workflows and ship with engineering every week.", postedAgo: 6 * DAY },
  { org: "Acme Studio", type: "project", title: "Brand illustration for launch", category: "Design", mode: "remote", level: "any", pay: "₹60,000 fixed", description: "Custom illustration system and launch visual assets for our Q1 release.", postedAgo: DAY },
  { org: "Acme Studio", type: "collaboration", title: "Motion design collab", category: "Design", mode: "remote", level: "mid", pay: "Co-credit", description: "Short motion case-study series with studio designers.", postedAgo: 20 * DAY, closeReason: "Team selected" },
  { org: "Northwind Labs", type: "project", title: "React Developer Required", category: "Engineering", mode: "remote", level: "mid", pay: "₹1,20,000 fixed", description: "We are rebuilding our customer dashboard in React and TypeScript. We need a developer who also cares about design: someone who can turn our Figma screens into clean, accessible components and help us start a small design system.", postedAgo: 2 * HOUR },
  { org: "Northwind Labs", type: "job", title: "Product Designer", category: "Design", mode: "remote", level: "mid", pay: "₹18–24 LPA", description: "Partner with engineers on developer and fintech product surfaces. Figma & UX research.", postedAgo: 5 * HOUR },
  { org: "Northwind Labs", type: "project", title: "Brand refresh for a fintech app", category: "Design", mode: "remote", level: "any", pay: "₹75,000 fixed", description: "Refine brand system, typography, and app onboarding illustrations.", postedAgo: 5 * DAY },
  { org: "Kite Labs", type: "job", title: "UX Lead", category: "Design", mode: "on-site", level: "senior", city: "Bengaluru", pay: "₹32–42 LPA", description: "Lead UX architecture across Kite Labs design tooling.", postedAgo: 7 * DAY },
  { org: "Kite Labs", type: "project", title: "Marketing site refresh", category: "Design", mode: "remote", level: "any", pay: "₹55,000 fixed", description: "Design and build interactive landing pages for our v3 launch.", postedAgo: 6 * DAY },
  { org: "Bloom Health", type: "job", title: "Junior UI Designer", category: "Design", mode: "remote", level: "entry", pay: "₹8–12 LPA", description: "Work on patient mobile flows, UI components, and usability testing.", postedAgo: 4 * DAY },
  { org: "Bloom Health", type: "project", title: "Design system for a health app", category: "Design", mode: "remote", level: "mid", pay: "₹50,000 fixed", description: "Document and tokenize our core Figma library.", postedAgo: DAY },
  { org: "DevCircle", type: "collaboration", title: "Design system docs", category: "Engineering", mode: "remote", level: "any", pay: "Open source", description: "Co-author interactive docs and accessibility guides for open-source design tokens.", postedAgo: 9 * DAY },
  { org: "DevCircle", type: "collaboration", title: "Open-source icon set", category: "Design", mode: "remote", level: "any", pay: "Open source", description: "Build 120 crisp 24px icons for community apps.", postedAgo: 2 * DAY },
]

const eventSpecs: {
  org: string
  title: string
  about: string
  city: string
  venue: string
  startsAt: Date
  mode: EventMode
  category: string
  capacity: number
  status: EventStatus
  staffRoles?: { role: string; slots: number; pay: string; deadline?: Date }[]
  schedule?: { time: string; what: string }[]
}[] = [
  {
    org: "Pixel Events",
    title: "Design Meetup Bengaluru #12",
    about: "A 200-person design meetup with two talks and a panel. Pixel Events is hiring paid crew to run check-in, set up the hall, host the stage and photograph the evening.",
    city: "Bengaluru",
    venue: "Indiranagar, Bengaluru",
    startsAt: ahead(9 * DAY),
    mode: "on-site",
    category: "Meetup",
    capacity: 12,
    status: "published",
    staffRoles: [
      { role: "Check-in staff", slots: 4, pay: "₹1,500 per shift", deadline: ahead(6 * DAY) },
      { role: "Setup crew", slots: 6, pay: "₹1,200 per shift", deadline: ahead(6 * DAY) },
      { role: "Photographer", slots: 1, pay: "₹3,000", deadline: ahead(6 * DAY) },
      { role: "Stage host", slots: 1, pay: "₹5,000", deadline: ahead(6 * DAY) },
    ],
    schedule: [
      { time: "15:00", what: "Crew arrives, hall setup" },
      { time: "17:00", what: "Doors open, check-in desk live" },
      { time: "17:30", what: "Talks and panel" },
      { time: "20:00", what: "Teardown and crew wrap" },
    ],
  },
  { org: "Pixel Events", title: "Portfolio Review Night", about: "Small-group portfolio reviews in Koramangala. Looking for table hosts to run review tables and a desk team to manage arrivals.", city: "Bengaluru", venue: "Koramangala", startsAt: ahead(29 * DAY), mode: "on-site", category: "Workshop", capacity: 5, status: "draft", staffRoles: [{ role: "Table host", slots: 3, pay: "₹2,000" }, { role: "Registration desk", slots: 2, pay: "₹1,200" }], schedule: [{ time: "18:00", what: "Crew briefing" }, { time: "18:30", what: "Reviews start" }] },
  { org: "Pixel Events", title: "UX Writing Workshop", about: "Remote microcopy workshop. Needed online moderators to run breakout rooms and the chat.", city: "", venue: "Remote", startsAt: ago(6 * DAY), mode: "remote", category: "Workshop", capacity: 2, status: "cancelled", staffRoles: [{ role: "Online moderator", slots: 2, pay: "₹2,500" }] },
  { org: "Pixel Events", title: "Design Meetup Bengaluru #11", about: "December community showcase. Crew handled setup, check-in and photography.", city: "Bengaluru", venue: "Indiranagar", startsAt: ago(13 * DAY), mode: "on-site", category: "Meetup", capacity: 8, status: "published", staffRoles: [{ role: "Setup crew", slots: 6, pay: "₹1,200 per shift" }, { role: "Photographer", slots: 2, pay: "₹3,000" }] },
  {
    org: "Orbit Events",
    title: "Founders Night",
    about: "Founder demos and networking for 100 guests. Orbit Events needs event staff, bartenders and an AV technician for the night.",
    city: "Bengaluru",
    venue: "HSR Layout",
    startsAt: ahead(8 * DAY),
    mode: "on-site",
    category: "Pitch night",
    capacity: 10,
    status: "published",
    staffRoles: [
      { role: "Event staff", slots: 6, pay: "₹1,500 per shift", deadline: ahead(5 * DAY) },
      { role: "Bartender", slots: 2, pay: "₹2,500", deadline: ahead(5 * DAY) },
      { role: "AV technician", slots: 2, pay: "₹4,000", deadline: ahead(5 * DAY) },
    ],
    schedule: [
      { time: "17:30", what: "Crew briefing and AV check" },
      { time: "19:00", what: "Doors open" },
      { time: "22:30", what: "Teardown" },
    ],
  },
  { org: "Orbit Events", title: "React India Meetup", about: "Remote React talks. Hiring a stream producer and chat moderators for the live broadcast.", city: "", venue: "Remote", startsAt: ahead(16 * DAY), mode: "remote", category: "Meetup", capacity: 3, status: "published", staffRoles: [{ role: "Stream producer", slots: 1, pay: "₹6,000" }, { role: "Chat moderator", slots: 2, pay: "₹2,000" }] },
  {
    org: "Acme Meetups",
    title: "Design Systems Night",
    about: "Talks and a live tokens walkthrough at Acme Studio. Paid hosts and setup crew wanted.",
    city: "Bengaluru",
    venue: "Acme Studio, Indiranagar",
    startsAt: ahead(21 * DAY),
    mode: "on-site",
    category: "Meetup",
    capacity: 6,
    status: "published",
    staffRoles: [
      { role: "Event host", slots: 2, pay: "₹3,000", deadline: ahead(18 * DAY) },
      { role: "Setup crew", slots: 4, pay: "₹1,200 per shift", deadline: ahead(18 * DAY) },
    ],
    schedule: [
      { time: "17:00", what: "Crew setup" },
      { time: "18:30", what: "Doors open" },
      { time: "21:00", what: "Teardown" },
    ],
  },
]

/** Creates the demo data with one bulk insert per collection. Every account shares one demo password. */
async function seed(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error", "warn"] })
  const users = app.get<Model<User>>(getModelToken(User.name))
  const orgs = app.get<Model<OrgDoc>>(getModelToken(MODELS.org))
  const profiles = app.get<Model<ProfileDoc>>(getModelToken(MODELS.profile))
  const listings = app.get<Model<ListingDoc>>(getModelToken(MODELS.listing))
  const events = app.get<Model<EventDoc>>(getModelToken(MODELS.event))
  const applications = app.get<Model<ApplicationDoc>>(getModelToken(MODELS.application))
  const messages = app.get<Model<MessageDoc>>(getModelToken(MODELS.message))
  const invites = app.get<Model<InviteDoc>>(getModelToken(MODELS.invite))
  const visits = app.get<Model<ProfileVisitDoc>>(getModelToken(MODELS.profileVisit))
  const saves = app.get<Model<SaveDoc>>(getModelToken(MODELS.save))
  const notifications = app.get<Model<NotificationDoc>>(getModelToken(MODELS.notification))

  if (await users.exists({})) {
    console.error("Database already has users. Drop it first to re-seed.")
    process.exitCode = 1
    await app.close()
    return
  }

  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const userRows = accounts.map((a) => ({ _id: new Types.ObjectId(), ...a, passwordHash, isEmailVerified: true }))
  const userByName = new Map(userRows.map((u) => [u.name, u]))
  const user = (name: string) => userByName.get(name)!

  const orgRows = orgSpecs.map(({ owner, parent: _parent, ...o }) => ({
    _id: new Types.ObjectId(),
    ...o,
    ownerId: user(owner)._id,
    slug: makeSlug(o.name),
    website: `https://${o.name.toLowerCase().replace(/\W+/g, "")}.example`,
    parentOrgId: null as Types.ObjectId | null,
    verification:
      o.trust === "pending"
        ? { legalName: `${o.name} Private Limited`, registrationId: "29AACCA1234F1Z5", phone: "+91 80 4567 1234", submittedAt: new Date() }
        : null,
  }))
  const orgByName = new Map(orgRows.map((o) => [o.name, o]))
  const org = (name: string) => orgByName.get(name)!
  orgSpecs.forEach((s, i) => {
    if (s.parent) orgRows[i].parentOrgId = org(s.parent)._id
  })

  const profileRows = [
    {
      userId: user("Riya Mehta")._id,
      name: "Riya Mehta",
      headline: "Product designer who builds in React",
      about: "Product designer and frontend builder partnering with founders on design systems and React apps.",
      category: "Design",
      city: "Bengaluru",
      availability: "Available from 4 Jan",
      rate: "Per project · Remote",
      yearsExperience: 7,
      skills: ["React", "TypeScript", "Design systems", "Figma", "Brand identity", "Next.js"],
      jobRoles: ["Product Designer", "Frontend Developer", "Design Systems Designer"],
      employmentTypes: ["freelance", "contract"] as EmploymentType[],
      workModes: ["remote", "hybrid"] as WorkMode[],
      noticePeriod: "immediate" as const,
      links: ["https://riyamehta.example"],
      isFreelancer: true,
      services: [
        { title: "Design system audit", price: "Fixed price", time: "1 week" },
        { title: "React landing page", price: "Fixed price", time: "2 weeks" },
      ],
      projects: [
        { title: "Fintech app rebrand", desc: "Brand, UI · Northwind Labs", image: "" },
        { title: "Kite Labs design system", desc: "Design system, React", image: "" },
        { title: "Bloom Health onboarding", desc: "UX, prototyping", image: "" },
      ],
      experience: [
        { role: "Principal Designer", org: "Acme Studio", when: "4 years" },
        { role: "Product Designer", org: "Northwind Labs", when: "3 years" },
      ],
    },
    {
      userId: user("Nisha Rao")._id,
      name: "Nisha Rao",
      headline: "UI designer",
      about: "Product designer in Bengaluru focused on consumer apps and clean design documentation.",
      category: "Design",
      city: "Bengaluru",
      availability: "Available now",
      yearsExperience: 3,
      skills: ["Figma", "UX research", "Prototyping", "Design systems"],
      jobRoles: ["UI Designer", "Product Designer", "UX Researcher"],
      employmentTypes: ["full-time", "contract"] as EmploymentType[],
      workModes: ["hybrid", "on-site"] as WorkMode[],
      noticePeriod: "30-days" as const,
      isFreelancer: false,
      isPublic: false,
    },
    ...freelancers.map((f) => ({
      userId: user(f.name)._id,
      name: f.name,
      headline: f.headline,
      about: `${f.name} has ${f.years} years of experience and works with startups and product teams.`,
      category: f.category,
      ...place(f.city),
      availability: f.availability,
      rate: f.rate,
      yearsExperience: f.years,
      skills: f.skills,
      isFreelancer: true,
      services: [{ title: `${f.category} sprint`, price: "₹40,000", time: "1 week" }],
      projects: f.projects,
      experience: [{ role: f.headline, org: "Independent", when: `${f.years} years` }],
    })),
  ].map((p) => ({ _id: new Types.ObjectId(), slug: makeSlug(p.name), ...p }))
  const profileByName = new Map(profileRows.map((p) => [p.name, p]))
  for (const p of profileRows) {
    if ("jobRoles" in p && !p.jobRoles.every(isJobRole)) throw new Error(`${p.name} has a job role outside the taxonomy`)
  }

  const listingRows = listingSpecs.map(({ org: orgName, postedAgo, closeReason, ...l }) => ({
    _id: new Types.ObjectId(),
    ...l,
    orgId: org(orgName)._id,
    ownerId: org(orgName).ownerId,
    orgName,
    city: l.city ?? "",
    status: closeReason ? ("closed" as const) : ("open" as const),
    closeReason: closeReason ?? "",
    deadline: ahead(18 * DAY),
    createdAt: ago(postedAgo),
    updatedAt: ago(postedAgo),
  }))
  const listingByTitle = new Map(listingRows.map((l) => [l.title, l]))
  const listing = (title: string) => listingByTitle.get(title)!

  const eventRows = eventSpecs.map(({ org: orgName, staffRoles = [], schedule = [], ...e }) => ({
    _id: new Types.ObjectId(),
    ...e,
    orgId: org(orgName)._id,
    ownerId: org(orgName).ownerId,
    orgName,
    slug: makeSlug(e.title),
    schedule,
    staffRoles: staffRoles.map((r) => ({ _id: new Types.ObjectId(), ...r, filled: 0 })),
  }))
  const eventByTitle = new Map(eventRows.map((e) => [e.title, e]))
  const event = (title: string) => eventByTitle.get(title)!

  const appRows: (Omit<ApplicationDoc, "updatedAt"> & { _id: Types.ObjectId })[] = []
  const appByKey = new Map<string, Types.ObjectId>()
  const history = (status: ApplicationStatus, at: number) =>
    status === "applied"
      ? [{ status, at: ago(at) }]
      : [
          { status: "applied" as const, at: ago(at) },
          { status, at: ago(Math.max(at / 2, HOUR)) },
        ]
  const apply = (who: string, title: string, status: ApplicationStatus, at: number, note = "") => {
    const l = listing(title)
    const row = {
      _id: new Types.ObjectId(),
      kind: l.type === "project" ? ("proposal" as const) : ("application" as const),
      listingId: l._id,
      applicantId: user(who)._id,
      applicantName: who,
      ownerId: l.ownerId,
      title: l.title,
      roleName: "",
      orgName: l.orgName,
      note,
      links: [],
      status,
      history: history(status, at),
      createdAt: ago(at),
    }
    appRows.push(row)
    appByKey.set(`${who}|${title}`, row._id)
  }
  const crew = (who: string, title: string, role: string, status: ApplicationStatus, at: number, note = "") => {
    const e = event(title)
    const r = e.staffRoles.find((s) => s.role === role)!
    if (status === "hired") r.filled += 1
    appRows.push({
      _id: new Types.ObjectId(),
      kind: "staff",
      eventId: e._id,
      roleId: r._id,
      applicantId: user(who)._id,
      applicantName: who,
      ownerId: e.ownerId,
      title: e.title,
      roleName: role,
      orgName: e.orgName,
      note,
      links: [],
      status,
      history: history(status, at),
      createdAt: ago(at),
    })
  }

  apply("Nisha Rao", "UX Lead", "in_conversation", 4 * DAY, "Led design systems and B2B onboarding flows across web and mobile.")
  apply("Nisha Rao", "Senior Product Designer", "shortlisted", 3 * DAY, "Excited to contribute to checkout and design tokens at Acme.")
  apply("Nisha Rao", "Junior UI Designer", "applied", DAY, "Designed mobile wellness flows during my fellowship.")
  apply("Nisha Rao", "Design system docs", "rejected", 6 * DAY, "Would love to help structure documentation.")

  apply("Riya Mehta", "Brand refresh for a fintech app", "shortlisted", 2 * DAY, "Happy to walk you through our fintech design system case studies and timeline.")
  apply("Riya Mehta", "Marketing site refresh", "applied", 3 * DAY, "Available next week for a 2-week sprint.")

  apply("Ananya Desai", "Senior Product Designer", "applied", 2 * HOUR, "Product engineer with strong design craft.")
  apply("Ishaan Gupta", "Senior Product Designer", "applied", 5 * HOUR)
  apply("Tara Menon", "Senior Product Designer", "applied", 9 * HOUR)
  apply("Rahul Bose", "Senior Product Designer", "applied", 20 * HOUR)
  apply("Kavya Reddy", "Senior Product Designer", "applied", 3 * DAY)
  apply("Farhan Ali", "Senior Product Designer", "applied", 4 * DAY)
  apply("Pooja Nair", "Senior Product Designer", "shortlisted", 4 * DAY)
  apply("Siddharth Jain", "Senior Product Designer", "shortlisted", 5 * DAY)
  apply("Aarav Sharma", "Senior Product Designer", "in_conversation", 5 * DAY, "Eight years designing B2B products.")
  apply("Leela Das", "Senior Product Designer", "in_conversation", 6 * DAY)
  apply("Omar Sheikh", "Senior Product Designer", "rejected", 6 * DAY)

  apply("Dev Patel", "Brand illustration for launch", "applied", 2 * HOUR, "Sharing 3D launch assets.")
  apply("Zoya Khan", "Brand illustration for launch", "applied", 10 * HOUR, "Type-led launch illustrations.")
  apply("Meera Iyer", "Brand illustration for launch", "shortlisted", 20 * HOUR, "Illustration + brand kit ready in 2 weeks.")
  apply("Kabir Rao", "Brand illustration for launch", "shortlisted", 22 * HOUR, "Icon-style illustration system.")
  apply("Ananya Desai", "Brand illustration for launch", "rejected", 23 * HOUR)

  apply("Dev Patel", "Motion design collab", "hired", 18 * DAY)
  apply("Kabir Rao", "Motion design collab", "rejected", 17 * DAY)
  apply("Zoya Khan", "Motion design collab", "rejected", 16 * DAY)

  crew("Rahul Bose", "Design Meetup Bengaluru #12", "Check-in staff", "hired", 5 * DAY)
  crew("Kavya Reddy", "Design Meetup Bengaluru #12", "Check-in staff", "hired", 4 * DAY)
  crew("Nisha Rao", "Design Meetup Bengaluru #12", "Check-in staff", "applied", 4 * HOUR, "Ran the check-in desk at Meetup #11 too.")
  crew("Farhan Ali", "Design Meetup Bengaluru #12", "Check-in staff", "applied", 8 * HOUR)
  crew("Tara Menon", "Design Meetup Bengaluru #12", "Check-in staff", "shortlisted", 12 * HOUR)
  crew("Aarav Sharma", "Design Meetup Bengaluru #12", "Setup crew", "hired", 3 * DAY)
  crew("Pooja Nair", "Design Meetup Bengaluru #12", "Setup crew", "hired", 3 * DAY)
  crew("Siddharth Jain", "Design Meetup Bengaluru #12", "Setup crew", "applied", 9 * HOUR)
  crew("Omar Sheikh", "Design Meetup Bengaluru #12", "Setup crew", "applied", 7 * HOUR)
  crew("Ishaan Gupta", "Design Meetup Bengaluru #12", "Photographer", "applied", 6 * HOUR)
  crew("Dev Patel", "Design Meetup Bengaluru #12", "Photographer", "shortlisted", DAY, "Shot three community meetups this year, portfolio linked on my profile.")
  crew("Leela Das", "Design Meetup Bengaluru #12", "Stage host", "hired", 6 * DAY)
  crew("Siddharth Jain", "Founders Night", "Event staff", "hired", 3 * DAY)
  crew("Tara Menon", "Founders Night", "Event staff", "shortlisted", 2 * DAY)
  crew("Pooja Nair", "Founders Night", "Event staff", "applied", 10 * HOUR)
  crew("Kabir Rao", "Founders Night", "AV technician", "applied", 5 * HOUR, "Handled sound and projectors for college fests.")
  crew("Farhan Ali", "Design Systems Night", "Setup crew", "applied", DAY)
  crew("Ishaan Gupta", "Design Systems Night", "Setup crew", "shortlisted", 2 * DAY)
  crew("Ananya Desai", "React India Meetup", "Chat moderator", "applied", 20 * HOUR)
  crew("Rahul Bose", "Design Meetup Bengaluru #11", "Setup crew", "hired", 20 * DAY)
  crew("Kavya Reddy", "Design Meetup Bengaluru #11", "Setup crew", "hired", 20 * DAY)
  crew("Zoya Khan", "Design Meetup Bengaluru #11", "Photographer", "hired", 19 * DAY)

  for (const e of eventRows) {
    const slots = e.staffRoles.reduce((sum, r) => sum + r.slots, 0)
    if (!e.staffRoles.length || slots > e.capacity) throw new Error(`${e.title} roles do not fit its capacity`)
    if (e.staffRoles.some((r) => r.filled > r.slots)) throw new Error(`${e.title} has more crew than slots`)
  }

  const thread = (who: string, title: string) => appByKey.get(`${who}|${title}`)!
  const msgRows = [
    [thread("Nisha Rao", "UX Lead"), "Sana Ali", "Hi Nisha, thanks for applying! Could you share one recent design system case study?", 26 * HOUR],
    [thread("Nisha Rao", "UX Lead"), "Nisha Rao", "Sure, here is the onboarding system I led last year: https://nisharao.example/ux", 24 * HOUR],
    [thread("Nisha Rao", "UX Lead"), "Sana Ali", "Lovely work. Are you free for a call on Monday?", 5 * HOUR],
    [thread("Riya Mehta", "Brand refresh for a fintech app"), "Vikram Nair", "We liked your fintech UI samples. When can we chat this week?", 3 * HOUR],
    [thread("Aarav Sharma", "Senior Product Designer"), "Riya Mehta", "Hi Aarav, we liked your B2B work. Could you take us through a recent project?", DAY],
    [thread("Aarav Sharma", "Senior Product Designer"), "Aarav Sharma", "Happy to walk you through my portfolio.", 2 * HOUR],
    [thread("Leela Das", "Senior Product Designer"), "Riya Mehta", "Hi Leela, are you open to a portfolio review next week?", 2 * DAY],
    [thread("Leela Das", "Senior Product Designer"), "Leela Das", "Yes, Tuesday or Wednesday works for me.", 40 * HOUR],
  ].map(([applicationId, sender, text, at]) => ({
    applicationId: applicationId as Types.ObjectId,
    senderId: user(sender as string)._id,
    senderName: sender as string,
    text: text as string,
    createdAt: ago(at as number),
  }))

  const riyaProfile = profileByName.get("Riya Mehta")!
  const meera = profileByName.get("Meera Iyer")!
  const zoya = profileByName.get("Zoya Khan")!
  const inviteRows = [
    { listingId: listing("Brand illustration for launch")._id, orgId: org("Acme Studio")._id, senderId: user("Riya Mehta")._id, freelancerId: meera.userId, profileId: meera._id, note: "We loved your packaging and launch illustrations." },
    { listingId: listing("Brand illustration for launch")._id, orgId: org("Acme Studio")._id, senderId: user("Riya Mehta")._id, freelancerId: zoya.userId, profileId: zoya._id, note: "Your type work would suit our launch." },
    { listingId: listing("Marketing site refresh")._id, orgId: org("Kite Labs")._id, senderId: user("Sana Ali")._id, freelancerId: riyaProfile.userId, profileId: riyaProfile._id, note: "Interested in collaborating on our marketing site refresh?" },
  ]

  const visitRows = [
    ["Northwind Labs", 2 * HOUR],
    ["Bloom Health", DAY],
    ["Kite Labs", 3 * DAY],
  ].map(([orgName, at]) => {
    const when = ago(at as number)
    return { profileId: riyaProfile._id, orgId: org(orgName as string)._id, day: when.toISOString().slice(0, 10), createdAt: when, updatedAt: when }
  })

  const saveRows = [
    { userId: user("Nisha Rao")._id, targetType: "listing" as const, targetId: listing("Product Designer")._id },
    { userId: user("Nisha Rao")._id, targetType: "event" as const, targetId: event("Founders Night")._id },
    { userId: user("Sana Ali")._id, targetType: "freelancer" as const, targetId: riyaProfile._id, createdAt: ago(3 * DAY) },
    { userId: user("Riya Mehta")._id, targetType: "freelancer" as const, targetId: meera._id },
  ]

  const notificationRows = [
    { userId: user("Nisha Rao")._id, text: "Your application for Senior Product Designer was Shortlisted", link: "/dashboard/member/applications" },
    { userId: user("Nisha Rao")._id, text: "New message from Sana Ali", link: "/dashboard/member/messages" },
    { userId: user("Nisha Rao")._id, text: "Your application for Check-in staff at Design Meetup Bengaluru #12 was received", link: "/dashboard/member/crew", readAt: ago(HOUR) },
    { userId: user("Riya Mehta")._id, text: "Kite Labs invited you to apply: Marketing site refresh", link: `/opportunities/${listing("Marketing site refresh")._id}` },
    { userId: user("Riya Mehta")._id, text: "New message from Vikram Nair", link: "/dashboard/freelancer/messages" },
    { userId: user("Riya Mehta")._id, text: "New message from Aarav Sharma", link: "/dashboard/company/messages" },
    { userId: user("Riya Mehta")._id, text: "Dev Patel applied to Brand illustration for launch", link: "/dashboard/company/applications" },
    { userId: user("Kunal Shah")._id, text: "Nisha Rao applied for Check-in staff at Design Meetup Bengaluru #12", link: "/dashboard/organizer/staff" },
    { userId: user("Meera Iyer")._id, text: "Acme Studio invited you to apply: Brand illustration for launch", link: `/opportunities/${listing("Brand illustration for launch")._id}` },
  ]

  const profileByUser = new Map(profileRows.map((p) => [String(p.userId), p as unknown as Lean<ProfileDoc>]))
  const orgByOwner = new Map(orgRows.map((o) => [`${o.ownerId}:${o.kind}`, o as unknown as Lean<OrgDoc>]))
  const seededUsers = userRows.map((u) => ({
    ...u,
    onboardedRoles: u.roles
      .filter(isSignupRole)
      .filter((role) => !onboardingGaps(role, profileByUser.get(String(u._id)) ?? null, orgByOwner.get(`${u._id}:${role}`)).length),
  }))
  for (const u of seededUsers) {
    const demo = ["member@linkcraft.dev", "company@linkcraft.dev", "organizer@linkcraft.dev", "meera@linkcraft.dev"].includes(u.email)
    const pending = u.roles.filter(isSignupRole).filter((role) => !u.onboardedRoles.includes(role))
    if (demo && pending.length) throw new Error(`${u.email} does not pass onboarding for ${pending.join(", ")}`)
  }
  await users.insertMany(seededUsers)
  await orgs.insertMany(orgRows)
  await profiles.insertMany(profileRows)
  await listings.insertMany(listingRows.map(({ orgName: _o, ...l }) => l))
  await events.insertMany(eventRows.map(({ orgName: _o, ...e }) => e))
  await applications.insertMany(appRows)
  await messages.insertMany(msgRows)
  await invites.insertMany(inviteRows)
  await visits.insertMany(visitRows)
  await saves.insertMany(saveRows)
  await notifications.insertMany(notificationRows)

  console.log("Seeded. Every account shares the demo password.")
  console.log("admin@linkcraft.dev, member@linkcraft.dev, company@linkcraft.dev, organizer@linkcraft.dev, meera@linkcraft.dev")
  await app.close()
}

void seed()
