import type { SignupRole } from "../auth/roles"

export const ONBOARDING_MIN_SKILLS = 3
export const ONBOARDING_MIN_ABOUT = 40

export const ONBOARDING_STEPS = {
  member: ["about", "preferences", "skills", "review"],
  freelancer: ["craft", "skills", "services", "portfolio", "review"],
  company: ["page", "details", "review"],
  organizer: ["page", "details", "event", "review"],
} as const satisfies Record<SignupRole, readonly string[]>

export type OnboardingStepId = (typeof ONBOARDING_STEPS)[SignupRole][number]

export interface OnboardingProfileFacts {
  city: string
  headline: string
  category: string
  availability: string
  rate: string
  about: string
  skills: readonly string[]
  services: readonly unknown[]
  jobRoles?: readonly string[]
  employmentTypes?: readonly string[]
  workModes?: readonly string[]
  noticePeriod?: string
}

export interface OnboardingOrgFacts {
  category: string
  city: string
  about: string
  size?: string
}

export interface OnboardingGap {
  step: OnboardingStepId
  label: string
}

type Check = [passed: boolean, step: OnboardingStepId, label: string]

const gaps = (checks: Check[]): OnboardingGap[] =>
  checks.filter(([passed]) => !passed).map(([, step, label]) => ({ step, label }))

const longEnough = (text: string | undefined) => (text?.trim().length ?? 0) >= ONBOARDING_MIN_ABOUT

export function onboardingGaps(
  role: SignupRole,
  profile: OnboardingProfileFacts | null,
  org: OnboardingOrgFacts | null | undefined
): OnboardingGap[] {
  const skills = profile?.skills.length ?? 0
  const aboutLabel = `An about of at least ${ONBOARDING_MIN_ABOUT} characters`
  const skillsLabel = `At least ${ONBOARDING_MIN_SKILLS} skills`
  if (role === "member") {
    return gaps([
      [Boolean(profile?.city), "about", "Your city"],
      [Boolean(profile?.jobRoles?.length), "preferences", "At least one job role"],
      [Boolean(profile?.employmentTypes?.length), "preferences", "An employment type"],
      [Boolean(profile?.workModes?.length), "preferences", "A workplace type"],
      [Boolean(profile?.noticePeriod), "preferences", "When you can start"],
      [skills >= ONBOARDING_MIN_SKILLS, "skills", skillsLabel],
    ])
  }
  if (role === "freelancer") {
    return gaps([
      [Boolean(profile?.headline), "craft", "A headline"],
      [Boolean(profile?.category), "craft", "Your category"],
      [Boolean(profile?.availability), "craft", "Your availability"],
      [Boolean(profile?.city), "craft", "Your city"],
      [skills >= ONBOARDING_MIN_SKILLS, "skills", skillsLabel],
      [Boolean(profile?.rate), "skills", "Your rate"],
      [longEnough(profile?.about), "skills", aboutLabel],
      [Boolean(profile?.services.length), "services", "At least one service"],
    ])
  }
  return gaps([
    [Boolean(org), "page", role === "company" ? "Your company page" : "Your organizer page"],
    [Boolean(org?.category), "page", role === "company" ? "Your industry" : "The kind of events you run"],
    [Boolean(org?.city), "page", "Your city"],
    [longEnough(org?.about), "page", aboutLabel],
    [Boolean(org?.size), "details", "Your team size"],
  ])
}
