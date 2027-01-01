/**
 * Mongoose schemas and indexes for every business collection.
 * Indexes are part of the business rules: the unique ones are what block duplicate applications and saves.
 */

import { Schema, Types } from "mongoose"

import type {
  ApplicationKind,
  ApplicationStatus,
  ContactMessageView,
  EmploymentType,
  EventMode,
  EventStatus,
  ExperienceLevel,
  Language,
  ListingStatus,
  ListingType,
  NoticePeriod,
  OrgKind,
  OrgSize,
  ReportStatus,
  ReportTarget,
  SaveTarget,
  TrustState,
  WorkMode,
} from "@linkcraft/contracts"
import {
  APPLICATION_KINDS,
  APPLICATION_STATUSES,
  CONTACT_STATUSES,
  CONTACT_TOPICS,
  EMPLOYMENT_TYPES,
  EVENT_MODES,
  EVENT_STATUSES,
  EXPERIENCE_LEVELS,
  LANGUAGES,
  LISTING_STATUSES,
  LISTING_TYPES,
  NOTICE_PERIODS,
  ORG_KINDS,
  ORG_SIZES,
  REPORT_STATUSES,
  REPORT_TARGETS,
  SAVE_TARGETS,
  TRUST_STATES,
  WORK_MODES,
} from "@linkcraft/contracts"


export type Lean<T> = T & { _id: Types.ObjectId }
type Stamps = { createdAt: Date; updatedAt: Date }
type Id = Types.ObjectId

// Single source of Mongoose model names so refs and injection tokens never drift apart.
export const MODELS = {
  profile: "Profile",
  org: "Organization",
  listing: "Listing",
  application: "Application",
  event: "Event",
  save: "Save",
  message: "Message",
  notification: "Notification",
  report: "Report",
  contact: "ContactMessage",
  audit: "AuditLog",
  invite: "Invite",
  profileVisit: "ProfileVisit",
  emailPrefs: "EmailPrefs",
  emailThrottle: "EmailThrottle",
} as const

// Shorthand for an ObjectId reference field; extra carries index/required/unique flags.
const ref = (to: string, extra: Record<string, unknown> = {}) => ({
  type: Schema.Types.ObjectId,
  ref: to,
  ...extra,
})
// Trimmed string defaulting to "" so reads never see undefined text fields.
const str = (extra: Record<string, unknown> = {}) => ({
  type: String,
  default: "",
  trim: true,
  ...extra,
})

export interface ProfileDoc extends Stamps {
  userId: Id
  slug: string
  name: string
  headline: string
  about: string
  country: string
  state: string
  city: string
  category: string
  availability: string
  rate: string
  yearsExperience: number
  skills: string[]
  jobRoles: string[]
  employmentTypes: EmploymentType[]
  workModes: WorkMode[]
  noticePeriod: NoticePeriod | ""
  languages: Language[]
  expectedPay: string
  phone: string
  links: string[]
  services: { title: string; price: string; time: string }[]
  projects: { title: string; desc: string; image?: string }[]
  experience: { role: string; org: string; when: string }[]
  trust: TrustState
  isPublic: boolean
  isFreelancer: boolean
  hiddenByAdmin: boolean
}
export const ProfileSchema = new Schema<ProfileDoc>(
  {
    userId: ref("User", { required: true, unique: true }),
    slug: { type: String, required: true, unique: true },
    name: str({ required: true }),
    headline: str(),
    about: str(),
    country: str(),
    state: str(),
    city: str({ index: true }),
    category: str({ index: true }),
    availability: str(),
    rate: str(),
    yearsExperience: { type: Number, default: 0 },
    skills: { type: [String], default: [] },
    jobRoles: { type: [String], default: [], index: true },
    employmentTypes: { type: [String], enum: EMPLOYMENT_TYPES, default: [] },
    workModes: { type: [String], enum: WORK_MODES, default: [] },
    noticePeriod: { type: String, enum: [...NOTICE_PERIODS, ""], default: "" },
    languages: { type: [String], enum: LANGUAGES, default: [] },
    expectedPay: str(),
    phone: str(),
    links: { type: [String], default: [] },
    services: { type: [{ _id: false, title: String, price: String, time: String }], default: [] },
    projects: { type: [{ _id: false, title: String, desc: String, image: String }], default: [] },
    experience: { type: [{ _id: false, role: String, org: String, when: String }], default: [] },
    trust: { type: String, enum: TRUST_STATES, default: "unverified" },
    isPublic: { type: Boolean, default: true, index: true },
    isFreelancer: { type: Boolean, default: false, index: true },
    hiddenByAdmin: { type: Boolean, default: false },
  },
  { timestamps: true }
)
// Location filter of the freelancer list: country first, then state and city inside it.
ProfileSchema.index({ country: 1, state: 1, city: 1 })
// Public freelancer list: opted-in profiles, most recently updated first.
ProfileSchema.index({ isPublic: 1, isFreelancer: 1, updatedAt: -1 })

