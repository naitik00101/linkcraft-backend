/**
 * Shared business contract for the whole domain: enums, the application status machine and zod request schemas.
 * Frontend forms and backend DTOs both import from here, so validation can never drift between the two.
 */

import { z } from "zod"

import { LoginRoleSchema, SignupRoleSchema, UserRoleSchema, type SignupRole, type UserRole } from "../auth/roles"
import { emailSchema, nameSchema } from "../auth/auth.schemas"
import { isJobRole } from "./job-roles"

// Enums live as `as const` arrays so one list drives the zod schema, the TS type and the Mongoose enum.
// What kind of opportunity a listing is.
export const LISTING_TYPES = ["job", "project", "collaboration"] as const
export const WORK_MODES = ["remote", "hybrid", "on-site"] as const
export const EXPERIENCE_LEVELS = ["entry", "mid", "senior", "any"] as const
export const EMPLOYMENT_TYPES = ["full-time", "part-time", "contract", "internship", "freelance", "temporary"] as const
export const NOTICE_PERIODS = ["immediate", "15-days", "30-days", "60-days", "90-days"] as const
export const ORG_SIZES = ["1-10", "11-50", "51-200", "201-1000", "1000+"] as const
export const LANGUAGES = [
  "English", "Hindi", "Bengali", "Marathi", "Telugu", "Tamil", "Gujarati", "Urdu", "Kannada", "Odia",
  "Malayalam", "Punjabi", "Assamese", "French", "German", "Spanish", "Arabic", "Japanese", "Mandarin",
] as const
export const ORG_KINDS = ["company", "organizer"] as const
// Verification badge shown on profiles and orgs; admins move it, users cannot.
export const TRUST_STATES =["unverified", "pending", "verified"] as const
// "closed" is chosen by the owner (with a reason); "removed" is an admin takedown and hides the listing.
export const LISTING_STATUSES =["open", "closed", "removed"] as const
export const EVENT_STATUSES = ["draft", "published", "cancelled"] as const
export const EVENT_MODES = ["on-site", "remote"] as const
// application = to a listing, proposal = freelancer pitch, staff = volunteer/crew role on an event.
export const APPLICATION_KINDS =["application", "proposal", "staff"] as const
// Lifecycle of an application; allowed moves are defined in STATUS_TRANSITIONS below.
export const APPLICATION_STATUSES = [
  "applied",
  "shortlisted",
  "in_conversation",
  "hired",
  "rejected",
  "withdrawn",
] as const
// Things a user can bookmark / things a user can report.
export const SAVE_TARGETS =["listing", "event", "freelancer"] as const
export const REPORT_TARGETS = ["listing", "event", "profile", "organization"] as const
export const REPORT_STATUSES = ["open", "resolved", "dismissed"] as const
export const CONTACT_TOPICS = [
  "I need help with my account",
  "I want to report a profile or listing",
  "I am an organizer or company",
  "Something else",
] as const
export const CONTACT_STATUSES = ["open", "handled"] as const
// Fixed page size for every paginated list so the frontend and backend agree on page math.
export const PAGE_SIZE = 20

export const ListingTypeSchema = z.enum(LISTING_TYPES)
export const WorkModeSchema = z.enum(WORK_MODES)
export const ExperienceLevelSchema = z.enum(EXPERIENCE_LEVELS)
export const EmploymentTypeSchema = z.enum(EMPLOYMENT_TYPES)
export const NoticePeriodSchema = z.enum(NOTICE_PERIODS)
export const OrgSizeSchema = z.enum(ORG_SIZES)
export const LanguageSchema = z.enum(LANGUAGES)
export const OrgKindSchema = z.enum(ORG_KINDS)
export const ApplicationStatusSchema = z.enum(APPLICATION_STATUSES)
export const SaveTargetSchema = z.enum(SAVE_TARGETS)
export const ReportTargetSchema = z.enum(REPORT_TARGETS)

