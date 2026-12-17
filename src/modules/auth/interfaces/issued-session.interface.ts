export interface IssuedSession {
  accessToken: string
  refreshToken: string
  persistent: boolean
  expiresAt: Date
}