export interface OrgDoc extends Stamps {
  ownerId: Id
  kind: OrgKind
  slug: string
  name: string
  about: string
  website: string
  country: string
  state: string
  city: string
  category: string
  size: OrgSize | ""
  foundedYear: number | null
  trust: TrustState
  parentOrgId: Id | null
  verification: { legalName: string; registrationId: string; phone: string; submittedAt: Date } | null
}
export const OrgSchema = new Schema<OrgDoc>(
  {
    ownerId: ref("User", { required: true }),
    kind: { type: String, enum: ORG_KINDS, required: true },
    slug: { type: String, required: true, unique: true },
    name: str({ required: true }),
    about: str(),
    website: str(),
    country: str(),
    state: str(),
    city: str(),
    category: str(),
    size: { type: String, enum: [...ORG_SIZES, ""], default: "" },
    foundedYear: { type: Number, default: null },
    trust: { type: String, enum: TRUST_STATES, default: "unverified", index: true },
    parentOrgId: ref(MODELS.org, { default: null, index: true }),
    verification: {
      type: new Schema(
        { legalName: str(), registrationId: str(), phone: str(), submittedAt: { type: Date, required: true } },
        { _id: false }
      ),
      default: null,
    },
  },
  { timestamps: true }
)
// One owner can hold at most one org per kind (e.g. one company, one community); also serves "my org" lookups.
OrgSchema.index({ ownerId: 1, kind: 1 }, { unique: true })

export interface ListingDoc extends Stamps {
  orgId: Id
  ownerId: Id
  type: ListingType
  title: string
  description: string
  mode: WorkMode
  level: ExperienceLevel
  category: string
  country: string
  state: string
  city: string
  pay: string
  deadline?: Date | null
  status: ListingStatus
  closeReason: string
}
export const ListingSchema = new Schema<ListingDoc>(
  {
    orgId: ref("Organization", { required: true, index: true }),
    ownerId: ref("User", { required: true, index: true }),
    type: { type: String, enum: LISTING_TYPES, required: true },
    title: str({ required: true }),
    description: str({ required: true }),
    mode: { type: String, enum: WORK_MODES, required: true },
    level: { type: String, enum: EXPERIENCE_LEVELS, default: "any" },
    category: str({ required: true }),
    country: str(),
    state: str(),
    city: str(),
    pay: str(),
    deadline: Date,
    status: { type: String, enum: LISTING_STATUSES, default: "open" },
    closeReason: str(),
  },
  { timestamps: true }
)
// Serves the public browse page: filter by status/type/mode/level/category, newest first.
ListingSchema.index({ status: 1, type: 1, mode: 1, level: 1, category: 1, createdAt: -1 })
// Serves the location filter on live listings: country first, then state and city inside it.
ListingSchema.index({ status: 1, country: 1, state: 1, city: 1 })
ListingSchema.index({ status: 1, city: 1 })
// Default browse (newest open listings) and "my listings" both sort by createdAt, which the wide index above cannot serve.
ListingSchema.index({ status: 1, createdAt: -1 })
ListingSchema.index({ ownerId: 1, createdAt: -1 })