export type ListingType = z.infer<typeof ListingTypeSchema>
export type WorkMode = z.infer<typeof WorkModeSchema>
export type ExperienceLevel = z.infer<typeof ExperienceLevelSchema>
export type EmploymentType = z.infer<typeof EmploymentTypeSchema>
export type NoticePeriod = z.infer<typeof NoticePeriodSchema>
export type OrgSize = z.infer<typeof OrgSizeSchema>
export type Language = z.infer<typeof LanguageSchema>
export type OrgKind = z.infer<typeof OrgKindSchema>
export type TrustState = (typeof TRUST_STATES)[number]
export type ListingStatus = (typeof LISTING_STATUSES)[number]
export type EventStatus = (typeof EVENT_STATUSES)[number]
export type EventMode = (typeof EVENT_MODES)[number]
export type ApplicationKind = (typeof APPLICATION_KINDS)[number]
export type ApplicationStatus = z.infer<typeof ApplicationStatusSchema>
export type SaveTarget = z.infer<typeof SaveTargetSchema>
export type ReportTarget = z.infer<typeof ReportTargetSchema>
export type ReportStatus = (typeof REPORT_STATUSES)[number]

// Status machine: key = current status, value = statuses an organizer may move it to. hired/rejected/withdrawn are final.
// Note "withdrawn" is not reachable here; only the applicant can withdraw, via WITHDRAWABLE_STATUSES.
export const STATUS_TRANSITIONS:Record<ApplicationStatus, ApplicationStatus[]> = {
  applied: ["shortlisted", "in_conversation", "hired", "rejected"],
  shortlisted: ["in_conversation", "hired", "rejected"],
  in_conversation: ["hired", "rejected"],
  hired: [],
  rejected: [],
  withdrawn: [],
}
// An applicant can only withdraw while the decision is still open.
export const WITHDRAWABLE_STATUSES:ApplicationStatus[] = [
  "applied",
  "shortlisted",
  "in_conversation",
]

// Small zod building blocks: optional-length text, non-empty text, URL, and a safe page number.
const text = (max: number) => z.string().trim().max(max)
export const PhoneSchema = z.string().trim().regex(/^\+?[0-9][0-9 -]{6,16}[0-9]$/, "Enter a valid phone number.")
const requiredText = (max: number, message = "This field is required.") =>
  z.string().trim().min(1, message).max(max)
const urlSchema = z
  .string()
  .trim()
  .url("Enter a valid link.")
  .max(300)
  .refine((v) => /^https?:\/\//i.test(v), "Use an http:// or https:// link.")
const httpsUrl = urlSchema.refine((v) => v.startsWith("https://"), "Use an https:// link.")
/**
 * A place is stored as the three names the dropdowns show ("India", "Maharashtra", "Pune"). All parts are optional:
 * some countries have no states or city list, and records saved before country and state existed only have a city.
 */
const locationFields = {
  country: text(80),
  state: text(80),
  city: text(80),
}
const locationDefaults = {
  country: locationFields.country.default(""),
  state: locationFields.state.default(""),
  city: locationFields.city.default(""),
}
/** Search filters: country and state match exactly, city matches any part of the name. */
const locationQuery = {
  country: text(80).optional(),
  state: text(80).optional(),
  city: text(80).optional(),
}
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id.")
// null clears a date. Without nullable(), coercion would read null as 1 January 1970.
const optionalDate = z.coerce.date().nullable().optional()
const pageSchema = z.coerce.number().int().min(1).max(10_000).default(1)
const jobRole = z.string().trim().refine((role): boolean => isJobRole(role), "Pick a role from the list.")
const uniqueList = <T extends z.ZodType>(item: T, max: number) =>
  z.array(item).max(max).refine((list) => new Set(list).size === list.length, "Each option can be picked once.")
// Query strings send multi-value filters as "a,b,c"; this turns that into a validated array (max 12 values) and passes real arrays through.
const csv = <T extends z.ZodType>(item: T) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.split(",").map((x) => x.trim()).filter(Boolean) : v),
    z.array(item).max(12).optional()
  )

export const ServiceSchema = z.object({
  title: requiredText(100),
  price: text(50).default(""),
  time: text(50).default(""),
})
export const PortfolioItemSchema = z.object({
  title: requiredText(100),
  desc: text(500).default(""),
  image: z.union([httpsUrl, z.literal("")]).default(""),
})
export const ExperienceItemSchema = z.object({
  role: requiredText(100),
  org: text(100).default(""),
  when: text(50).default(""),
})

