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

export async function loadParents(model: Model<OrgDoc>, orgs: Iterable<Lean<OrgDoc>>): Promise<OrgMap> {
  const ids = [...orgs].flatMap((o) => (o.parentOrgId ? [o.parentOrgId] : []))
  return ids.length ? loadOrgs(model, ids) : new Map()
}

export const orgRef = (o: Lean<OrgDoc>) => ({
  id: String(o._id),
  slug: o.slug,
  name: o.name,
  trust: o.trust,
})

const parentRef = (o: Lean<OrgDoc>, parents: OrgMap) => {
  const parent = parents.get(String(o.parentOrgId))
  return parent ? { slug: parent.slug, name: parent.name } : null
}

export const orgView = (o: Lean<OrgDoc>, parents: OrgMap): OrgView => {
  const parent = parentRef(o, parents)
  return {
    ...orgRef(o),
    kind: o.kind,
    about: o.about,
    website: o.website,
    ...locationOf(o),
    category: o.category,
    size: o.size ?? "",
    foundedYear: o.foundedYear ?? null,
    parent: parent && { id: String(o.parentOrgId), ...parent },
  }
}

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

export const eventView = (e: Lean<EventDoc>, org: Lean<OrgDoc>, parents: OrgMap): EventView => ({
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
  org: { ...orgRef(org), parent: parentRef(org, parents) },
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
  jobRoles: p.jobRoles ?? [],
  employmentTypes: p.employmentTypes ?? [],
  workModes: p.workModes ?? [],
  noticePeriod: p.noticePeriod ?? "",
  languages: p.languages ?? [],
  links: p.links,
  services: p.services.map(({ title, price, time }) => ({ title, price, time })),
  projects: p.projects.map(({ title, desc, image }) => ({ title, desc, image: image ?? "" })),
  experience: p.experience.map(({ role, org, when }) => ({ role, org, when })),
  trust: p.trust,
  isPublic: p.isPublic,
})

/** Share of the profile sections that apply to this user that are filled in, as a percentage. */
export function completeness(p: Lean<ProfileDoc>): number {
  const checks = [
    p.headline,
    p.about,
    p.city || p.state || p.country,
    p.category,
    p.skills.length,
    p.experience.length,
    p.links.length,
    ...(p.isFreelancer ? [p.services.length, p.projects.length] : []),
  ]
  return Math.round((checks.filter(Boolean).length / checks.length) * 100)
}

export const myProfileView = (p: Lean<ProfileDoc>): MyProfileView => ({
  ...profileView(p),
  completeness: completeness(p),
  phone: p.phone ?? "",
  expectedPay: p.expectedPay ?? "",
})

/** Public freelancer slugs of the given users in one query; users without a public freelancer profile are left out. */
export async function loadPublicSlugs(model: Model<ProfileDoc>, userIds: unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(userIds.map(String))]
  if (!unique.length) return new Map()
  const rows = await model
    .find({ userId: { $in: unique }, isPublic: true, isFreelancer: true })
    .select("userId slug")
    .lean<Pick<Lean<ProfileDoc>, "userId" | "slug">[]>()
  return new Map(rows.map((p) => [String(p.userId), p.slug]))
}

/** Phone numbers of the given users in one query; users without a phone are left out. */
export async function loadPhones(model: Model<ProfileDoc>, userIds: unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(userIds.map(String))]
  if (!unique.length) return new Map()
  const rows = await model
    .find({ userId: { $in: unique }, phone: { $nin: ["", null] } })
    .select("userId phone")
    .lean<Pick<Lean<ProfileDoc>, "userId" | "phone">[]>()
  return new Map(rows.map((p) => [String(p.userId), p.phone]))
}

const OWNER_SEES_PHONE = new Set<ApplicationDoc["status"]>(["shortlisted", "in_conversation", "hired"])

/** The owner sees the applicant's phone once they move the application forward; the applicant sees the owner's once hired. */
export const sharesPhone = (a: Lean<ApplicationDoc>, viewerId: string): boolean =>
  String(a.ownerId) === viewerId ? OWNER_SEES_PHONE.has(a.status) : a.status === "hired"

export const applicationView = (
  a: Lean<ApplicationDoc>,
  slugs: Map<string, string>,
  contactPhone: string
): ApplicationView => ({
  id: String(a._id),
  kind: a.kind,
  status: a.status,
  note: a.note,
  links: a.links,
  createdAt: a.createdAt.toISOString(),
  updatedAt: a.updatedAt.toISOString(),
  history: a.history.map((h) => ({ status: h.status, at: h.at.toISOString() })),
  applicant: { id: String(a.applicantId), name: a.applicantName, slug: slugs.get(String(a.applicantId)) ?? null },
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
  contactPhone,
})
