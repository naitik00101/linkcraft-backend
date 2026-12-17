/**
 * Wraps every successful response in { success, data, timestamp }, mirroring the error shape.
 */

import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common"
import { Observable } from "rxjs"
import { map } from "rxjs/operators"
import type { ApiResponse } from "@linkcraft/contracts"

@Injectable()
export class ResponseInterceptor<T> implements NestInterceptor<T, ApiResponse<T>> {
  /** Wrap controller return values in the standard API envelope before serialization. */
  intercept(_context: ExecutionContext, next: CallHandler<T>): Observable<ApiResponse<T>> {
    return next.handle().pipe(
      map((data) => {
        // console.debug("[ResponseInterceptor] wrapping response for", _context.getHandler().name)
        return {
          success: true as const,
          data,
          timestamp: new Date().toISOString(),
        }
      })
    )
  }
}
