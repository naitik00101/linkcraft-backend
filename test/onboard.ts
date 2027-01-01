import type { INestApplication } from "@nestjs/common"
import { isSignupRole } from "@linkcraft/contracts"

import { ProfilesService } from "../src/modules/profiles/profiles.service"
import { UsersRepository } from "../src/modules/users/users.repository"

export async function markOnboarded(app: INestApplication, email: string): Promise<void> {
  const users = app.get(UsersRepository)
  const user = await users.findByEmail(email)
  if (!user) throw new Error(`No test user ${email}`)
  for (const role of user.roles.filter(isSignupRole)) await users.markOnboarded(user.id, role)
  await app.get(ProfilesService).savePhone(user.id, "+91 98765 43210")
}
