/**
 * Request DTO classes generated from the shared zod schemas, so frontend forms and the API validate identically.
 */

import { createZodDto } from "nestjs-zod"

import {
  AddRoleSchema,
  AdminPageQuerySchema,
  ApplicationsQuerySchema,
  ApplyBodySchema,
  ChangeStatusSchema,
  CloseListingSchema,
  ContactBodySchema,
  EventBodySchema,
  EventQuerySchema,
  FreelancerQuerySchema,
  ListingBodySchema,
  ListingQuerySchema,
  MessageBodySchema,
  MessagesQuerySchema,
  OrgKindQuerySchema,
  RegistrationBodySchema,
  ReportBodySchema,
  ResolveReportSchema,
  SaveBodySchema,
  UpdateEventSchema,
  UpdateListingSchema,
  UpdateOrgSchema,
  UpdateProfileSchema,
  UpsertOrgSchema,
} from "@linkcraft/contracts"


export class UpdateProfileBody extends createZodDto(UpdateProfileSchema) {}
export class AddRoleBody extends createZodDto(AddRoleSchema) {}
export class FreelancerQueryDto extends createZodDto(FreelancerQuerySchema) {}
export class UpsertOrgBody extends createZodDto(UpsertOrgSchema) {}
export class UpdateOrgBody extends createZodDto(UpdateOrgSchema) {}
export class OrgKindQueryDto extends createZodDto(OrgKindQuerySchema) {}
export class ListingBody extends createZodDto(ListingBodySchema) {}
export class UpdateListingBody extends createZodDto(UpdateListingSchema) {}
export class CloseListingBody extends createZodDto(CloseListingSchema) {}
export class ListingQueryDto extends createZodDto(ListingQuerySchema) {}
export class ApplyBody extends createZodDto(ApplyBodySchema) {}
export class ChangeStatusBody extends createZodDto(ChangeStatusSchema) {}
export class ApplicationsQueryDto extends createZodDto(ApplicationsQuerySchema) {}
export class EventBody extends createZodDto(EventBodySchema) {}
export class UpdateEventBody extends createZodDto(UpdateEventSchema) {}
export class EventQueryDto extends createZodDto(EventQuerySchema) {}
export class RegistrationBody extends createZodDto(RegistrationBodySchema) {}
export class SaveBody extends createZodDto(SaveBodySchema) {}
export class MessageBody extends createZodDto(MessageBodySchema) {}
export class MessagesQueryDto extends createZodDto(MessagesQuerySchema) {}
export class ReportBody extends createZodDto(ReportBodySchema) {}
export class ResolveReportBody extends createZodDto(ResolveReportSchema) {}
export class ContactBody extends createZodDto(ContactBodySchema) {}
export class AdminPageQueryDto extends createZodDto(AdminPageQuerySchema) {}