// Every field optional: profile saves are partial. Array caps stop oversized documents.
export const UpdateProfileSchema =z.object({
  headline: text(120).optional(),
  about: text(2000).optional(),
  country: locationFields.country.optional(),
  state: locationFields.state.optional(),
  city: locationFields.city.optional(),
  category: text(60).optional(),
  availability: text(60).optional(),
  rate: text(50).optional(),
  yearsExperience: z.number().int().min(0).max(60).optional(),
  skills: z.array(requiredText(40)).max(30).optional(),
  jobRoles: uniqueList(jobRole, 10).optional(),
  employmentTypes: uniqueList(EmploymentTypeSchema, EMPLOYMENT_TYPES.length).optional(),
  workModes: uniqueList(WorkModeSchema, WORK_MODES.length).optional(),
  noticePeriod: z.union([NoticePeriodSchema, z.literal("")]).optional(),
  languages: uniqueList(LanguageSchema, LANGUAGES.length).optional(),
  expectedPay: text(60).optional(),
  phone: z.union([PhoneSchema, z.literal("")]).optional(),
  links: z.array(urlSchema).max(10).optional(),
  services: z.array(ServiceSchema).max(10).optional(),
  projects: z.array(PortfolioItemSchema).max(20).optional(),
  experience: z.array(ExperienceItemSchema).max(20).optional(),
  isPublic: z.boolean().optional(),
})

// Roles a user may self-add; admin is intentionally not in this list.
export const AddRoleSchema =z.object({
  role: z.enum(["member", "freelancer", "company", "organizer"]),
})
export const RolePrefsSchema = z.object({
  loginRole: LoginRoleSchema.optional(),
  hiddenRoles: z.array(SignupRoleSchema).max(4).optional(),
})
export const ActiveRoleSchema = z.object({ role: UserRoleSchema })
export const CompleteOnboardingSchema = z.object({ role: SignupRoleSchema })

export const FreelancerQuerySchema = z.object({
  q: text(100).optional(),
  category: csv(text(60)),
  availability: csv(text(60)),
  ...locationQuery,
  page: pageSchema,
})

/** Fields shared by create and update. Defaults live only on the create schema, see below. */
const orgFields = {
  name: requiredText(120, "Enter a name."),
  about: text(2000),
  website: z.union([urlSchema, z.literal("")]),
  ...locationFields,
  category: text(60),
  size: z.union([OrgSizeSchema, z.literal("")]),
  foundedYear: z.number().int().min(1800, "Enter a real year.").max(new Date().getFullYear(), "That year is in the future.").nullable(),
}
export const UpsertOrgSchema = z.object({
  kind: OrgKindSchema,
  ...orgFields,
  about: orgFields.about.default(""),
  website: orgFields.website.default(""),
  ...locationDefaults,
  category: orgFields.category.default(""),
  size: orgFields.size.default(""),
  foundedYear: orgFields.foundedYear.default(null),
})
/** No defaults here: a PATCH must only touch the fields the client sent. */
export const UpdateOrgSchema = z.object({ kind: OrgKindSchema, ...orgFields }).partial().extend({ kind: OrgKindSchema })
export const OrgKindQuerySchema = z.object({ kind: OrgKindSchema })
export const VerificationBodySchema = z.object({
  legalName: text(120).min(2, "Enter the registered business name."),
  registrationId: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{6,25}$/, "Enter a GSTIN, CIN or other registration number."),
  phone: PhoneSchema,
})
export const CompanyEventsOrgSchema = z.object({
  name: requiredText(120, "Enter a name."),
  ...locationDefaults,
  about: text(2000).default(""),
})