/** kind decides the flow: application (job/collaboration), proposal (project), staff (event role).
title/orgName/applicantName are snapshots so lists need no joins. */
export interface ApplicationDoc extends Stamps {
  kind: ApplicationKind
  listingId?: Id
  eventId?: Id
  roleId?: Id
  applicantId: Id
  applicantName: string
  ownerId: Id
  title: string
  roleName: string
  orgName: string
  note: string
  links: string[]
  status: ApplicationStatus
  history: { status: ApplicationStatus; at: Date }[]
}
export const ApplicationSchema = new Schema<ApplicationDoc>(
  {
    kind: { type: String, enum: APPLICATION_KINDS, required: true },
    listingId: ref("Listing"),
    eventId: ref("Event"),
    roleId: Schema.Types.ObjectId,
    applicantId: ref("User", { required: true, index: true }),
    applicantName: str(),
    ownerId: ref("User", { required: true, index: true }),
    title: str(),
    roleName: str(),
    orgName: str(),
    note: str(),
    links: { type: [String], default: [] },
    status: { type: String, enum: APPLICATION_STATUSES, default: "applied" },
    history: { type: [{ _id: false, status: String, at: Date }], default: [] },
  },
  { timestamps: true }
)
// Blocks applying twice to the same listing. Partial because event applications have no listingId and must not collide.
ApplicationSchema.index(
  { applicantId: 1, listingId: 1 },
  { unique: true, partialFilterExpression: { listingId: { $exists: true } } }
)
// Blocks applying twice to the same role of an event (different roles of one event are allowed). Partial for listing applications.
ApplicationSchema.index(
  { applicantId: 1, eventId: 1, roleId: 1 },
  { unique: true, partialFilterExpression: { eventId: { $exists: true } } }
)
// Organizer inbox: applications of one listing/event filtered by status.
// The "mine" and "received" pages filter by user and sort newest first.
ApplicationSchema.index({ applicantId: 1, createdAt: -1 })
ApplicationSchema.index({ ownerId: 1, createdAt: -1 })
ApplicationSchema.index({ listingId: 1, status: 1 })
ApplicationSchema.index({ eventId: 1, status: 1 })

/** An event that hires paid crew. capacity is the most workers it needs; the slots of its staff roles must fit inside it. */
export interface EventDoc extends Stamps {
  orgId: Id
  ownerId: Id
  slug: string
  title: string
  about: string
  country: string
  state: string
  city: string
  venue: string
  startsAt: Date
  mode: EventMode
  category: string
  capacity: number
  status: EventStatus
  staffRoles: {
    _id: Id
    role: string
    slots: number
    filled: number
    pay: string
    deadline?: Date | null
  }[]
  schedule: { time: string; what: string }[]
}
export const EventSchema = new Schema<EventDoc>(
  {
    orgId: ref("Organization", { required: true, index: true }),
    ownerId: ref("User", { required: true, index: true }),
    slug: { type: String, required: true, unique: true },
    title: str({ required: true }),
    about: str({ required: true }),
    country: str(),
    state: str(),
    city: str({ index: true }),
    venue: str(),
    startsAt: { type: Date, required: true, index: true },
    mode: { type: String, enum: EVENT_MODES, required: true },
    category: str({ required: true, index: true }),
    capacity: { type: Number, required: true },
    status: { type: String, enum: EVENT_STATUSES, default: "draft", index: true },
    staffRoles: {
      type: [{ role: String, slots: Number, filled: { type: Number, default: 0 }, pay: String, deadline: Date }],
      default: [],
    },
    schedule: { type: [{ _id: false, time: String, what: String }], default: [] },
  },
  { timestamps: true }
)
// Location filter of the public event list.
EventSchema.index({ status: 1, country: 1, state: 1, city: 1 })
// Public event list: published, upcoming, soonest first.
EventSchema.index({ status: 1, startsAt: 1 })

export interface SaveDoc extends Stamps {
  userId: Id
  targetType: SaveTarget
  targetId: Id
}
export const SaveSchema = new Schema<SaveDoc>(
  {
    userId: ref("User", { required: true }),
    targetType: { type: String, enum: SAVE_TARGETS, required: true },
    targetId: ref("User", { required: true }),
  },
  { timestamps: true }
)
// A user can bookmark a given target only once; also serves "my saved items".
SaveSchema.index({ userId: 1, targetType: 1, targetId: 1 }, { unique: true })

export interface MessageDoc extends Stamps {
  applicationId: Id
  senderId: Id
  senderName: string
  text: string
}
export const MessageSchema = new Schema<MessageDoc>(
  {
    applicationId: ref("Application", { required: true }),
    senderId: ref("User", { required: true }),
    senderName: str(),
    text: str({ required: true }),
  },
  { timestamps: true }
)
// Loads one application's chat thread in chronological order.
MessageSchema.index({ applicationId: 1, createdAt: 1 })

export interface NotificationDoc extends Stamps {
  userId: Id
  text: string
  link: string
  readAt?: Date
  emailKey?: string
  emailedAt?: Date
}
export const NotificationSchema = new Schema<NotificationDoc>(
  {
    userId: ref("User", { required: true }),
    text: str({ required: true }),
    link: str(),
    readAt: Date,
    emailKey: String,
    emailedAt: Date,
  },
  { timestamps: true }
)
NotificationSchema.index(
  { userId: 1, emailKey: 1 },
  { unique: true, partialFilterExpression: { emailKey: { $exists: true } } }
)
// Serves a user's notification feed, newest first.
NotificationSchema.index({ userId: 1, createdAt: -1 })
// TTL index: MongoDB deletes notifications after 90 days so the collection does not grow forever.
NotificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 })

