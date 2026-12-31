/**
 * The only place that decides what the API exposes. Database documents are mapped to public view shapes here,
 * so internal fields (owner ids, tokens, emails) cannot leak by accident.
 */

import type { Model } from "mongoose"
import type {
  ApplicationView,
  EventView,
  ListingView,
  LocationView,
  MyProfileView,
  OrgView,
  ProfileView,
} from "@linkcraft/contracts"

import { iso } from "../../common/utils/query.util"

import type {
  ApplicationDoc,
  EventDoc,
  Lean,
  ListingDoc,
  OrgDoc,
  ProfileDoc,
} from "./models"

/** Rows saved before country and state existed miss those fields, and lean() applies no defaults. */
const locationOf = (row: LocationView): LocationView => ({
  country: row.country ?? "",
  state: row.state ?? "",
  city: row.city ?? "",
})

type OrgMap = Map<string, Lean<OrgDoc>>

/** Loads many organizations in one query (avoids a query per listing). */
export async function loadOrgs(model: Model<OrgDoc>, ids: unknown[]): Promise<OrgMap> {
  const unique = [...new Set(ids.map(String))]
  const orgs = await model.find({ _id: { $in: unique } }).lean<Lean<OrgDoc>[]>()
  return new Map(orgs.map((o) => [String(o._id), o]))
}

const orgRef = (o: Lean<OrgDoc>) => ({
  id: String(o._id),
  slug: o.slug,
  name: o.name,
  trust: o.trust,
})

export const orgView = (o: Lean<OrgDoc>): OrgView => ({
  ...orgRef(o),
  kind: o.kind,
  about: o.about,
  website: o.website,
  ...locationOf(o),
  category: o.category,
})

export const listingView = (
  l: Lean<ListingDoc>,
  org: Lean<OrgDoc>,
  applicantCount?: number
): ListingView => ({
  id: String(l._id),
  type: l.type,
  title: l.title,
  description: l.description,
  mode: l.mode,
  level: l.level,
  category: l.category,
  ...locationOf(l),
  pay: l.pay,
  deadline: iso(l.deadline),
  status: l.status,
  closeReason: l.closeReason,
  createdAt: l.createdAt.toISOString(),
  org: orgRef(org),
  ...(applicantCount === undefined ? {} : { applicantCount }),
})

export const eventView = (e: Lean<EventDoc>, org: Lean<OrgDoc>): EventView => ({
  id: String(e._id),
  slug: e.slug,
  title: e.title,
  about: e.about,
  ...locationOf(e),
  venue: e.venue,
  startsAt: e.startsAt.toISOString(),
  mode: e.mode,
  category: e.category,
  capacity: e.capacity,
  registeredCount: e.registeredCount,
  status: e.status,
  staffRoles: e.staffRoles.map((r) => ({
    id: String(r._id),
    role: r.role,
    slots: r.slots,
    filled: r.filled,
    pay: r.pay,
    deadline: iso(r.deadline),
  })),
  schedule: e.schedule.map((s) => ({ time: s.time, what: s.what })),
  org: orgRef(org),
})

export const profileView = (p: Lean<ProfileDoc>): ProfileView => ({
  id: String(p._id),
  slug: p.slug,
  name: p.name,
  headline: p.headline,
  about: p.about,
  ...locationOf(p),
  category: p.category,
  availability: p.availability,
  rate: p.rate,
  yearsExperience: p.yearsExperience,
  skills: p.skills,
  links: p.links,
  services: p.services.map(({ title, price, time }) => ({ title, price, time })),
  projects: p.projects.map(({ title, desc }) => ({ title, desc })),
  experience: p.experience.map(({ role, org, when }) => ({ role, org, when })),
  trust: p.trust,
  isPublic: p.isPublic,
})

/** Share of the nine profile sections that are filled in, as a percentage. */
export function completeness(p: Lean<ProfileDoc>): number {
  const checks = [
    p.headline,
    p.about,
    p.city || p.state || p.country,
    p.category,
    p.skills.length,
    p.services.length,
    p.projects.length,
    p.experience.length,
    p.links.length,
  ]
  return Math.round((checks.filter(Boolean).length / checks.length) * 100)
}

export const myProfileView = (p: Lean<ProfileDoc>): MyProfileView => ({
  ...profileView(p),
  completeness: completeness(p),
})

export const applicationView = (a: Lean<ApplicationDoc>): ApplicationView => ({
  id: String(a._id),
  kind: a.kind,
  status: a.status,
  note: a.note,
  links: a.links,
  createdAt: a.createdAt.toISOString(),
  updatedAt: a.updatedAt.toISOString(),
  history: a.history.map((h) => ({ status: h.status, at: h.at.toISOString() })),
  applicant: { id: String(a.applicantId), name: a.applicantName },
  target: a.listingId
    ? { type: "listing", id: String(a.listingId), title: a.title }
    : {
        type: "event",
        id: String(a.eventId),
        title: a.title,
        roleId: String(a.roleId),
        roleName: a.roleName,
      },
  orgName: a.orgName,
})
