/**
 * @CurrentUser() gives the authenticated user; @CurrentUser('id') gives one field.
 */

import { createParamDecorator, ExecutionContext } from "@nestjs/common"
import type { Request } from "express"

import type { AuthenticatedUser } from "../interfaces/authenticated-user.interface"

export const CurrentUser = createParamDecorator(
  (field: keyof AuthenticatedUser | undefined, ctx: ExecutionContext) => {
    const user = ctx.switchToHttp().getRequest<Request>().user as
      | AuthenticatedUser
      | undefined
    return field ? user?.[field] : user
  }
)
