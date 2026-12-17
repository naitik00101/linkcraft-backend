// Cookie names shared by backend (sets them) and frontend (reads the non-httpOnly session flag).
export const AUTH_COOKIES = {
  access: "lc_access",
  refresh: "lc_refresh",
  session: "lc_session",
} as const