// Same split as orgs: shared fields here, defaults only on create so PATCH does not overwrite untouched fields.
const listingFields = {
  type: ListingTypeSchema,
  title: requiredText(140, "Enter a title."),
  description: requiredText(5000, "Describe the opportunity."),
  mode: WorkModeSchema,
  level: ExperienceLevelSchema,
  category: requiredText(60, "Pick a category."),
  ...locationFields,
  pay: text(80),
  deadline: optionalDate,
}
export const ListingBodySchema = z.object({
  ...listingFields,
  level: listingFields.level.default("any"),
  ...locationDefaults,
  pay: listingFields.pay.default(""),
})
/** No defaults here: a PATCH must only touch the fields the client sent. */
export const UpdateListingSchema = z.object(listingFields).partial()
export const CloseListingSchema = z.object({ reason: text(200).default("") })
// orgId must be a Mongo ObjectId hex string, so bad ids fail validation instead of being ignored.
export const ListingQuerySchema =z.object({
  q: text(100).optional(),
  type: csv(ListingTypeSchema),
  mode: csv(WorkModeSchema),
  level: csv(ExperienceLevelSchema),
  category: csv(text(60)),
  ...locationQuery,
  roles: csv(jobRole),
  orgId: objectId.optional(),
  page: pageSchema,
})

export const EMAIL_TOPICS = ["applications", "messages", "events", "invites"] as const
export const EmailPrefsSchema = z
  .object({ applications: z.boolean(), messages: z.boolean(), events: z.boolean(), invites: z.boolean() })
  .partial()

export const InviteBodySchema = z.object({
  listingId: objectId,
  freelancerSlug: requiredText(120, "Pick a freelancer."),
  note: text(500).default(""),
})

export const ApplyBodySchema = z.object({
  note: text(2000).default(""),
  links: z.array(urlSchema).max(5).default([]),
  phone: PhoneSchema.optional(),
})
// Organizers can only pick forward statuses; "applied" and "withdrawn" are never a valid target here.
export const ChangeStatusSchema =z.object({
  status: z.enum(["shortlisted", "in_conversation", "hired", "rejected"]),
})
export const ApplicationsQuerySchema = z.object({
  kind: z.enum([...APPLICATION_KINDS, "listing"]).optional(),
  status: ApplicationStatusSchema.optional(),
  page: pageSchema,
})

// A crew role on an event with a limited number of slots.
export const StaffRoleInputSchema =z.object({
  role: requiredText(80),
  slots: z.number().int().min(1).max(500),
  pay: text(80).default(""),
  deadline: optionalDate,
})
export const ScheduleItemSchema = z.object({
  time: requiredText(30),
  what: requiredText(200),
})
// Shared event fields; create adds defaults, update is fully partial.
const eventFields = {
  title: requiredText(140, "Enter a title."),
  about: requiredText(5000, "Describe the event."),
  ...locationFields,
  venue: text(120),
  startsAt: z.coerce.date(),
  mode: z.enum(EVENT_MODES),
  category: requiredText(60, "Pick a category."),
  capacity: z.number().int().min(1).max(100_000),
  staffRoles: z.array(StaffRoleInputSchema).min(1, "Add at least one paid role.").max(15),
  schedule: z.array(ScheduleItemSchema).max(30),
}
export const EventBodySchema = z.object({
  ...eventFields,
  ...locationDefaults,
  venue: eventFields.venue.default(""),
  schedule: eventFields.schedule.default([]),
}).refine((event) => event.staffRoles.reduce((sum, role) => sum + role.slots, 0) <= event.capacity, {
  message: "Role slots add up to more than the event capacity.",
  path: ["staffRoles"],
})
/** No defaults here: a PATCH must not wipe staff roles or the schedule. */
export const UpdateEventSchema = z.object(eventFields).partial()
export const EventQuerySchema = z.object({
  q: text(100).optional(),
  category: csv(text(60)),
  ...locationQuery,
  mode: csv(z.enum(EVENT_MODES)),
  staff: z.enum(["true"]).optional(),
  page: pageSchema,
})

