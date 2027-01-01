import { Injectable } from "@nestjs/common"
import { InjectModel } from "@nestjs/mongoose"
import { Model } from "mongoose"
import { isSignupRole, onboardingGaps, type OnboardingStatusView, type OrgKind } from "@linkcraft/contracts"
import type { SignupRole } from "@linkcraft/contracts"

import { mustBeAllowed, mustBeValid, mustExist } from "../../common/errors/rules"
import { Lean, MODELS, OrgDoc, ProfileDoc } from "../domain/models"
import { accountState, UsersRepository } from "../users/users.repository"

@Injectable()
export class OnboardingService {
  constructor(
    @InjectModel(MODELS.profile) private readonly profiles: Model<ProfileDoc>,
    @InjectModel(MODELS.org) private readonly orgs: Model<OrgDoc>,
    private readonly users: UsersRepository
  ) {}

  async status(userId: string): Promise<OnboardingStatusView> {
    const user = await this.users.findById(userId)
    mustExist(user, "Account not found")
    const { roles, onboardedRoles } = accountState(user)
    const signupRoles = roles.filter(isSignupRole)
    const needsProfile = signupRoles.some((r) => r === "member" || r === "freelancer")
    const needsOrg = signupRoles.some((r) => r === "company" || r === "organizer")
    const [profile, orgList] = await Promise.all([
      needsProfile ? this.profiles.findOne({ userId }).lean<Lean<ProfileDoc>>() : null,
      needsOrg ? this.orgs.find({ ownerId: userId }).lean<Lean<OrgDoc>[]>() : [],
    ])
    const orgByKind = new Map<OrgKind, Lean<OrgDoc>>(orgList.map((o) => [o.kind, o]))
    return {
      roles: signupRoles.map((role) => ({
        role,
        done: onboardedRoles.includes(role),
        missing: onboardingGaps(role, profile, role === "company" || role === "organizer" ? orgByKind.get(role) : undefined).map(
          (gap) => gap.label
        ),
      })),
    }
  }

  async complete(userId: string, role: SignupRole): Promise<OnboardingStatusView> {
    const current = (await this.status(userId)).roles.find((r) => r.role === role)
    mustBeAllowed(current, "You do not have this role.")
    mustBeValid(!current.missing.length, `Finish these first: ${current.missing.join(", ")}.`)
    await this.users.markOnboarded(userId, role)
    return this.status(userId)
  }
}
