import type { INestApplication } from "@nestjs/common"
import { isSignupRole } from "@linkcraft/contracts"

import { UsersRepository } from "../src/modules/users/users.repository"

export async function markOnboarded(app: INestApplication, email: string): Promise<void> {
  const users = app.get(UsersRepository)
  const user = await users.findByEmail(email)
  if (!user) throw new Error(`No test user ${email}`)
  for (const role of user.roles.filter(isSignupRole)) await users.markOnboarded(user.id, role)
}