export const SaveBodySchema = z.object({
  targetType: SaveTargetSchema,
  targetId: z.string().length(24),
})
export const MessageBodySchema = z.object({ text: requiredText(2000, "Write a message.") })
// `after` lets the chat poll only for messages newer than the last one it already has.
export const MessagesQuerySchema =z.object({ after: z.coerce.date().optional() })
export const NotificationsQuerySchema = z.object({ before: z.coerce.date().optional() })
export const ReportBodySchema = z.object({
  targetType: ReportTargetSchema,
  targetId: z.string().length(24),
  reason: requiredText(500, "Tell us what is wrong."),
})
// resolve/dismiss close the report; remove also takes the reported content down.
export const ResolveReportSchema =z.object({
  action: z.enum(["resolve", "dismiss", "remove"]),
  note: text(300).default(""),
})
// Public contact form. Visitors need no account, so the email is how support answers them.
export const ContactBodySchema = z.object({
  name: requiredText(100, "Enter your name."),
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(200),
  topic: z.enum(CONTACT_TOPICS),
  message: z
    .string()
    .trim()
    .min(10, "Write a short message (at least 10 characters).")
    .max(3000, "Keep the message under 3000 characters."),
})
export const AdminPageQuerySchema = z.object({
  q: text(100).optional(),
  status: text(30).optional(),
  page: pageSchema,
})

// Input types inferred from the schemas so services never hand-write a payload shape.
export type UpdateProfileDto =z.infer<typeof UpdateProfileSchema>
export type AddRoleDto = z.infer<typeof AddRoleSchema>
export type RolePrefsDto = z.infer<typeof RolePrefsSchema>
export type ActiveRoleDto = z.infer<typeof ActiveRoleSchema>
export type CompleteOnboardingDto = z.infer<typeof CompleteOnboardingSchema>
export type CompanyEventsOrgDto = z.infer<typeof CompanyEventsOrgSchema>
export type VerificationBodyDto = z.infer<typeof VerificationBodySchema>
export type InviteBodyDto = z.infer<typeof InviteBodySchema>
export type EmailPrefsDto = z.infer<typeof EmailPrefsSchema>
export type EmailTopic = (typeof EMAIL_TOPICS)[number]
export type FreelancerQuery = z.infer<typeof FreelancerQuerySchema>
export type UpsertOrgDto = z.infer<typeof UpsertOrgSchema>
export type UpdateOrgDto = z.infer<typeof UpdateOrgSchema>
export type ListingBodyDto = z.infer<typeof ListingBodySchema>
export type UpdateListingDto = z.infer<typeof UpdateListingSchema>
export type CloseListingDto = z.infer<typeof CloseListingSchema>
export type ListingQuery = z.infer<typeof ListingQuerySchema>
export type ApplyBodyDto = z.infer<typeof ApplyBodySchema>
export type ChangeStatusDto = z.infer<typeof ChangeStatusSchema>
export type ApplicationsQuery = z.infer<typeof ApplicationsQuerySchema>
export type EventBodyDto = z.infer<typeof EventBodySchema>
export type UpdateEventDto = z.infer<typeof UpdateEventSchema>
export type EventQuery = z.infer<typeof EventQuerySchema>
export type SaveBodyDto = z.infer<typeof SaveBodySchema>
export type MessageBodyDto = z.infer<typeof MessageBodySchema>
export type ReportBodyDto = z.infer<typeof ReportBodySchema>
export type ResolveReportDto = z.infer<typeof ResolveReportSchema>
export type ContactBodyDto = z.infer<typeof ContactBodySchema>
export type AdminPageQuery = z.infer<typeof AdminPageQuerySchema>

export interface Paged<T> {
  items: T[]
  page: number
  pageSize: number
  total: number
}

/** "" means not given. Old records have a city but no country or state. */
export interface LocationView {
  country: string
  state: string
  city: string
}

export interface ProfileView extends LocationView {
  id: string
  slug: string
  name: string
  headline: string
  about: string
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
  links: string[]
  services: { title: string; price: string; time: string }[]
  projects: { title: string; desc: string; image: string }[]
  experience: { role: string; org: string; when: string }[]
  trust: TrustState
  isPublic: boolean
}
export interface MyProfileView extends ProfileView {
  completeness: number
  phone: string
  expectedPay: string
}

export interface OnboardingRoleStatus {
  role: SignupRole
  done: boolean
  missing: string[]
}
export interface OnboardingStatusView {
  roles: OnboardingRoleStatus[]
}

