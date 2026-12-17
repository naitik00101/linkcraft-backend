/**
 * Requires a valid access cookie on every route unless the route is marked @Public().
 */

import { ExecutionContext, Injectable } from "@nestjs/common"
import { Reflector } from "@nestjs/core"
import { AuthGuard } from "@nestjs/passport"

import { IS_PUBLIC_KEY } from "../decorators/public.decorator"

@Injectable()
export class JwtAuthGuard extends AuthGuard("jwt") {
  constructor(private readonly reflector: Reflector) {
    super()
  }

  /** Skip JWT verification on @Public() routes; otherwise delegate to Passport's 'jwt' strategy. */
  canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    // console.debug("[JwtAuthGuard] isPublic:", isPublic, "handler:", context.getHandler().name)
    return isPublic ? true : super.canActivate(context)
  }
}
