/** Zod schemas for every auth form/request; the same rules run in the browser and on the API. */

import { z } from "zod"

import { SignupRoleSchema } from "./roles"

// Lowercased + trimmed so "A@x.com " and "a@x.com" are one account.
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "Enter your email.")
  .email("Enter a valid email address.")

// Strength rules apply when choosing a password only; max 128 guards the hashing cost.
export const passwordSchema = z
  .string()
  .min(8, "Use at least 8 characters.")
  .max(128, "Use at most 128 characters.")
  .regex(/[A-Z]/, "Add an uppercase letter.")
  .regex(/[a-z]/, "Add a lowercase letter.")
  .regex(/[0-9]/, "Add a number.")
  .regex(/[^A-Za-z0-9]/, "Add a symbol.")

export const nameSchema = z
  .string()
  .trim()
  .min(1, "Enter your name.")
  .max(100, "Use at most 100 characters.")

export const SignUpSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  roles: z.array(SignupRoleSchema).min(1, "Pick at least one role."),
})

// Sign-in does not reuse passwordSchema: old passwords must still be accepted and rules must not leak.
export const SignInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password."),
  remember: z.boolean().optional(),
})

export const otpSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Enter the 6-digit verification code.")

export const VerifyEmailSchema = z.object({
  email: emailSchema,
  otp: otpSchema,
})

export const ResendVerificationSchema = z.object({
  email: emailSchema,
})

export const ForgotPasswordSchema = z.object({
  email: emailSchema,
})

export const ResetPasswordSchema = z.object({
  token: z.string().min(1),
  password: passwordSchema,
})

export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Enter your current password."),
  newPassword: passwordSchema,
})

export const GoogleExchangeSchema = z.object({
  code: z.string().min(1),
})

export type SignUpDto = z.infer<typeof SignUpSchema>
export type SignInDto = z.infer<typeof SignInSchema>
export type VerifyEmailDto = z.infer<typeof VerifyEmailSchema>
export type ResendVerificationDto = z.infer<typeof ResendVerificationSchema>
export type ForgotPasswordDto = z.infer<typeof ForgotPasswordSchema>
export type ResetPasswordDto = z.infer<typeof ResetPasswordSchema>
export type ChangePasswordDto = z.infer<typeof ChangePasswordSchema>
export type GoogleExchangeDto = z.infer<typeof GoogleExchangeSchema>
