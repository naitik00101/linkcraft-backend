import { createZodDto } from "nestjs-zod"

import {
  ChangePasswordSchema,
  ForgotPasswordSchema,
  GoogleExchangeSchema,
  ResendVerificationSchema,
  ResetPasswordSchema,
  SignInSchema,
  SignUpSchema,
  VerifyEmailSchema,
} from "@linkcraft/contracts"


export class SignUpBody extends createZodDto(SignUpSchema) {}
export class SignInBody extends createZodDto(SignInSchema) {}
export class VerifyEmailQuery extends createZodDto(VerifyEmailSchema) {}
export class ResendVerificationBody extends createZodDto(ResendVerificationSchema) {}
export class ForgotPasswordBody extends createZodDto(ForgotPasswordSchema) {}
export class ResetPasswordBody extends createZodDto(ResetPasswordSchema) {}
export class ChangePasswordBody extends createZodDto(ChangePasswordSchema) {}
export class GoogleExchangeBody extends createZodDto(GoogleExchangeSchema) {}