export interface InviteDoc extends Stamps {
  listingId: Id
  orgId: Id
  senderId: Id
  freelancerId: Id
  profileId: Id
  note: string
  seenAt?: Date
}
export const InviteSchema = new Schema<InviteDoc>(
  {
    listingId: ref(MODELS.listing, { required: true }),
    orgId: ref(MODELS.org, { required: true }),
    senderId: ref("User", { required: true }),
    freelancerId: ref("User", { required: true }),
    profileId: ref(MODELS.profile, { required: true }),
    note: str(),
    seenAt: Date,
  },
  { timestamps: true }
)
InviteSchema.index({ listingId: 1, freelancerId: 1 }, { unique: true })
InviteSchema.index({ freelancerId: 1, createdAt: -1 })
InviteSchema.index({ senderId: 1, createdAt: -1 })

export interface ProfileVisitDoc extends Stamps {
  profileId: Id
  orgId: Id
  day: string
}
export const ProfileVisitSchema = new Schema<ProfileVisitDoc>(
  {
    profileId: ref(MODELS.profile, { required: true }),
    orgId: ref(MODELS.org, { required: true }),
    day: { type: String, required: true },
  },
  { timestamps: true }
)
ProfileVisitSchema.index({ profileId: 1, orgId: 1, day: 1 }, { unique: true })
ProfileVisitSchema.index({ profileId: 1, updatedAt: -1 })
ProfileVisitSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 })

export interface EmailPrefsDoc extends Stamps {
  userId: Id
  applications: boolean
  messages: boolean
  events: boolean
  invites: boolean
}
export const EmailPrefsModelSchema = new Schema<EmailPrefsDoc>(
  {
    userId: ref("User", { required: true, unique: true }),
    applications: { type: Boolean, default: true },
    messages: { type: Boolean, default: true },
    events: { type: Boolean, default: true },
    invites: { type: Boolean, default: true },
  },
  { timestamps: true }
)

export interface EmailThrottleDoc {
  userId: Id
  key: string
  emailedAt: Date
}
export const EmailThrottleSchema = new Schema<EmailThrottleDoc>({
  userId: ref("User", { required: true }),
  key: { type: String, required: true },
  emailedAt: { type: Date, required: true },
})
EmailThrottleSchema.index({ userId: 1, key: 1 }, { unique: true })
EmailThrottleSchema.index({ emailedAt: 1 }, { expireAfterSeconds: 86_400 })

export interface ReportDoc extends Stamps {
  reporterId: Id
  targetType: ReportTarget
  targetId: Id
  reason: string
  status: ReportStatus
  resolution: string
  resolvedBy?: Id
}
export const ReportSchema = new Schema<ReportDoc>(
  {
    reporterId: ref("User", { required: true }),
    targetType: { type: String, enum: REPORT_TARGETS, required: true },
    targetId: ref("User", { required: true }),
    reason: str({ required: true }),
    status: { type: String, enum: REPORT_STATUSES, default: "open", index: true },
    resolution: str(),
    resolvedBy: ref("User"),
  },
  { timestamps: true }
)
// One report per reporter per target, so a user cannot spam-report the same thing.
ReportSchema.index({ reporterId: 1, targetType: 1, targetId: 1 }, { unique: true })

export interface AuditDoc extends Stamps {
  adminId: Id
  action: string
  targetType: string
  targetId: string
  note: string
}
export const AuditSchema = new Schema<AuditDoc>(
  {
    adminId: ref("User", { required: true }),
    action: str({ required: true }),
    targetType: str(),
    targetId: str(),
    note: str(),
  },
  { timestamps: true }
)
// Admin audit log is read newest first.
AuditSchema.index({ createdAt: -1 })

/** A message from the public contact form. Stored first and emailed second, so a mail outage loses nothing. */
export interface ContactDoc extends Stamps {
  name: string
  email: string
  topic: ContactMessageView["topic"]
  message: string
  status: ContactMessageView["status"]
}
export const ContactSchema = new Schema<ContactDoc>(
  {
    name: str({ required: true }),
    email: str({ required: true }),
    topic: { type: String, enum: CONTACT_TOPICS, required: true },
    message: str({ required: true }),
    status: { type: String, enum: CONTACT_STATUSES, default: "open" },
  },
  { timestamps: true }
)
// Support inbox: filter by status, newest first.
ContactSchema.index({ status: 1, createdAt: -1 })