export interface OrgView extends LocationView {
  id: string
  kind: OrgKind
  slug: string
  name: string
  about: string
  website: string
  category: string
  trust: TrustState
  parent: { id: string; slug: string; name: string } | null
  size: OrgSize | ""
  foundedYear: number | null
}

export interface AdminVerificationView extends OrgView {
  verification: { legalName: string; registrationId: string; phone: string; submittedAt: string } | null
}

export interface ListingView extends LocationView {
  id: string
  type: ListingType
  title: string
  description: string
  mode: WorkMode
  level: ExperienceLevel
  category: string
  pay: string
  deadline: string | null
  status: ListingStatus
  closeReason: string
  createdAt: string
  org: { id: string; slug: string; name: string; trust: TrustState }
  applicantCount?: number
}

export interface StaffRoleView {
  id: string
  role: string
  slots: number
  filled: number
  pay: string
  deadline: string | null
}
export interface EventView extends LocationView {
  id: string
  slug: string
  title: string
  about: string
  venue: string
  startsAt: string
  mode: EventMode
  category: string
  capacity: number
  status: EventStatus
  staffRoles: StaffRoleView[]
  schedule: { time: string; what: string }[]
  org: { id: string; slug: string; name: string; trust: TrustState; parent: { slug: string; name: string } | null }
}

export interface ApplicationView {
  id: string
  kind: ApplicationKind
  status: ApplicationStatus
  note: string
  links: string[]
  createdAt: string
  updatedAt: string
  history: { status: ApplicationStatus; at: string }[]
  applicant: { id: string; name: string; slug: string | null }
  target: { type: "listing" | "event"; id: string; title: string; roleId?: string; roleName?: string }
  orgName: string
  contactPhone: string
}

export interface MessageView {
  id: string
  fromMe: boolean
  senderName: string
  text: string
  createdAt: string
}
export interface ThreadView {
  applicationId: string
  peerName: string
  subject: string
  lastMessage: string
  lastAt: string
}

export interface NotificationView {
  id: string
  text: string
  link: string
  read: boolean
  createdAt: string
}
export interface NotificationsResponse {
  items: NotificationView[]
  unread: number
  hasMore: boolean
}

export interface SaveView {
  id: string
  targetType: SaveTarget
  targetId: string
  title: string
  subtitle: string
  href: string
}

export interface ReportView {
  id: string
  targetType: ReportTarget
  targetId: string
  targetTitle: string
  reason: string
  status: ReportStatus
  reporterName: string
  resolution: string
  createdAt: string
}
export interface ContactMessageView {
  id: string
  name: string
  email: string
  topic: (typeof CONTACT_TOPICS)[number]
  message: string
  status: (typeof CONTACT_STATUSES)[number]
  createdAt: string
}
export interface AuditView {
  id: string
  adminName: string
  action: string
  targetType: string
  targetId: string
  note: string
  createdAt: string
}
export interface AdminUserView {
  id: string
  name: string
  email: string
  roles: string[]
  isEmailVerified: boolean
  createdAt: string
}

export interface KeysResponse {
  applied: string[]
  saved: string[]
  hasPhone: boolean
}

export interface OverviewResponse {
  counts: Record<string, number>
}

export interface RoleSummaryView {
  role: UserRole
  label: string
  subtitle: string
  count: number
  hidden: boolean
  mergedInto: UserRole | null
}
export interface RolesResponse {
  roles: RoleSummaryView[]
  lastRole: UserRole | null
  loginRole: z.infer<typeof LoginRoleSchema>
}

export interface InviteView {
  id: string
  note: string
  createdAt: string
  seen: boolean
  listing: { id: string; title: string; type: ListingType; status: ListingStatus }
  org: { id: string; slug: string; name: string; trust: TrustState }
  freelancer: { slug: string; name: string; headline: string }
}

export type EmailPrefsView = Record<EmailTopic, boolean>

export interface ProfileViewsResponse {
  total: number
  items: { org: { slug: string; name: string; trust: TrustState }; lastViewedAt: string }[]
}
