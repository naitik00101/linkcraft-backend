import { Module } from "@nestjs/common"


import { MailModule } from "../mail/mail.module"

import { EventsController } from "./events.controller"

import { EventsService } from "./events.service"


// Events, registrations (with waitlist) and staff roles.
@Module({
  imports: [MailModule],
  controllers: [EventsController],
  providers: [EventsService],
})
export class EventsModule {}
