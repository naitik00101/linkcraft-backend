import { ONBOARDING_STEPS, onboardingGaps, type OnboardingProfileFacts } from "@linkcraft/contracts"

const empty: OnboardingProfileFacts = {
  city: "",
  headline: "",
  category: "",
  availability: "",
  rate: "",
  about: "",
  skills: [],
  services: [],
}

describe("onboardingGaps", () => {
  it("lists every freelancer requirement against the step that fixes it", () => {
    expect(onboardingGaps("freelancer", empty, null).map((g) => g.step)).toEqual([
      "craft", "craft", "craft", "craft", "skills", "skills", "skills", "services",
    ])
  })

  it("passes a complete freelancer and needs 40 real characters of about", () => {
    const full = {
      ...empty,
      city: "Pune",
      headline: "Brand designer",
      category: "Design",
      availability: "Available now",
      rate: "₹2,000 an hour",
      about: "I design brands and websites for early-stage startups.",
      skills: ["Figma", "Branding", "Webflow"],
      services: [{ title: "Logo" }],
    }
    expect(onboardingGaps("freelancer", full, null)).toEqual([])
    expect(onboardingGaps("freelancer", { ...full, about: `${" ".repeat(30)}short${" ".repeat(30)}` }, null).map((g) => g.label)).toEqual([
      "An about of at least 40 characters",
    ])
  })

  it("asks an organizer for the page before anything else and every gap maps to a real step", () => {
    const gaps = onboardingGaps("organizer", null, null)
    expect(gaps[0]).toEqual({ step: "page", label: "Your organizer page" })
    for (const role of ["member", "freelancer", "company", "organizer"] as const) {
      const steps: readonly string[] = ONBOARDING_STEPS[role]
      for (const gap of onboardingGaps(role, empty, null)) expect(steps).toContain(gap.step)
    }
  })
})
