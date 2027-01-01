/**
 * Global module: registers every collection once so feature modules can inject models without re-importing.
 */

import { Global, Module } from "@nestjs/common"

import { MongooseModule } from "@nestjs/mongoose"


import {
  ApplicationSchema,
  AuditSchema,
  ContactSchema,
  EmailPrefsModelSchema,
  EmailThrottleSchema,
  EventSchema,
  InviteSchema,
  ListingSchema,
  MessageSchema,
  MODELS,
  NotificationSchema,
  OrgSchema,
  ProfileSchema,
  ProfileVisitSchema,
  ReportSchema,
  SaveSchema,
} from "./models"

import { MailModule } from "../mail/mail.module"

import { UsersModule } from "../users/users.module"

import { NotificationsService } from "./notifications.service"


// Registers every collection once; Global so feature modules inject models without re-importing.
const models = MongooseModule.forFeature([
  { name: MODELS.profile, schema: ProfileSchema },
  { name: MODELS.org, schema: OrgSchema },
  { name: MODELS.listing, schema: ListingSchema },
  { name: MODELS.application, schema: ApplicationSchema },
  { name: MODELS.event, schema: EventSchema },
  { name: MODELS.save, schema: SaveSchema },
  { name: MODELS.message, schema: MessageSchema },
  { name: MODELS.notification, schema: NotificationSchema },
  { name: MODELS.report, schema: ReportSchema },
  { name: MODELS.contact, schema: ContactSchema },
  { name: MODELS.audit, schema: AuditSchema },
  { name: MODELS.invite, schema: InviteSchema },
  { name: MODELS.profileVisit, schema: ProfileVisitSchema },
  { name: MODELS.emailPrefs, schema: EmailPrefsModelSchema },
  { name: MODELS.emailThrottle, schema: EmailThrottleSchema },
])

@Global()
@Module({
  imports: [models, UsersModule, MailModule],
  providers: [NotificationsService],
  // Export both the Mongoose models and NotificationsService so every feature module can use them directly.
  exports: [models, NotificationsService],
})
export class DomainModule {}
