/**
 * Validates environment variables at startup so a bad config fails fast instead of at the first request.
 */

import { z } from "zod"

const optionalString = z
  .string()
  .optional()
  .transform((value) => (value ? value : undefined))

const originSchema = z
  .string()
  .url()
  .refine(
    (value) => URL.canParse(value) && new URL(value).origin === value,
    "Use a bare origin like https://app.example.com"
  )

const envFields = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/linkcraft"),
  FRONTEND_URL: z.string().url().default("http://localhost:3000"),
  ALLOWED_ORIGINS: z
    .string()
    .optional()
    .transform((value) => value?.split(",").map((origin) => origin.trim()).filter(Boolean))
    .pipe(z.array(originSchema).min(1).optional()),
  TRUST_PROXY: z
    .string()
    .trim()
    .default("false")
    .refine(
      (value) => value !== "true",
      "List the proxy addresses or a hop count instead of true"
    )
    .transform((value): false | number | string => {
      if (value === "false" || value === "") return false
      return /^\d+$/.test(value) ? Number(value) : value
    }),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().positive().default(604800),
  JWT_REFRESH_REMEMBER_TTL_SECONDS: z.coerce.number().int().positive().default(2592000),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  SMTP_HOST: optionalString,
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: optionalString,
  SMTP_PASS: optionalString,
  MAIL_FROM: z.string().default("LinkCraft <noreply@linkcraft.dev>"),
  // Inbox that receives contact form messages. Without it they are only listed in the admin workspace.
  SUPPORT_EMAIL: z.union([z.literal("").transform(() => undefined), z.string().email()]).optional(),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  GOOGLE_CALLBACK_URL: z.string().url(),
})

export const envSchema = envFields
  .transform((env) => ({
    ...env,
    ALLOWED_ORIGINS: env.ALLOWED_ORIGINS ?? [new URL(env.FRONTEND_URL).origin],
  }))
  .refine((env) => env.ALLOWED_ORIGINS.includes(new URL(env.FRONTEND_URL).origin), {
    path: ["ALLOWED_ORIGINS"],
    message: "Must include the FRONTEND_URL origin",
  })
  .refine(
    (env) =>
      env.NODE_ENV !== "production" ||
      env.ALLOWED_ORIGINS.every((origin) => origin.startsWith("https://")),
    { path: ["ALLOWED_ORIGINS"], message: "Production origins must use https" }
  )
  // If both secrets match, a stolen access token could be replayed as a refresh token.
  .refine((env) => env.JWT_ACCESS_SECRET !== env.JWT_REFRESH_SECRET, {
    path: ["JWT_REFRESH_SECRET"],
    message: "Must differ from JWT_ACCESS_SECRET",
  })
  // Without SMTP the mail service prints verification and reset links in the logs, which would leak account access.
  .refine((env) => env.NODE_ENV !== "production" || Boolean(env.SMTP_HOST), {
    path: ["SMTP_HOST"],
    message: "Required in production so reset links are never written to logs",
  })

export type Env = z.infer<typeof envSchema>

export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config)
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ")
    throw new Error(`Invalid environment configuration: ${details}`)
  }
  return result.data
}
