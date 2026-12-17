/**
 * @Public() opts a route out of login. Used for browse-without-account endpoints.
 */

import { SetMetadata } from "@nestjs/common"

export const IS_PUBLIC_KEY = "isPublic"
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true)
